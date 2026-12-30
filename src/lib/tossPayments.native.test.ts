import { afterEach, beforeEach, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({
  beginExternalFlow: vi.fn(async () => undefined),
  endExternalFlow: vi.fn(async () => undefined),
}));
vi.mock("../native/shell", () => ({ isNativeApp: () => true, HangyulShell: shell }));

let requestTossBillingAuth: typeof import("./tossPayments").requestTossBillingAuth;
beforeEach(async () => {
  vi.resetModules();
  ({ requestTossBillingAuth } = await import("./tossPayments"));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  delete window.TossPayments;
});

const opts = {
  clientKey: "ck",
  customerKey: "cu",
  successUrl: "https://app.talkhangyul.com/account/payment",
  failUrl: "https://app.talkhangyul.com/account/payment?failed=1",
};

function loadSdkWith(requestBillingAuth: () => Promise<void>) {
  const scripts: HTMLScriptElement[] = [];
  vi.spyOn(document.head, "appendChild").mockImplementation((node) => {
    scripts.push(node as HTMLScriptElement);
    window.TossPayments = () => ({ payment: () => ({ requestBillingAuth }) });
    queueMicrotask(() => scripts[0].onload?.(new Event("load")));
    return node;
  });
}

it("keeps the window's pages in the app until it returns to one of its URLs", async () => {
  const requestBillingAuth = vi.fn(async () => {
    expect(shell.beginExternalFlow).toHaveBeenCalledWith({ returnUrls: [opts.successUrl, opts.failUrl] });
  });
  loadSdkWith(requestBillingAuth);
  await requestTossBillingAuth(opts);
  expect(requestBillingAuth).toHaveBeenCalled();
  // The page is navigating away: the hold stays until the return arrives.
  expect(shell.endExternalFlow).not.toHaveBeenCalled();
});

it("lets go when the window does not open (cancelled or failed)", async () => {
  loadSdkWith(async () => {
    throw Object.assign(new Error("closed"), { code: "USER_CANCEL" });
  });
  await expect(requestTossBillingAuth(opts)).rejects.toMatchObject({ code: "USER_CANCEL" });
  expect(shell.endExternalFlow).toHaveBeenCalledTimes(1);
});
