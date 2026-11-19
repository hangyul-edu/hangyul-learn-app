import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMySubscription } from "../../api/queries";
import { useTranslation } from "../../i18n";
import { formatLongDate } from "../../lib/format";
import { hasLiveSubscription, isSuspended, isTrialStatus } from "../../lib/subscription";
import icChevron from "../../assets/brand/ic-16-chevron.svg";
import subTrialRibbon from "../../assets/brand/sub-trial-ribbon.svg";
import icStarCheck from "../../assets/brand/ic-star-check.svg";

/**
 * 나의 플랜 — one card, server-driven states. Subscription state is
 * authoritative from /subscriptions/me: trial vs paid vs none is derived from
 * the server status, never from UI copy.
 */
export function PlanCard() {
  const { t, language } = useTranslation();
  const nav = useNavigate();
  const sub = useMySubscription();
  const s = sub.data;
  // "Free trial" only while the trial is actually running (`in_trial`): one
  // whose access was ended early keeps its lifecycle status `trial` (renewal is
  // left alone), but the member is not on a free trial any more. Older
  // payloads without the flag fall back to the status.
  const inTrial = s?.in_trial ?? isTrialStatus(s?.status);
  const subState: "trial" | "paid" | "none" = inTrial ? "trial" : hasLiveSubscription(s) ? "paid" : "none";
  const planName = s?.plan_name || t("more.planFallback");
  // A suspended subscription is no plan in force, but it cannot be subscribed
  // over either: the same card, leading to the open payment.
  const suspended = isSuspended(s);
  // MOR-001 prints the date in the app language, not always in Korean.
  // A period that has already ended is no next billing date: a renewal that
  // failed holds access through its retries and grace (the payment is owed,
  // see Subscription), and one being charged right now has no date yet.
  const [now] = useState(() => Date.now());
  const periodEnded = !!s?.current_period_end && new Date(s.current_period_end).getTime() <= now;
  const nextBilling = periodEnded ? "" : formatLongDate(s?.current_period_end, language);
  // While loading or on error the state is unknown — render a neutral (paid-style)
  // card, never the orange no-subscription CTA.
  const cardVariant = sub.isLoading || sub.isError ? "paid" : subState;
  // No-subscription state has TWO separate targets: the status row (→
  // Subscription Management) and the 구독하기 CTA (→ plan selection). They are
  // sibling buttons, so a CTA tap never triggers the row's action.
  return (
    <section className={`more__sub more__sub--${cardVariant}`} aria-label={t("more.myPlan")}>
      <span className="more__sub-label">{t("more.myPlan")}</span>
      {sub.isLoading ? (
        <div className="more__sub-skeleton" aria-hidden="true" />
      ) : sub.isError ? (
        <div className="more__sub-errrow" role="status">
          <span className="more__sub-empty">{t("more.subLoadError")}</span>
          <button className="more__sub-retry" onClick={() => sub.refetch()}>
            {t("common.retry")}
          </button>
        </div>
      ) : subState === "none" ? (
        <>
          <button
            className="more__sub-plan more__sub-emptyrow"
            onClick={() => nav("/subscription")}
            aria-label={suspended ? t("subscription.suspendedTitle") : t("more.noPlanA11y")}
          >
            <span className="more__sub-title-row">
              <span className="more__sub-empty">{t(suspended ? "subscription.suspendedTitle" : "more.noPlan")}</span>
              <img className="more__sub-chevron" src={icChevron} alt="" aria-hidden="true" />
            </span>
          </button>
          <button
            className="more__sub-cta"
            onClick={() => nav(suspended ? "/account/payment" : "/subscription/start")}
            aria-label={suspended ? t("subscription.completePayment") : t("more.subscribeA11y")}
          >
            {t(suspended ? "subscription.completePayment" : "more.subscribe")}
          </button>
        </>
      ) : (
        <button
          className="more__sub-plan"
          onClick={() => nav("/subscription")}
          aria-label={t("accountFlow.nextBillingA11y", {
            plan: planName,
            billing: nextBilling ? t("accountFlow.nextBillingSuffix", { date: nextBilling }) : "",
          })}
        >
          {subState === "trial" && (
            <span className="more__sub-ribbon">
              <img className="more__sub-ribbon-art" src={subTrialRibbon} alt="" aria-hidden="true" />
              <span className="more__sub-ribbon-row">
                <img className="more__sub-ribbon-check" src={icStarCheck} alt="" aria-hidden="true" />
                <span className="more__sub-ribbon-text">{t("more.freeTrial")}</span>
              </span>
            </span>
          )}
          <span className="more__sub-title-row">
            <span className="more__sub-title">{planName}</span>
            <img className="more__sub-chevron" src={icChevron} alt="" aria-hidden="true" />
          </span>
          {nextBilling && (
            <span className="more__sub-billing">
              <span>{t("more.nextBilling")}</span>
              <span>{nextBilling}</span>
            </span>
          )}
        </button>
      )}
    </section>
  );
}
