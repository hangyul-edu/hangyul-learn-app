import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { setAuthHandlers, ApiError, NetworkError } from "../lib/http";
import { authApi, userApi } from "../api/endpoints";
import { resetChannelTalkUser } from "../lib/channelTalk";
import { clearLearningDrafts } from "../lib/learningDrafts";
import { clearSession, loadSession, saveSession } from "../lib/storage";
import type { StoredSession } from "../lib/storage";
import type { Me } from "../lib/types";
import { useEffectEvent } from "./useEffectEvent";
import { AuthContext, STARTUP_TIMEOUT_MS, sameSignIn, sessionIdOf, type AuthCtx, type Status } from "./auth";
import { forgetPushToken, unregisterPushDevice } from "../native/push";

const TIMED_OUT = Symbol("timed out");

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [storedAtLaunch] = useState(loadSession);
  // With no stored session there is nothing to check at launch.
  const [status, setStatus] = useState<Status>(storedAtLaunch ? "booting" : "signed-out");
  const [me, setMeState] = useState<Me | null>(null);
  const sessionRef = useRef<StoredSession | null>(storedAtLaunch);
  // Counts sign-ins and sign-outs. Refreshing or adopting a rotated pair
  // replaces sessionRef.current but stays the same sign-in, so it is not
  // counted.
  const signInsRef = useRef(0);
  // Numbers the launch checks; only the latest one's answer is used.
  const startupRef = useRef(0);

  // The stored session is shared by every open tab, and refresh tokens are
  // single-use: once another tab rotates the pair, the copy held here is dead.
  // Adopt the stored pair when it is a newer pair for the SAME server session,
  // so this tab neither sends a revoked refresh token nor signs everyone out
  // after losing that race. A different session (another account signed in
  // elsewhere) is never adopted — this tab keeps acting as the user it shows.
  const currentSession = useCallback((): StoredSession | null => {
    const held = sessionRef.current;
    if (!held) return null;
    const stored = loadSession();
    if (stored && stored.refreshToken !== held.refreshToken) {
      const sid = sessionIdOf(held.refreshToken);
      if (sid !== null && sid === sessionIdOf(stored.refreshToken)) sessionRef.current = stored;
    }
    return sessionRef.current;
  }, []);

  const hardSignOut = useCallback(() => {
    const held = sessionRef.current;
    signInsRef.current += 1;
    sessionRef.current = null;
    // Storage is shared by every tab. When another tab has since signed in as
    // someone else, that session is theirs: this tab never adopted it (see
    // currentSession), so signing out here must not delete it either.
    const stored = loadSession();
    if (!stored || !held || sameSignIn(stored.refreshToken, held.refreshToken)) clearSession();
    setMeState(null);
    setStatus("signed-out");
    qc.clear();
    // The support messenger is still booted as this member; on a shared
    // device the next person would otherwise see their chats.
    resetChannelTalkUser();
    // Likewise the study sets and drafts this tab kept for resuming.
    clearLearningDrafts();
    // Native apps: this device must stop receiving the member's pushes, also
    // when the server could not be told (an expired session).
    void forgetPushToken();
  }, [qc]);

  // Wire the http layer to this provider's session (token read + refresh + expiry).
  useEffect(() => {
    setAuthHandlers({
      getAccessToken: () => currentSession()?.accessToken ?? null,
      getRefreshToken: () => currentSession()?.refreshToken ?? null,
      onRefreshed: (sent, access, refresh, expiresIn) => {
        // The answer belongs to the sign-in whose refresh token was sent. A
        // sign-in that finished meanwhile (the completion screen applying a
        // new account during the launch check) must not be overwritten with
        // the previous account's pair.
        const held = sessionRef.current;
        if (!held || !sameSignIn(held.refreshToken, sent)) return;
        sessionRef.current = {
          ...held,
          accessToken: access,
          refreshToken: refresh,
          accessExpiresAt: Date.now() + expiresIn * 1000,
        };
        saveSession(sessionRef.current);
      },
      onExpired: () => hardSignOut(),
    });
  }, [currentSession, hardSignOut]);

  const applyTokens = useCallback(
    (t: { access_token: string; refresh_token: string; expires_in: number }, autoLogin: boolean) => {
      const s: StoredSession = {
        accessToken: t.access_token,
        refreshToken: t.refresh_token,
        accessExpiresAt: Date.now() + (t.expires_in ?? 1800) * 1000,
        autoLogin,
      };
      signInsRef.current += 1;
      sessionRef.current = s;
      saveSession(s);
    },
    [],
  );

  const bootstrapMe = useCallback(async (): Promise<Me> => {
    const profile = await userApi.me();
    setMeState(profile);
    setStatus("signed-in");
    return profile;
  }, []);

  const setMe = useCallback((m: Me | ((prev: Me | null) => Me)) => {
    setMeState((prev) => (typeof m === "function" ? (m as (p: Me | null) => Me)(prev) : m));
  }, []);

  // Server-side revocation only (no local sign-out). Resolves on success and on
  // a definitive 4xx (an already-invalid/expired session is effectively logged
  // out). THROWS only for temporary/retryable failures (5xx, 429 or network), so
  // the caller can keep the user signed in and surface a failure modal.
  const revokeSession = useCallback(async () => {
    const refresh = sessionRef.current?.refreshToken;
    if (!refresh) return; // nothing to revoke → treat as done
    // While the session still works: take this device off the member's push
    // addresses. It must finish before the logout ends the session, so it is
    // awaited, for at most 3 s (native/push.ts); a failure never stops the
    // sign-out.
    await unregisterPushDevice();
    try {
      await authApi.logout(refresh);
    } catch (e) {
      if (isTransient(e)) throw e;
      /* 4xx / already-revoked → normalize as effectively logged out (done) */
    }
  }, []);

  // Auto-login on cold start: with a stored session, load the profile. The
  // status is already "booting" when this starts.
  const startupCheck = useCallback(async () => {
    const attempt = ++startupRef.current;
    // A sign-in can finish while this check is in flight — returning from a
    // social provider reloads the app with the previous session stored, and
    // the completion screen applies the new one. The answer then concerns a
    // session that is no longer ours: never sign out, or show, over it.
    // A refresh during the check (the stored access token has usually
    // expired by the next launch) is the same sign-in, and must not count.
    // A retry or unmount makes this attempt's answer stale too.
    const signIn = signInsRef.current;
    const current = () => startupRef.current === attempt && signInsRef.current === signIn;
    // Only the profile request is cancelled on timeout. A token refresh it
    // started keeps running: the server may already have rotated the
    // single-use refresh token, and only that answer carries the new one.
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => resolve(TIMED_OUT), STARTUP_TIMEOUT_MS);
    });
    try {
      const answer = await Promise.race([userApi.me({ signal: abort.signal }), timeout]);
      if (!current()) return;
      if (answer === TIMED_OUT) {
        setStatus("unreachable");
      } else {
        setMeState(answer);
        setStatus("signed-in");
      }
    } catch (e) {
      if (!current()) return;
      // Offline or the API is down: nothing is known to be wrong with the
      // stored session, so keep it and offer a retry instead of wiping a
      // long-lived auto-login over a failed request.
      if (isTransient(e)) setStatus("unreachable");
      else hardSignOut();
    } finally {
      clearTimeout(timer);
      abort.abort();
    }
  }, [hardSignOut]);

  const checkAtLaunch = useEffectEvent(() => void startupCheck());
  useEffect(() => {
    if (storedAtLaunch) checkAtLaunch();
    return () => {
      startupRef.current += 1;
    };
  }, [storedAtLaunch]);

  const retryStartup = useCallback(() => {
    if (!sessionRef.current) {
      setStatus("signed-out");
      return;
    }
    setStatus("booting");
    void startupCheck();
  }, [startupCheck]);

  // Daily attendance check-in + completion modal live in <AttendanceGate>,
  // mounted at the app root — it reads this provider's signed-in status.

  const value = useMemo<AuthCtx>(
    () => ({ status, me, retryStartup, applyTokens, bootstrapMe, setMe, revokeSession, hardSignOut }),
    [status, me, retryStartup, applyTokens, bootstrapMe, setMe, revokeSession, hardSignOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** A failure that says nothing about the session itself: no answer, a 5xx or
 *  a rate limit (the same set lib/http treats as an unanswered refresh). */
function isTransient(e: unknown): boolean {
  return e instanceof NetworkError || (e instanceof ApiError && (e.status >= 500 || e.status === 429));
}
