import { useTranslation } from "../i18n";

import { SunIcon } from "./brand/HomeIcons";
import { useDashboard } from "../api/queries";

/**
 * The single, server-backed daily-learning sun. Every mounted instance reads the
 * shared dashboard query (`QUERY_KEYS.dashboard`), so when `studied_today` flips (e.g. after the first
 * qualifying view records an activity) all suns across the app re-render together
 * — one source of truth, no page-local state.
 *
 * While the summary is first loading (no cached value yet) the sun renders dimmed
 * rather than a confident OFF, so a cold start doesn't flash gray → lit.
 */
export function DailyLearningSun({ size }: { size?: number }) {
  const { t } = useTranslation();
  const { data, isPending } = useDashboard();
  const studied = data?.studied_today ?? false;
  return (
    <span
      role="img"
      aria-label={t(isPending ? "misc.sunLoading" : studied ? "misc.sunStudied" : "misc.sunNotStudied")}
      style={{
        // inline-flex so the SVG centers on the flex cross-axis instead of
        // sitting on the text baseline (which nudged the sun above the number).
        display: "inline-flex",
        alignItems: "center",
        transition: "opacity 150ms ease",
        opacity: isPending ? 0.5 : 1,
      }}
    >
      <SunIcon size={size} lit={studied} />
    </span>
  );
}
