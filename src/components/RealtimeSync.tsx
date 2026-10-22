import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../hooks/auth";
import { API_BASE_URL } from "../lib/config";
import { getAccessToken, refreshAccessToken } from "../lib/http";
import { UserEventStream, type RealtimeEvent } from "../lib/realtime";
import { SOCIAL_KEYS, QUERY_KEYS } from "../api/queries";
import { LIFECYCLE_KEY } from "../screens/LeagueLifecycleModals";
import { USER_EVENT, emitUserEvent, setRealtimeStatus } from "../lib/userEvents";

export const EVENTS_STREAM_PATH = "/events/stream";

/** The query keys a (re)connection re-reads: what the stream would have told
 *  us about while it was down. Cheap, and each one is read by an open screen
 *  anyway. */
export const LIVE_QUERY_KEYS: readonly (readonly string[])[] = [
  QUERY_KEYS.notifUnread,
  SOCIAL_KEYS.received,
  SOCIAL_KEYS.friends,
  SOCIAL_KEYS.sent,
  LIFECYCLE_KEY,
];

/**
 * Keeps the member's realtime stream open while signed in and turns its
 * events into cache invalidations — so the bell, the friend lists, the
 * friend-request gate and the league lifecycle update the moment the server
 * knows — and re-emits them for screens that keep their own state
 * (`subscribeUserEvents`). Mounted once at the app root.
 */
export function RealtimeSync() {
  const { status } = useAuth();
  const qc = useQueryClient();
  const everConnected = useRef(false);

  useEffect(() => {
    if (status !== "signed-in") return;
    const invalidate = (keys: readonly (readonly string[])[]) => {
      for (const key of keys) void qc.invalidateQueries({ queryKey: [...key] });
    };
    const apply = (event: RealtimeEvent) => {
      switch (event.type) {
        case USER_EVENT.hello:
          // A fresh connection after a gap: whatever changed meanwhile that
          // the server could not replay is picked up by re-reading.
          if (everConnected.current && !event.data.resumed) invalidate(LIVE_QUERY_KEYS);
          everConnected.current = true;
          break;
        case USER_EVENT.resync:
          invalidate(LIVE_QUERY_KEYS);
          break;
        case USER_EVENT.notificationCreated:
          invalidate([QUERY_KEYS.notifUnread]);
          if (event.data.category === "league")
            invalidate([LIFECYCLE_KEY, QUERY_KEYS.leagueMe, QUERY_KEYS.leagueSeason]);
          break;
        case USER_EVENT.friendRequestReceived:
        case USER_EVENT.friendRequestCancelled:
          invalidate([SOCIAL_KEYS.received]);
          break;
        case USER_EVENT.friendRequestAccepted:
          invalidate([SOCIAL_KEYS.friends, SOCIAL_KEYS.sent, QUERY_KEYS.leagueRankings]);
          break;
        case USER_EVENT.friendRequestRejected:
          invalidate([SOCIAL_KEYS.sent]);
          break;
        case USER_EVENT.friendRemoved:
          invalidate([SOCIAL_KEYS.friends, QUERY_KEYS.leagueRankings]);
          break;
        default:
          break;
      }
      emitUserEvent(event);
    };
    const stream = new UserEventStream({
      url: API_BASE_URL + EVENTS_STREAM_PATH,
      getToken: getAccessToken,
      refreshToken: refreshAccessToken,
      onEvent: apply,
      onStatus: setRealtimeStatus,
    });
    const wake = () => {
      if (document.visibilityState === "visible") stream.wake();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    stream.start();
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      stream.stop();
    };
  }, [status, qc]);

  return null;
}
