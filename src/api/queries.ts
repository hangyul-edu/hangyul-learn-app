import { useQuery, useQueryClient } from "@tanstack/react-query";
import { dashboardApi, notifApi, settingsApi, subApi } from "./endpoints";

/**
 * Queries several screens read, declared once so their cache keys and options
 * stay in step (an invalidation by key reaches every reader).
 */

/**
 * Cache keys that are read in one place and invalidated or written from
 * another (a mutation, the attendance check-in, the realtime stream). A key
 * used by a single screen stays with that screen; a composite key extends one
 * of these (`[...QUERY_KEYS.management, period]`), so invalidating the prefix
 * reaches every variant.
 */
export const QUERY_KEYS = {
  /** Today's tracks, goals and streak flags (`useDashboard`). */
  dashboard: ["dashboard"],
  streak: ["streak"],
  points: ["points"],
  /** Which AI and voice features the server offers (components/FeaturesProvider). */
  features: ["features"],
  notifUnread: ["notif-unread"],
  learningPrefs: ["learning-prefs"],
  /** Learning Management stats, by period. */
  management: ["management"],
  subscription: ["sub-me"],
  offers: ["sub-offers"],
  /** The paged payment history. */
  invoices: ["invoices-inf"],
  paymentMethods: ["payment-methods"],
  /** International card options (currencies); not card data, so cacheable. */
  intlCardOptions: ["intl-card-options"],
  /** The member's standing, the season and the entry lifecycle in one
   *  (`gameApi.leagueStatus`, read through screens/league/useLeagueStatus). */
  leagueStatus: ["league-status"],
  /** Regular and friend leaderboards, by kind. */
  leagueRankings: ["league-rankings"],
  /** The lecture catalog, by course, by series and by lecture (+ language);
   *  a completed lecture invalidates the first three. */
  course: ["course"],
  courses: ["courses"],
  series: ["series"],
  lecture: ["lecture"],
  /** The notice list, by language; opening a notice clears its `is_new`. */
  notices: ["notices"],
} as const;

/** Today's dashboard: tracks and goals, streak flags, premium access. */
export function useDashboard({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: QUERY_KEYS.dashboard, queryFn: dashboardApi.summary, enabled });
}

/** Whether any notification is unread (the bell's dot). */
export function useUnreadNotifications() {
  return useQuery({
    queryKey: QUERY_KEYS.notifUnread,
    queryFn: () => notifApi.unread(),
    staleTime: 30_000,
  });
}

/** The member's subscription (`status: "expired"` when there has never been one). */
export function useMySubscription() {
  return useQuery({ queryKey: QUERY_KEYS.subscription, queryFn: subApi.mine });
}

/** Per-track learning preferences (level, daily goal, order). */
export function useLearningPrefs() {
  return useQuery({ queryKey: QUERY_KEYS.learningPrefs, queryFn: settingsApi.learning });
}

/** The friend lists Social and the friend league read. */
export const SOCIAL_KEYS = {
  friends: ["friends"],
  received: ["friend-requests-received"],
  sent: ["friend-requests-sent"],
} as const;

/** After a friend action: every Friend-Management + Friend-League surface. */
export function useRefreshSocial() {
  const qc = useQueryClient();
  return () =>
    [SOCIAL_KEYS.friends, SOCIAL_KEYS.received, SOCIAL_KEYS.sent, QUERY_KEYS.leagueRankings].forEach((key) =>
      qc.invalidateQueries({ queryKey: key }),
    );
}
