import { API, SESSION, expect, ok, refuse, test } from "./support/app";
import { me, newMe, tokens, verification } from "./support/data";

test("first launch: language, then the welcome screen", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/setup\/language$/);
  await page.getByRole("radio", { name: "English" }).click();
  await page.getByRole("button", { name: "Let’s start!" }).click();
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
  // Not launched yet (lib/launch.ts).
  await expect(page.getByRole("button", { name: "Continue with Facebook" })).toHaveCount(0);
  // Chosen once: the next launch goes straight there.
  await page.goto("/");
  await expect(page).toHaveURL(/\/welcome$/);
});

test("email sign-up: both codes, the account, profile and onboarding", async ({ page, api, chooseLanguage }) => {
  let profile = newMe();
  api
    .on("POST /auth/phone/verification", ok(verification("ver_phone")))
    .on("POST /auth/phone/verification/confirm", ({ body }) =>
      body?.code === "123456" ? ok({ verification_token: "phone-token" }) : refuse(400, "verification_code_invalid"),
    )
    .on("POST /auth/email/verification", ok(verification("ver_email")))
    .on("POST /auth/email/verification/confirm", ok({ verification_token: "email-token" }))
    .on("POST /auth/signup/email", ok({ user_id: "user_1", email: "mina@example.com", requires_login: true }, 201))
    .on("POST /auth/login/email", ok(tokens({ is_new_user: true, next_step: "profile_registration" })))
    .on("GET /users/me", () => ok(profile))
    .on(
      "POST /users/check-nickname",
      ok({ nickname: "Mina", available: true, check_token: "nick-token", expires_at: null }),
    )
    .on("POST /users/me/profile", () => {
      profile = me({ onboarding_completed: false });
      return ok(profile);
    })
    .on("POST /onboarding/responses", () => {
      profile = me();
      return ok({ recommended_track_id: "track_topik", recommended_level: 2 }, 201);
    })
    .asMember();
  await chooseLanguage("en");
  await page.goto("/welcome");
  await page.getByRole("button", { name: "Sign up" }).click();

  await page.getByLabel("Name", { exact: true }).fill("Mina");
  // Nothing is sent until every field is right.
  await page.getByRole("button", { name: "Sign up", exact: true }).click();
  await expect(page.getByText("Verify your phone number.")).toBeVisible();
  expect(api.callsTo("POST /auth/signup/email")).toHaveLength(0);

  await page.locator("#su-phone").fill("010-1234-5678");
  await page.getByRole("button", { name: "Request phone verification code" }).click();
  await page.getByLabel("Phone verification code", { exact: true }).fill("000000");
  await page.getByRole("button", { name: "Check phone verification code" }).click();
  await expect(page.locator(".signup__err").first()).toBeVisible();
  await page.getByLabel("Phone verification code", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "Check phone verification code" }).click();
  await expect(page.locator("#su-phone")).toBeDisabled();

  await page.locator("#su-email").fill("mina@example.com");
  await page.getByRole("button", { name: "Request email verification code" }).click();
  await page.getByLabel("Email verification code", { exact: true }).fill("654321");
  await page.getByRole("button", { name: "Check email verification code" }).click();
  await expect(page.locator("#su-email")).toBeDisabled();

  await page.locator("#su-pw").fill("Hangyul!2026");
  await page.locator("#su-pw2").fill("Hangyul!2026");
  await page.getByRole("checkbox", { name: "Agree to all" }).click();
  await page.getByRole("button", { name: "Sign up", exact: true }).click();

  await expect(page).toHaveURL(/\/setup\/profile$/);
  expect(api.callsTo("POST /auth/signup/email")[0].body).toMatchObject({
    email: "mina@example.com",
    phone: "+821012345678",
    phone_country: "KR",
    phone_verification_token: "phone-token",
    email_verification_token: "email-token",
    terms_accepted: true,
    privacy_accepted: true,
  });

  await page.getByLabel("Nickname", { exact: true }).fill("Mina");
  await page.getByRole("button", { name: "Check nickname availability" }).click();
  await expect(page.getByText("Nickname available.")).toBeVisible();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page).toHaveURL(/\/setup\/onboarding$/);
  await test.step("onboarding", async () => {
    const next = page.locator("button").last();
    await next.click(); // the introduction
    await page.getByRole("radio").last().click(); // TOPIK
    await next.click();
    await page.getByRole("radio").nth(1).click(); // a target grade
    await next.click();
    await next.click(); // the default daily goal
  });
  await expect(page).toHaveURL(/\/home$/);
  expect(api.callsTo("POST /onboarding/responses")[0].body).toMatchObject({
    purpose: "topik",
    daily_question_goal: 10,
  });
});

test("sign-in: a wrong password, then the right one, back to the page asked for", async ({
  page,
  api,
  chooseLanguage,
}) => {
  api
    .on("POST /auth/login/email", ({ body }) =>
      body?.password === "Hangyul!2026" ? ok(tokens()) : refuse(401, "invalid_credentials"),
    )
    .asMember();
  await chooseLanguage("en");
  await page.goto("/courses");
  await expect(page).toHaveURL(/\/welcome$/);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByLabel("Email").fill("mina@example.com");
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText("That email or password isn't correct.")).toBeVisible();
  // A refused password is not an expired session: no refresh is spent on it.
  expect(api.callsTo("POST /auth/token/refresh")).toHaveLength(0);

  await page.getByLabel("Password").fill("Hangyul!2026");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/courses$/);
  await page.reload();
  await expect(page).toHaveURL(/\/courses$/);
});

test("an expired access token is refreshed once and the requests repeated", async ({ page, api, openSignedIn }) => {
  api
    .on("POST /auth/token/refresh", ok({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 1800 }))
    .asMember();
  const expired = (endpoint: string, body: object) =>
    api.on(endpoint, ({ token }) => (token === "access-2" ? ok(body) : refuse(401, "unauthorized")));
  expired("GET /users/me", me());
  await openSignedIn("/home");
  await expect(page.getByText("Welcome, Mina!")).toBeVisible();
  expect(api.callsTo("POST /auth/token/refresh").map((c) => c.body)).toEqual([{ refresh_token: SESSION.refreshToken }]);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("hangyul.session.v1") ?? "{}"));
  expect(stored).toMatchObject({ accessToken: "access-2", refreshToken: "refresh-2" });
});

test("a session the server ended signs the member out", async ({ page, api, openSignedIn }) => {
  api.on("GET /users/me", refuse(401, "unauthorized")).on("POST /auth/token/refresh", refuse(401, "unauthorized"));
  await openSignedIn("/home");
  await expect(page).toHaveURL(/\/welcome$/);
  expect(await page.evaluate(() => localStorage.getItem("hangyul.session.v1"))).toBeNull();
});

test("an API that is down keeps the session and offers a retry", async ({ page, api, openSignedIn }) => {
  let down = true;
  api.on("GET /users/me", () => (down ? refuse(503, "unavailable") : ok(me())));
  await openSignedIn("/home");
  const retry = page.getByRole("button", { name: /retry|again/i });
  await expect(retry).toBeVisible();
  down = false;
  await retry.click();
  await expect(page.getByText("Welcome, Mina!")).toBeVisible();
});

test("social sign-in: leaves with a challenge, and its return is redeemed with the verifier", async ({
  page,
  api,
  chooseLanguage,
}) => {
  api.on("POST /auth/social/exchange", ok(tokens())).asMember();
  await chooseLanguage("en");
  await page.goto("/welcome");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(page).toHaveTitle("Provider");
  const start = new URL(api.departures[0]);
  expect(start.origin + start.pathname).toBe(`${API}/auth/social/google/start`);
  expect(start.searchParams.get("return_to")).toBe("/");
  const challenge = start.searchParams.get("client_challenge");

  await page.goto("/auth/complete?login_code=one-time");
  await expect(page).toHaveURL(/\/home$/);
  const [exchange] = api.callsTo("POST /auth/social/exchange");
  expect(exchange.body?.login_code).toBe("one-time");
  const digest = await page.evaluate(async (verifier) => {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    return btoa(String.fromCharCode(...new Uint8Array(bytes)))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  }, String(exchange.body?.client_verifier));
  expect(digest).toBe(challenge);
});

test("a social return this browser did not start is never redeemed", async ({ page, api, chooseLanguage }) => {
  await chooseLanguage("en");
  await page.goto("/auth/complete?login_code=someone-elses");
  await expect(page.getByText("Your login session expired. Please try again.")).toBeVisible();
  expect(api.callsTo("POST /auth/social/exchange")).toHaveLength(0);
  await page.goto("/auth/complete?social_error=cancelled");
  await expect(page.getByText("Login was cancelled.")).toBeVisible();
});

test("a first social sign-in verifies a phone number before any account exists", async ({
  page,
  api,
  chooseLanguage,
}) => {
  api.on(
    "POST /auth/social/exchange",
    ok({ signup_token: "s", provider: "kakao", expires_in: 600, next_step: "phone_verification" }),
  );
  await chooseLanguage("en");
  await page.addInitScript(() => localStorage.setItem("hg-social-verifier", "v".repeat(43)));
  await page.goto("/auth/complete?login_code=one-time");
  await expect(page).toHaveURL(/\/signup\/phone$/);
  expect(await page.evaluate(() => localStorage.getItem("hangyul.session.v1"))).toBeNull();
});

test("signing out ends the session on the server and here", async ({ page, api, openSignedIn }) => {
  api.on("POST /auth/logout", ok());
  await openSignedIn("/profile");
  await page.getByRole("button", { name: "Log Out" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Log Out" }).click();
  await page.getByRole("dialog").getByRole("button").last().click(); // the confirmation
  await expect(page).toHaveURL(/\/welcome$/);
  expect(api.callsTo("POST /auth/logout")[0].body).toEqual({ refresh_token: SESSION.refreshToken });
  expect(await page.evaluate(() => localStorage.getItem("hangyul.session.v1"))).toBeNull();
  await page.goto("/home");
  await expect(page).toHaveURL(/\/welcome$/);
});
