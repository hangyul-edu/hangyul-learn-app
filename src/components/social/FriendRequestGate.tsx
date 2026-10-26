import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { friendApi } from "../../api/endpoints";
import { SOCIAL_KEYS } from "../../api/queries";
import { useAuth } from "../../hooks/auth";
import { useToast } from "../../hooks/toast";
import { useBlockingOverlayPresent } from "../../hooks/useBlockingOverlay";
import { useTranslation } from "../../i18n";
import { ApiError } from "../../lib/http";
import {
  promptEligiblePath,
  promptOrder,
  rememberShownFriendRequest,
  subscribeFriendRequestPrompts,
  useShownFriendRequests,
} from "../../lib/friendRequestPrompts";
import { USER_EVENT, subscribeUserEvents, useRealtimeConnected } from "../../lib/userEvents";
import { IncomingFriendRequestSheet } from "./IncomingFriendRequestSheet";

/**
 * Requests arrive over the realtime stream (`friend.request.received`, see
 * RealtimeSync). Only while that stream is down does a foreground app fall
 * back to asking this often; the poll stops while the tab is hidden, and a
 * focus / visibility change asks at once.
 */
export const FRIEND_REQUEST_POLL_MS = 20_000;
/**
 * Pause between one sheet closing and the next opening. The sheet pushes a
 * history entry while open (Modal's back-gesture close) and pops it
 * asynchronously on close; a sheet opened inside that window would be closed
 * by the pop.
 */
export const NEXT_PROMPT_DELAY_MS = 400;

type Active = { id: string; explicit: boolean };

/**
 * Raises the friend-request sheet (Figma LEG-021) over the current screen.
 * Mounted once inside the router's root layout, so it sees every screen.
 *
 * - A request that arrives while the app is open is raised where the learner
 *   is, unless they are in a lecture or a learning session — then it waits
 *   for the next main screen (`promptEligiblePath`). The same holds for a cold
 *   start or a resume from the background: the requests load once the session
 *   is ready, and the sheet opens as soon as the screen allows it.
 * - Each request is raised on its own at most once per account, remembered
 *   across restarts the moment the sheet appears (`rememberShownFriendRequest`).
 *   Closing it leaves the request pending on the Received tab.
 * - One sheet at a time, oldest request first; the next waits until the
 *   current one has closed. A request is re-read from the server right before
 *   it opens, so one accepted, declined or cancelled meanwhile is skipped.
 * - Nothing opens while another popup (`.overlay`) is on screen.
 * - A notification tap (`openFriendRequestPrompt`) goes first, may reopen a
 *   request already shown, and lands on the Received tab with a notice when
 *   the request is no longer pending.
 */
export function FriendRequestGate() {
  const { status, me } = useAuth();
  const loc = useLocation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { t } = useTranslation();

  // Only a member who has finished signing up: no prompt over the profile /
  // onboarding steps, or a social sign-up's terms and phone steps.
  const ready =
    status === "signed-in" &&
    !!me &&
    !!me.nickname &&
    me.onboarding_completed &&
    !me.phone_verification_pending &&
    !me.terms_agreement_pending;
  const userId = ready ? me.user_id : null;

  // Shares the Received tab's cache, so the tab count and the prompt always
  // agree. The stream invalidates it as requests arrive; the poll is the
  // fallback while the stream is down, and runs only here.
  const connected = useRealtimeConnected();
  const received = useQuery({
    queryKey: SOCIAL_KEYS.received,
    queryFn: friendApi.received,
    enabled: !!userId,
    refetchInterval: connected ? false : FRIEND_REQUEST_POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });

  // Back from the background: ask straight away rather than at the next tick.
  useEffect(() => {
    if (!userId) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void qc.invalidateQueries({ queryKey: SOCIAL_KEYS.received });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [userId, qc]);

  const shown = useShownFriendRequests(userId);
  const overlay = useBlockingOverlayPresent();
  const [active, setActive] = useState<Active | null>(null);
  const activeRef = useRef<Active | null>(null);
  useLayoutEffect(() => {
    activeRef.current = active;
  });
  const [cooldown, setCooldown] = useState(false);
  const [explicitQueue, setExplicitQueue] = useState<string[]>([]);
  // Requests the server no longer knows (404 on re-read, or withdrawn), until the list catches up.
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  const markGone = useCallback((id: string) => setGone((g) => (g.has(id) ? g : new Set(g).add(id))), []);
  const confirmingRef = useRef(false);

  useEffect(
    () =>
      subscribeFriendRequestPrompts((id) => {
        if (activeRef.current?.id === id) return; // already on screen
        setExplicitQueue((q) => (q.includes(id) ? q : [...q, id]));
      }),
    [],
  );

  // Signing out drops everything queued for the previous account.
  const [queuedFor, setQueuedFor] = useState(userId);
  if (queuedFor !== userId) {
    setQueuedFor(userId);
    if (!userId) {
      setExplicitQueue([]);
      setActive(null);
      setGone(new Set());
    }
  }

  const eligible = !!userId && promptEligiblePath(loc.pathname) && !overlay && !active && !cooldown;
  const explicitId = explicitQueue[0] ?? null;
  const nextAuto = explicitId
    ? null
    : (promptOrder(received.data?.requests ?? []).find((r) => !shown.has(r.request_id) && !gone.has(r.request_id))
        ?.request_id ?? null);
  const candidate = explicitId ?? nextAuto;

  // Open the next request once the screen allows it, after confirming with
  // the server that it is still pending.
  useEffect(() => {
    if (!eligible || !candidate || confirmingRef.current) return;
    const id = candidate;
    const explicit = id === explicitId;
    confirmingRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const fresh = await friendApi.getRequest(id);
        if (cancelled) return;
        // Seed the sheet's own query so it renders at once.
        qc.setQueryData(["friend-request", id], fresh);
        setActive({ id, explicit });
      } catch (e) {
        if (cancelled) return;
        const notFound = e instanceof ApiError && e.status === 404;
        if (notFound) markGone(id);
        if (explicit && notFound) {
          // The request was handled (or withdrawn) meanwhile: show its current
          // state — the Received tab, with a notice.
          toast.show(t("incomingRequest.noLongerPending"), "notice");
          nav("/social?tab=received");
        }
        void qc.invalidateQueries({ queryKey: SOCIAL_KEYS.received });
      } finally {
        if (!cancelled) {
          confirmingRef.current = false;
          if (explicit) setExplicitQueue((q) => (q[0] === id ? q.slice(1) : q));
        }
      }
    })();
    return () => {
      cancelled = true;
      confirmingRef.current = false;
    };
  }, [eligible, candidate, explicitId, qc, nav, toast, t, markGone]);

  // Remembered only once the sheet is on screen, never for a request that was
  // merely queued — in the same commit that mounted it (a layout effect), so a
  // sheet seen is always a sheet remembered, even if the app goes away at once.
  useLayoutEffect(() => {
    if (active && userId) rememberShownFriendRequest(userId, active.id);
  }, [active, userId]);

  const cooldownTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (cooldownTimer.current !== null) window.clearTimeout(cooldownTimer.current);
    },
    [],
  );
  const close = useCallback(() => {
    setActive(null);
    setCooldown(true);
    cooldownTimer.current = window.setTimeout(() => {
      cooldownTimer.current = null;
      setCooldown(false);
    }, NEXT_PROMPT_DELAY_MS);
  }, []);

  // A request withdrawn by its sender leaves the queue — and the screen, if
  // its sheet is the one open — before anyone answers a request that is gone.
  useEffect(
    () =>
      subscribeUserEvents((event) => {
        if (event.type !== USER_EVENT.friendRequestCancelled) return;
        const id = event.data.request_id;
        if (typeof id !== "string") return;
        markGone(id);
        setExplicitQueue((q) => q.filter((x) => x !== id));
        if (activeRef.current?.id === id) {
          toast.show(t("incomingRequest.noLongerPending"), "notice");
          close();
        }
      }),
    [toast, t, close, markGone],
  );

  if (!userId) return null;
  return <IncomingFriendRequestSheet open={!!active} requestId={active?.id ?? null} onClose={close} />;
}
