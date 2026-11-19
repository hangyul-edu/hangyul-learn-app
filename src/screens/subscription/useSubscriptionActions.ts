import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { subApi } from "../../api/endpoints";
import type { VoucherSuccess } from "../../components/VoucherSuccessModal";
import { useAuth } from "../../hooks/auth";
import { useToast } from "../../hooks/toast";
import { useTranslation, type Translate } from "../../i18n";
import { formatYmd } from "../../lib/format";
import { ApiError, errorMessage } from "../../lib/http";
import { hasLiveSubscription } from "../../lib/subscription";
import type { CancellationReason, CouponRedemption, MySubscription } from "../../lib/types";
import { QUERY_KEYS } from "../../api/queries";

/**
 * The success modal's detail, straight from the redemption: the pass runs from
 * now (a coupon is never held for later). `t` is passed in because this runs
 * outside the component tree.
 */
function buildSuccess(grant: CouponRedemption, t: Translate): VoucherSuccess {
  const plan = grant.plan_name || t("subscription.planFallback");
  const from = formatYmd(grant.effective_start_at, ".");
  const to = formatYmd(grant.effective_end_at, ".");
  return {
    subtitle: t("subscription.voucherApplied", { plan }),
    plan,
    type: t("subscription.voucherType"),
    validity: from && to ? `${from}~${to}` : to ? `~${to}` : "-",
  };
}

/** The "already subscribed" notice: when the subscription ends, if it will. */
interface SubscribedNotice {
  endsAt: string | null;
}

/**
 * When a subscription in force ends on its own — a cancelled period or a
 * coupon pass — or null while it renews (or a charge is being decided). The
 * server's `details.ends_at` on `coupon_subscription_active` says the same:
 * `expires_at`, which outlasts `current_period_end` when a renewal that failed
 * is cancelled during its retries or grace (the paid period is already over).
 */
function subscriptionEnd(sub: MySubscription): string | null {
  if (sub.status === "payment_pending") return null;
  return sub.cancel_at_period_end || sub.coupon_backed ? (sub.expires_at ?? sub.current_period_end ?? null) : null;
}

/**
 * What Subscription Management changes: redeeming a voucher (input → success
 * or failure modal), the two-step cancellation (MOR-011 → the reason step
 * MOR-012) and resuming a scheduled cancellation. One request at a time.
 *
 * A coupon is registered only without a subscription in force: with one, the
 * register button explains that instead of opening the code entry, and a
 * `coupon_subscription_active` refusal (the server decides; the screen's copy
 * of the subscription can be stale) shows the same notice.
 */
export function useSubscriptionActions(subscription?: MySubscription | null) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const { bootstrapMe } = useAuth();
  const [busy, setBusy] = useState(false);
  const [voucherOpen, setVoucherOpen] = useState(false);
  const [voucherCode, setVoucherCode] = useState(""); // controlled; survives the fail-modal swap
  const [voucherError, setVoucherError] = useState<string | null>(null);
  const [couponFailOpen, setCouponFailOpen] = useState(false);
  const [voucherSuccess, setVoucherSuccess] = useState<VoucherSuccess | null>(null);
  const [subscribedNotice, setSubscribedNotice] = useState<SubscribedNotice | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);

  function refresh() {
    qc.invalidateQueries({ queryKey: QUERY_KEYS.subscription });
    qc.invalidateQueries({ queryKey: QUERY_KEYS.dashboard });
    qc.invalidateQueries({ queryKey: QUERY_KEYS.invoices });
    // Premium gates read the profile's membership: re-read it too, or a new
    // grant stays treated as free until a reload (best-effort; the server
    // stays the source of truth).
    void bootstrapMe().catch(() => undefined);
  }

  // Redemption is server-authoritative: one POST validates and applies (active
  // from now). Entitlement is never updated locally — refresh() re-reads it.
  // A subscribed member is refused before the code is looked at, and told
  // when they can register it. A code-domain rejection (invalid / already
  // used / revoked / expired) shows the dedicated failure modal. The
  // 10-per-24h attempt cap (429) and temporary failures (network / 5xx) stay
  // inline in the voucher modal — the code itself may well be fine.
  async function redeem(code: string) {
    if (busy) return;
    setBusy(true);
    setVoucherError(null);
    try {
      const grant = await subApi.redeemCoupon(code);
      refresh();
      setVoucherOpen(false);
      setVoucherSuccess(buildSuccess(grant, t)); // → success modal
    } catch (e) {
      if (e instanceof ApiError && e.code === "coupon_subscription_active") {
        const endsAt = e.details?.ends_at;
        setVoucherOpen(false);
        setSubscribedNotice({ endsAt: typeof endsAt === "string" ? endsAt : null });
        refresh(); // the screen thought there was no subscription
      } else if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429) {
        // Code-domain rejection — replace the input modal with the failure modal
        // (code preserved for edit-and-retry). No entitlement change.
        setVoucherOpen(false);
        setCouponFailOpen(true);
      } else {
        setVoucherError(errorMessage(e)); // keep modal open, allow retry
      }
    } finally {
      setBusy(false);
    }
  }

  async function doCancel(reason?: CancellationReason, detail?: string) {
    setBusy(true);
    try {
      await subApi.cancel(reason, detail);
      toast.success(t("subscription.cancelScheduled"));
      setReasonOpen(false);
      refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function resume() {
    if (busy) return;
    setBusy(true);
    try {
      await subApi.resume();
      toast.success(t("subscription.resumed"));
      refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return {
    busy,
    voucher: {
      open: voucherOpen,
      code: voucherCode,
      setCode: setVoucherCode,
      error: voucherError,
      start: () => {
        if (subscription && hasLiveSubscription(subscription)) {
          setSubscribedNotice({ endsAt: subscriptionEnd(subscription) });
          return;
        }
        setVoucherCode(""); // fresh entry
        setVoucherError(null);
        setVoucherOpen(true);
      },
      close: () => {
        if (busy) return;
        setVoucherOpen(false);
        setVoucherError(null);
      },
      redeem,
      failOpen: couponFailOpen,
      // 확인 returns to the input modal with the code preserved for
      // edit-and-retry; no API, no entitlement change.
      closeFail: () => {
        setCouponFailOpen(false);
        setVoucherOpen(true);
      },
      success: voucherSuccess,
      closeSuccess: () => setVoucherSuccess(null),
      subscribed: subscribedNotice,
      closeSubscribed: () => setSubscribedNotice(null),
    },
    cancel: {
      confirmOpen: cancelOpen,
      start: () => setCancelOpen(true),
      keep: () => setCancelOpen(false),
      // MOR-011's 해지 does not cancel yet — it hands over to the optional
      // reason step (MOR-012). Both of that step's buttons finish the
      // cancellation; only the reason sent with it differs. Escape dismisses
      // the step and cancels nothing.
      toReasonStep: () => {
        setCancelOpen(false);
        setReasonOpen(true);
      },
      reasonOpen,
      dismiss: () => !busy && setReasonOpen(false),
      skip: () => !busy && void doCancel(),
      submit: (reason: CancellationReason, detail?: string) => void doCancel(reason, detail),
    },
    resume,
  };
}
