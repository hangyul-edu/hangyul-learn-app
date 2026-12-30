import { expect, ok, refuse, test } from "./support/app";
import { card, offers, paymentMethods, subscription } from "./support/data";

const RETURN = "http://localhost:4973/account/payment";
const intent = {
  intent_id: "int_1",
  customer_key: "cust_1",
  expires_at: "2099-01-01T00:00:00Z",
  widget: { client_key: "test_ck_e2e", success_url: RETURN, fail_url: `${RETURN}?failed=1`, card_region: "domestic" },
};

test("plans → add a card in Toss's window → back to the plan → trial started", async ({ page, api, openSignedIn }) => {
  let methods: object[] = [];
  let sub = subscription();
  api
    .on("GET /subscriptions/offers", ok(offers(true)))
    .on("GET /payment-methods", () => ok(paymentMethods(methods)))
    .on("GET /subscriptions/me", () => ok(sub))
    .on("POST /payment-methods/cards/intent", ok(intent, 201))
    .on("POST /payment-methods/cards/confirm", () => {
      methods = [card];
      return ok({ method: card }, 201);
    })
    .on("POST /subscriptions/trial", () => {
      sub = subscription({ status: "trialing", in_trial: true, plan_id: "plan_month", plan_name: "Hangyul Premium" });
      return ok({}, 201);
    });
  await openSignedIn("/subscription/start");
  await page.getByRole("radio", { name: /1-month plan/ }).click();
  await page.getByRole("button", { name: "Start 7-day free trial" }).click();
  await page.getByRole("button", { name: "Add Method" }).click();
  await expect(page).toHaveURL(/\/account\/payment$/);
  // Toss Pay is implemented but not launched (lib/launch.ts).
  await expect(page.getByRole("button", { name: "Connect Naver Pay" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Toss Pay/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Add a domestic card" }).click();
  await expect(page).toHaveTitle("Toss window");
  expect(api.callsTo("POST /payment-methods/cards/intent")[0].body).toMatchObject({ return_url: RETURN });
  expect(Object.fromEntries(new URL(api.departures[0]).searchParams)).toEqual({
    clientKey: "test_ck_e2e",
    customerKey: "cust_1",
    method: "CARD",
    successUrl: RETURN,
    failUrl: `${RETURN}?failed=1`,
    windowTarget: "self",
  });

  await page.goto(`${RETURN}?customerKey=cust_1&authKey=auth_1`);
  await expect(page.getByText("Card Successfully Registered")).toBeVisible();
  expect(api.callsTo("POST /payment-methods/cards/confirm").map((c) => c.body)).toEqual([
    { intent_id: "int_1", auth_key: "auth_1", customer_key: "cust_1" },
  ]);
  // The one-time key does not stay in the address.
  expect(new URL(page.url()).search).toBe("");
  await page.getByRole("button", { name: "Done" }).click();

  await expect(page).toHaveURL(/\/subscription\/start$/);
  await expect(page.getByRole("radio", { name: /1-month plan/ })).toBeChecked();
  await page.getByRole("button", { name: "Start 7-day free trial" }).click();
  await expect(page).toHaveURL(/\/subscription$/);
  expect(api.callsTo("POST /subscriptions/trial").map((c) => c.body)).toEqual([
    { plan_id: "plan_month", currency: "KRW", quoted_amount_cents: 14_900 },
  ]);
});

test("Toss's window failing registers nothing and says why", async ({ page, api, openSignedIn }) => {
  api.on("POST /payment-methods/cards/intent", ok(intent, 201));
  await openSignedIn("/account/payment");
  await page.getByRole("button", { name: "Add a domestic card" }).click();
  await expect(page).toHaveTitle("Toss window");
  await page.goto(`${RETURN}?failed=1&code=REJECT_CARD_COMPANY&message=${encodeURIComponent("거절")}`);
  await expect(page.getByText("Card Registration Failed")).toBeVisible();
  await expect(page.getByText(/The card company declined this card/)).toBeVisible();
  expect(api.callsTo("POST /payment-methods/cards/confirm")).toHaveLength(0);
});

test("a declined subscription charge stays on the plans", async ({ page, api, openSignedIn }) => {
  api
    .on("GET /subscriptions/offers", ok(offers(false)))
    .on("GET /payment-methods", ok(paymentMethods([card])))
    .on("GET /subscriptions/me", ok(subscription({ trial_available: false })))
    .on("POST /subscriptions", refuse(402, "subscription.payment_declined", { failure_class: "insufficient_funds" }));
  await openSignedIn("/subscription/start");
  await page.getByRole("button", { name: "Start now" }).click();
  await expect(page.getByRole("status")).toContainText(/insufficient|balance|funds/i);
  await expect(page).toHaveURL(/\/subscription\/start$/);
  expect(api.callsTo("POST /subscriptions")).toHaveLength(1);
});
