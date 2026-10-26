import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { gameApi } from "../../api/endpoints";
import { QUERY_KEYS } from "../../api/queries";
import { useRealtimeConnected } from "../../lib/userEvents";
import type { LeagueLifecycleResponse, LeagueStatus } from "../../lib/types";

/** The one league read: the member's standing, the season and the entry
 *  lifecycle together (`GET /leagues/status`). A mutation that answers with a
 *  lifecycle alone folds it in with `seedLifecycle` and then invalidates the
 *  key, since the standing and the season may have moved with it. */
export const STATUS_KEY = QUERY_KEYS.leagueStatus;

/** The functional update for `setQueryData(STATUS_KEY, …)` after a lifecycle
 *  mutation: the new lifecycle over the cached standing and season, so no
 *  stale modal flashes while the re-read is in flight. */
export const seedLifecycle =
  (lifecycle: LeagueLifecycleResponse) =>
  (prev: LeagueStatus | undefined): LeagueStatus | undefined =>
    prev && { ...prev, lifecycle };

const betweenWeeks = (status: LeagueStatus | undefined) =>
  status?.lifecycle.state === "RESULT_VIEWED_WAITING_NEXT_LEAGUE";

const settling = (status: LeagueStatus | undefined) => status?.lifecycle.state === "RESULT_SETTLING";

/** How often a member watching their week being settled re-reads. The server
 *  settles within a minute or two of the week's end, and nothing announces
 *  the result over the realtime stream, so this polls whether or not it is
 *  connected. */
export const SETTLING_POLL_MS = 30_000;

/** Server-authoritative League state.
 *
 *  Polls in `RESULT_VIEWED_WAITING_NEXT_LEAGUE` — the gap between weeks,
 *  which ends at a time the server already knows — and refetches on foreground
 *  so the preparing modal swaps to the new-league modal the moment the backend
 *  reports availability. Polls in `RESULT_SETTLING` too: the week has ended
 *  and the server is settling it, which takes moments, and the result modal
 *  should follow without the member having to leave and come back.
 *
 *  `WAITING_FOR_ALLOCATION` is deliberately *not* polled: it ends when other
 *  learners turn up, which no interval can predict, and a member watching that
 *  modal is not waiting on a tick. They are sent Home, and the push that
 *  announces their new league brings them back. */
export function useLeagueStatus<T = LeagueStatus>(select?: (status: LeagueStatus) => T) {
  // The new league is announced over the realtime stream (its `league`
  // notification invalidates this query — RealtimeSync); the interval is the
  // fallback while that stream is down.
  const connected = useRealtimeConnected();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: STATUS_KEY,
    queryFn: gameApi.leagueStatus,
    select,
    refetchInterval: (q) =>
      settling(q.state.data) ? SETTLING_POLL_MS : betweenWeeks(q.state.data) && !connected ? 60_000 : false,
  });
  const refetch = query.refetch;
  useEffect(() => {
    // `select` may have narrowed `data`, so the gate reads the cached status.
    const onForeground = () => {
      const cached = qc.getQueryData<LeagueStatus>(STATUS_KEY);
      if (!document.hidden && (betweenWeeks(cached) || settling(cached))) void refetch();
    };
    document.addEventListener("visibilitychange", onForeground);
    window.addEventListener("focus", onForeground);
    return () => {
      document.removeEventListener("visibilitychange", onForeground);
      window.removeEventListener("focus", onForeground);
    };
  }, [qc, refetch]);
  return query;
}

const selectLifecycle = (status: LeagueStatus) => status.lifecycle;

/** The entry lifecycle alone, for a screen that needs nothing else of the
 *  status (League Result). Same query, same cache. */
export function useLeagueLifecycle() {
  return useLeagueStatus(selectLifecycle);
}
