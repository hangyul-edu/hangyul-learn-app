import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { billingApi } from "../../api/endpoints";
import { SkeletonList } from "../../components/ui/states";
import { useTranslation } from "../../i18n";
import { formatLongDate, formatMoney } from "../../lib/format";
import { hasLiveSubscription, isCancelableStatus, isSuspended, mayNeedPaymentRecovery } from "../../lib/subscription";
import type { MySubscription } from "../../lib/types";

/** One label / value line of the plan card. */
function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="subm__srow">
      <span className="subm__label">{label}</span>
      <span className="subm__value">{value}</span>
    </div>
  );
}

/**
 * 나의 플랜 (authoritative from /subscriptions/me): the plan, next billing,
 * renewal amount and 해지하기 — or the no-plan prompt — and, once a
 * cancellation is scheduled, the notice band with 해지 취소.
 */
export function PlanSection({
  query,
  busy,
  onCancel,
  onResume,
}: {
  query: { isLoading: boolean; isError: boolean; data: MySubscription | null | undefined; refetch: () => unknown };
  busy: boolean;
  onCancel: () => void;
  onResume: () => void;
}) {
  const { t, language } = useTranslation();
  const nav = useNavigate();
  const m = query.data;
  // A cancelled subscription keeps its status, so it still shows (with
  // 해지 취소) until it lapses.
  const hasSub = hasLiveSubscription(m);
  const status = m?.status ?? "";
  const scheduledCancel = !!m?.cancel_at_period_end;
  const planName = m?.plan_name || t("subscription.planFallback");
  const endDate = formatLongDate(m?.current_period_end, language);
  // When access actually ends without a renewal. For a member who cancels
  // during the retries or grace the paid period has already ended while
  // access is held to `expires_at` (the retry, then grace_end), so the
  // cancellation band names the later of the two, never a date gone by.
  const accessEnd =
    m?.expires_at && (!m.current_period_end || new Date(m.expires_at) > new Date(m.current_period_end))
      ? m.expires_at
      : m?.current_period_end;
  const accessEndDate = formatLongDate(accessEnd, language);
  // A renewal that failed: the period ended unpaid while access holds through
  // the retries and grace. GET /billing/recovery (the payment screen's own
  // query, so it is shared) says whether a payment is outstanding; then the
  // ended period's date is no "next billing date", and the card points to
  // 결제 완료하기 on the payment screen, where the open invoice is paid.
  const recoveryQ = useQuery({
    queryKey: ["payment-recovery"],
    queryFn: billingApi.recovery,
    enabled: hasSub && mayNeedPaymentRecovery(m),
  });
  const owed = hasSub && mayNeedPaymentRecovery(m) && !!recoveryQ.data?.recovery_required;
  // With a cancellation scheduled the API refuses the payment (retry blocked:
  // `cancelled`, "resume it first"), so the way back is 해지 취소 in the
  // cancellation band, not a 결제 완료하기 that leads to that refusal.
  const paymentDue = owed && !scheduledCancel;
  // Read once per visit: whether the shown period has already ended.
  const [now] = useState(() => Date.now());
  const periodEnded = !!m?.current_period_end && new Date(m.current_period_end).getTime() <= now;
  // What each renewal charges, in the subscription's own currency (kept
  // whatever the phone number now bills in). Not for a coupon pass or a
  // cancellation that will not renew.
  const renewal =
    m?.renewal_amount_cents != null && m.plan_currency && !scheduledCancel && !m.coupon_backed
      ? t(m.interval === "year" ? "subscription.renewalYear" : "subscription.renewalMonth", {
          amount: formatMoney(m.renewal_amount_cents, m.plan_currency),
        })
      : null;
  return (
    <>
      <h2 className="subm__h">{t("subscription.myPlanHeading")}</h2>

      {query.isLoading ? (
        <SkeletonList rows={1} height={90} />
      ) : query.isError ? (
        <div className="subm__err">
          <span>{t("subscription.loadError")}</span>
          <button className="subm__retry" onClick={() => query.refetch()}>
            {t("common.retry")}
          </button>
        </div>
      ) : hasSub ? (
        <div className="subm__sub">
          <Row label={t("subscription.planLabel")} value={planName} />
          {/* An ended period's date is no next billing date: not while it
              is owed, and not once a cancellation means nothing renews. */}
          {endDate && !(periodEnded && (owed || scheduledCancel)) && (
            <div className="subm__srow">
              {/* MOR-014 keeps the 다음 결제일 label in the cancelling state
                  too and adds a 구독 상태 row underneath. */}
              <span className="subm__label">{t("subscription.nextBilling")}</span>
              <span className="subm__value">{endDate}</span>
            </div>
          )}
          {renewal && <Row label={t("subscription.renewalLabel")} value={renewal} />}
          {scheduledCancel && <Row label={t("subscription.statusLabel")} value={t("subscription.statusCanceling")} />}
          {paymentDue && <Row label={t("subscription.statusLabel")} value={t("subscription.statusPaymentDue")} />}
          {/* Every state the server lets a member cancel from (not expired
              or suspended): `trial_ending` is a trial in its last 72h —
              exactly when a member most wants to cancel before the first
              charge — and a renewal being retried can be stopped too. A
              coupon pass (status `active`, no provider) renews nothing, so
              there is nothing to cancel. */}
          {!scheduledCancel && !m?.coupon_backed && isCancelableStatus(status) && (
            <button className="subm__cancel" onClick={onCancel}>
              {t("subscription.cancel")}
            </button>
          )}
        </div>
      ) : isSuspended(m) ? (
        /* The renewal invoice is still open and POST /subscriptions refuses
           this state, so the way back is paying it, not subscribing. */
        <div className="subm__nosub">
          <div className="subm__nosub-text">
            <p className="subm__nosub-1">{t("subscription.suspendedTitle")}</p>
            <p className="subm__nosub-2">{t("subscription.suspendedSub")}</p>
          </div>
          <button className="subm__subscribe" onClick={() => nav("/account/payment")}>
            {t("subscription.completePayment")}
          </button>
        </div>
      ) : (
        <div className="subm__nosub">
          <div className="subm__nosub-text">
            <p className="subm__nosub-1">{t("subscription.noPlanTitle")}</p>
            <p className="subm__nosub-2">{t("subscription.noPlanSub")}</p>
          </div>
          <button className="subm__subscribe" onClick={() => nav("/subscription/start")}>
            {t("subscription.subscribe")}
          </button>
        </div>
      )}

      {/* MOR-014 (624:9944) — once a cancellation is scheduled the 해지하기
          link is replaced by a full-bleed 85px band: three Gray 5 lines and
          a 111x42 해지 취소 button pinned at (228, 22) inside it. */}
      {/* The unpaid renewal: why the date passed, and the way to fix it. The
          same band as the cancellation notice (MOR-014 624:9949), which no
          frame draws for this state. */}
      {paymentDue && (
        <div className="subm__cnotice subm__cnotice--due" role="status">
          <p className="subm__cnotice-text">
            {t("subscription.paymentDueNotice1")}
            <br />
            {t("subscription.paymentDueNotice2")}
          </p>
          <button className="subm__cnotice-btn" onClick={() => nav("/account/payment")}>
            {t("subscription.completePayment")}
          </button>
        </div>
      )}

      {hasSub && scheduledCancel && (
        <div className="subm__cnotice">
          <p className="subm__cnotice-text">
            {t("subscription.cancelNotice1", { date: accessEndDate })}
            <br />
            {t("subscription.cancelNotice2")}
            <br />
            {t("subscription.cancelNotice3")}
          </p>
          <button className="subm__cnotice-btn" onClick={onResume} disabled={busy}>
            {t("subscription.resume")}
          </button>
        </div>
      )}
    </>
  );
}
