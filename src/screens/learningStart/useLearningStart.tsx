import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { AdditionalLearningCountModal, type AdditionalCount } from "../../components/AdditionalLearningCountModal";
import { TopikPartSelectionModal } from "../../components/TopikPartSelectionModal";
import type { DashboardSummary, DashboardTrack, TopikSection } from "../../lib/types";

/**
 * Starting today's study from a track dashboard (Home, Personalized Learning).
 * TOPIK always picks a part first; once the daily goal is done, a session is
 * additional learning, so its size is asked next (TOPIK: after the part).
 * Returns the `start` the dashboard's button calls and the modals to render.
 */
export function useLearningStart(from: string, summary: DashboardSummary | undefined) {
  const nav = useNavigate();
  const [topikPartOpen, setTopikPartOpen] = useState(false);
  // The count modal's kind (null = closed), the TOPIK part chosen just before
  // it, and whether the part modal chains into the count modal.
  const [countKind, setCountKind] = useState<"conversation" | "topik" | null>(null);
  const [pendingSection, setPendingSection] = useState<TopikSection | null>(null);
  const [topikAdditional, setTopikAdditional] = useState(false);
  // Entitlement for additional learning: the server-authoritative premium flag.
  // `paywall_required` is `!has_premium_access`, which is true for a paid / trial
  // / coupon subscription AND for an admin or tester role (the same gate the
  // additional-learning API enforces), so no separate role check is needed.
  const entitled = summary?.paywall_required === false;

  function start(track: DashboardTrack, goalDone: boolean) {
    if (track.category === "topik") {
      setTopikAdditional(goalDone);
      setTopikPartOpen(true);
    } else if (goalDone) {
      setCountKind("conversation");
    } else {
      nav("/session/conversation", { state: { from } });
    }
  }

  // Confirming the count modal: unsubscribed → subscription screen (no session
  // created / no API call); subscribed → start a new additional session of the
  // chosen size. The daily goal is untouched.
  function startAdditional(count: AdditionalCount) {
    const kind = countKind;
    setCountKind(null);
    if (!entitled) {
      nav("/subscription/start");
      return;
    }
    if (kind === "topik") {
      nav("/session/topik", { state: { from, section: pendingSection, additionalCount: count } });
    } else {
      nav("/session/conversation", { state: { from, additionalCount: count } });
    }
  }

  const modals = (
    <>
      <TopikPartSelectionModal
        open={topikPartOpen}
        level={summary?.tracks.find((tr) => tr.category === "topik")?.level}
        onClose={() => setTopikPartOpen(false)}
        onStart={(part) => {
          setTopikPartOpen(false);
          if (topikAdditional) {
            // Goal already done → chain into the additional-count modal.
            setPendingSection(part);
            setCountKind("topik");
          } else {
            nav("/session/topik", { state: { from, section: part } });
          }
        }}
      />

      <AdditionalLearningCountModal
        open={countKind !== null}
        kind={countKind ?? "conversation"}
        onClose={() => setCountKind(null)}
        onStart={startAdditional}
      />
    </>
  );

  return { start, modals };
}
