/**
 * Toss Payments JS SDK — the registration windows for 자동결제 (billing).
 *
 * Toss has no server-generated registration URL: the page loads the SDK,
 * opens the window, and Toss redirects back to `successUrl?customerKey=…&
 * authKey=…` or `failUrl?code=…&message=…`, after which the server exchanges
 * the `authKey` for a billing key.
 *
 * - Korean-issued cards — SDK v2 (`https://js.tosspayments.com/v2/standard`):
 *   `TossPayments(clientKey).payment({ customerKey }).requestBillingAuth(
 *   { method: "CARD", successUrl, failUrl })`
 *   (https://docs.tosspayments.com/guides/v2/billing/integration).
 * - Toss Pay / Naver Pay — SDK v1 (`https://js.tosspayments.com/v1/payment`),
 *   the call both wallet guides document
 *   (docs/payments/Toss Pay Billing.md, Naver Pay Billing.md):
 *   `TossPayments(clientKey).requestBillingAuth('카드', { customerKey,
 *   successUrl, failUrl, flowMode: 'DIRECT', easyPay: 'TOSSPAY' | 'NAVERPAY' })`,
 *   which opens the wallet's own window.
 *
 * Both SDKs define the same global `TossPayments`, so each version's factory
 * is captured right after its own script loads and kept apart from the other.
 *
 * In the native apps the window is a chain of Toss and card-company pages
 * that the shell would otherwise hand to the system browser, ending at the
 * website's return page. So before it opens, the shell is told to keep those
 * pages in the app and to load the return (`successUrl` / `failUrl`, on the
 * website) from the bundled app instead (`beginExternalFlow`); card-company
 * app links (ispmobile://, intent://…) are opened by the shell either way.
 */
import { HangyulShell, isNativeApp } from "../native/shell";

const SDK_V2 = "https://js.tosspayments.com/v2/standard";
const SDK_V1 = "https://js.tosspayments.com/v1/payment";

type BillingAuthRequest = {
  method: "CARD";
  successUrl: string;
  failUrl: string;
  /** `self` navigates this tab (the SDK defaults to an iframe on desktop). */
  windowTarget?: "self" | "iframe";
};
type TossPaymentsV2 = (clientKey: string) => {
  payment: (opts: { customerKey: string }) => {
    requestBillingAuth: (req: BillingAuthRequest) => Promise<void>;
  };
};
type EasyPayBillingAuthRequest = {
  customerKey: string;
  successUrl: string;
  failUrl: string;
  flowMode: "DIRECT";
  easyPay: "TOSSPAY" | "NAVERPAY";
};
type TossPaymentsV1 = (clientKey: string) => {
  requestBillingAuth: (method: "카드", req: EasyPayBillingAuthRequest) => Promise<void>;
};

declare global {
  interface Window {
    TossPayments?: unknown;
  }
}

const loading = new Map<string, Promise<unknown>>();

/**
 * How long the SDK script may take before the attempt is given up. A stalled
 * connection fires neither `load` nor `error`; without a limit the button
 * stayed busy and every later attempt waited on the same cached load until
 * the page was reloaded.
 */
export const SDK_LOAD_TIMEOUT_MS = 20_000;

function loadSdk<T>(src: string): Promise<T> {
  const cached = loading.get(src);
  if (cached) return cached as Promise<T>;
  const promise = new Promise<T>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    // A failed load must not be cached: the next attempt starts over.
    // A message key, not English: errorMessage() shows it in the app's
    // language (the payment window could not be reached).
    const fail = () => {
      window.clearTimeout(timer);
      loading.delete(src);
      reject(new Error("httpError.network"));
    };
    const timer = window.setTimeout(() => {
      // Abandon this load: a late `load` must not settle anything now.
      script.onload = null;
      script.onerror = null;
      script.remove();
      fail();
    }, SDK_LOAD_TIMEOUT_MS);
    script.onload = () => {
      window.clearTimeout(timer);
      // Read at once: the other SDK version may overwrite the global later.
      const factory = window.TossPayments;
      if (typeof factory === "function") resolve(factory as T);
      else fail();
    };
    script.onerror = () => fail();
    document.head.appendChild(script);
  });
  loading.set(src, promise);
  return promise;
}

/**
 * Native apps: keep the window's pages in the app until it returns to one of
 * its URLs, for as long as `open` runs; an `open` that fails or is cancelled
 * without leaving the page releases the hold. Just `open` on the web.
 */
async function inAppWindow(returnUrls: string[], open: () => Promise<void>): Promise<void> {
  if (!isNativeApp()) return open();
  await HangyulShell.beginExternalFlow({ returnUrls });
  try {
    await open();
  } catch (error) {
    await HangyulShell.endExternalFlow().catch(() => undefined);
    throw error;
  }
}

/** Open Toss's card-registration window; the page navigates away on success. */
export async function requestTossBillingAuth(opts: {
  clientKey: string;
  customerKey: string;
  successUrl: string;
  failUrl: string;
}): Promise<void> {
  const TossPayments = await loadSdk<TossPaymentsV2>(SDK_V2);
  await inAppWindow([opts.successUrl, opts.failUrl], () =>
    TossPayments(opts.clientKey).payment({ customerKey: opts.customerKey }).requestBillingAuth({
      method: "CARD",
      successUrl: opts.successUrl,
      failUrl: opts.failUrl,
      // The return is handled by this page (see paymentReturn.ts), so the
      // window replaces it rather than opening in an iframe.
      windowTarget: "self",
    }),
  );
}

/**
 * Open the Toss Pay or Naver Pay window to register the wallet for 자동결제.
 * The member picks a card or account (Toss Pay) / card or Naver Pay money
 * (Naver Pay) there; the page then navigates to `successUrl` / `failUrl`.
 */
export async function requestEasyPayBillingAuth(opts: {
  clientKey: string;
  customerKey: string;
  successUrl: string;
  failUrl: string;
  easyPay: "TOSSPAY" | "NAVERPAY";
}): Promise<void> {
  const TossPayments = await loadSdk<TossPaymentsV1>(SDK_V1);
  await inAppWindow([opts.successUrl, opts.failUrl], () =>
    TossPayments(opts.clientKey).requestBillingAuth("카드", {
      customerKey: opts.customerKey,
      successUrl: opts.successUrl,
      failUrl: opts.failUrl,
      flowMode: "DIRECT",
      easyPay: opts.easyPay,
    }),
  );
}

/** The member closed a Toss window themselves — not an error to report. */
export function isUserCancel(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "USER_CANCEL" || code === "PAY_PROCESS_CANCELED";
}
