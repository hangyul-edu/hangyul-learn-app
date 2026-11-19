import type { MySubscription } from "./types";

/**
 * Effective statuses (GET /subscriptions/me) in which the subscription is in
 * force — the server's premium states (`_PREMIUM_STATES`) plus the derived
 * `trial_ending`, which is a trial in its last 72 hours.
 */
const LIVE_STATUSES = new Set(["trial", "trial_ending", "active", "payment_pending", "payment_failed", "grace_period"]);

/** A trial, including one in its last 72 hours (`trial_ending`). */
export function isTrialStatus(status: string | null | undefined): boolean {
  return status === "trial" || status === "trial_ending";
}

/**
 * Statuses POST /subscriptions/cancel accepts (Subscription.cancel_at_period
 * refuses only `expired` and `suspended`): a live subscription, a renewal
 * still being retried included.
 */
export function isCancelableStatus(status: string | null | undefined): boolean {
  return !!status && LIVE_STATUSES.has(status);
}

/**
 * A renewal that was never paid: access has stopped but the subscription is not
 * over, and POST /subscriptions and /subscriptions/trial refuse it (409
 * `subscription.already_active`). The way back is paying the open invoice on
 * the payment screen, so nothing may offer such a member a new subscription.
 */
export function isSuspended(sub: MySubscription | null | undefined): boolean {
  return sub?.status === "suspended";
}

/**
 * Statuses in which a renewal can be unpaid while access holds: the charge
 * failed and is being retried, or the grace period after the last retry. Only
 * GET /billing/recovery says whether a payment is actually outstanding. Not
 * `payment_pending`: that is a charge in flight, which the API never reports
 * as owed (its recoverable states are payment_failed, grace_period and
 * suspended; billing services `_RECOVERABLE_STATES`), so asking would only
 * cost a request. `suspended` has its own screen state (isSuspended).
 */
const RECOVERABLE_STATUSES = new Set(["payment_failed", "grace_period"]);

export function mayNeedPaymentRecovery(sub: MySubscription | null | undefined): boolean {
  return !!sub && RECOVERABLE_STATUSES.has(sub.status) && !sub.coupon_backed;
}

/** Whether the member has a subscription (paid, trial or coupon) in force. */
export function hasLiveSubscription(sub: MySubscription | null | undefined): boolean {
  return !!sub && (LIVE_STATUSES.has(sub.status) || !!sub.coupon_backed);
}
