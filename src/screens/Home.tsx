import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Async, SkeletonList } from "../components/ui/states";
import { useAuth } from "../hooks/auth";
import { BellIcon, LectureShortcutArt, ReviewShortcutArt, TopNavChevron } from "../components/brand/HomeIcons";
import { DailyLearningSun } from "../components/DailyLearningSun";
import { TrackDashboard } from "../components/TrackDashboard";
import { T, useTranslation } from "../i18n";
import { useLearningStart } from "./learningStart/useLearningStart";
import type { DashboardSummary, DashboardTrack } from "../lib/types";
import { settingsOrigin } from "../lib/settingsNav";
import { useDashboard, useMySubscription, useUnreadNotifications } from "../api/queries";
import { isSuspended } from "../lib/subscription";

/**
 * Greeting — Figma KO 1825:26666 / EN 1825:28613.
 *
 * The emphasis sits in a different place in each language ("00님, 반가워요!"
 * leads with the name; "Welcome, Elsy!" trails it), so the message carries its
 * own emphasis marker rather than the JSX wrapping a fixed position.
 */
function Greeting({ name }: { name: string }) {
  return (
    <h1 className="home__greet">
      <T k="home.greeting" vars={{ name }} />
    </h1>
  );
}

/** The non-subscriber band; a suspended member is sent to finish the payment instead. */
function HomeUpsell() {
  const nav = useNavigate();
  const { t } = useTranslation();
  const suspended = isSuspended(useMySubscription().data);
  return (
    <button className="home__upsell" onClick={() => nav(suspended ? "/account/payment" : "/subscription/start")}>
      <span className="home__upsell-text">
        {t(suspended ? "subscription.suspendedTitle" : "home.promoQuestion")}{" "}
        <b className="home__upsell-hl">{t(suspended ? "subscription.completePayment" : "home.promoCta")}</b>
      </span>
      <TopNavChevron tone="gold" />
    </button>
  );
}

export function Home() {
  const nav = useNavigate();
  const { me } = useAuth();
  const { t } = useTranslation();
  const q = useDashboard();
  const unread = useUnreadNotifications();
  const [tab, setTab] = useState(0);
  const nickname = me?.nickname ?? me?.name ?? t("home.defaultNickname");

  const learning = useLearningStart("/home", q.data);

  return (
    <div className="screen home">
      <div className="screen__body screen__body--nav home__body">
        <header className="home__header">
          <Greeting name={nickname} />
          <button
            className="home__bell"
            onClick={() => nav("/notifications")}
            aria-label={t(unread.data?.has_unread ? "home.notificationsUnread" : "home.notifications")}
          >
            <BellIcon />
            {unread.data?.has_unread && <span className="home__bell-dot" aria-hidden="true" />}
          </button>
        </header>

        <Async
          loading={q.isLoading}
          error={q.error}
          data={q.data}
          onRetry={() => q.refetch()}
          skeleton={<SkeletonList rows={3} height={120} />}
        >
          {(d: DashboardSummary) => {
            const tracks = d.tracks;
            // Clamped: a refetch may return fewer tracks than the tab chosen
            // before it, and the tab bar must still mark the one shown.
            const shownTab = Math.max(0, Math.min(tab, tracks.length - 1));
            const active: DashboardTrack | undefined = tracks[shownTab];
            const target = active?.goal.target ?? 0;
            const rawCurrent = active?.goal.current ?? 0;
            // Completed = authoritative flag AND a valid goal reached (guards
            // against a zero/absent goal). Evaluated for the SELECTED track only.
            const done = !!active && target > 0 && (active.goal.achieved || rawCurrent >= target);
            // Show the true count, including additional-learning overage past the
            // goal (e.g. 7/5) — only the gauge fill (ratio→pct) is clamped to 100%.
            const shownCurrent = rawCurrent;
            const ratio = target ? rawCurrent / target : 0;
            return (
              <>
                {/* Streak */}
                <button className="home__streak" onClick={() => nav("/streak")}>
                  <DailyLearningSun size={50} />
                  <span className="home__streak-text">{t("home.streak", { days: d.streak_days })}</span>
                  <TopNavChevron />
                </button>

                {tracks.length > 0 && active && (
                  <TrackDashboard
                    tracks={tracks}
                    active={active}
                    tab={shownTab}
                    onTab={setTab}
                    onSettings={() => nav("/recommend/settings", { state: settingsOrigin("/home") })}
                    ratio={ratio}
                    current={shownCurrent}
                    target={target}
                    done={done}
                    onStart={() => learning.start(active, done)}
                  />
                )}

                {/* Shortcuts */}
                <div className="home__shortcuts">
                  <button className="home__shortcut" onClick={() => nav("/courses")}>
                    <LectureShortcutArt />
                    <span className="home__shortcut-label">{t("home.shortcutClasses")}</span>
                  </button>
                  <button className="home__shortcut" onClick={() => nav("/saved")}>
                    <ReviewShortcutArt />
                    <span className="home__shortcut-label">{t("home.shortcutReview")}</span>
                  </button>
                </div>

                {/* Non-subscriber promotion */}
                {d.paywall_required && <HomeUpsell />}
              </>
            );
          }}
        </Async>
      </div>

      {learning.modals}
    </div>
  );
}
