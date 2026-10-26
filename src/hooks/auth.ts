import { createContext, useContext } from "react";
import type { Me, TokenResponse } from "../lib/types";

/**
 * - `booting` — the launch check of a stored session is running.
 * - `unreachable` — that check got no answer (timeout, offline, server
 *   error). The session is kept; `retryStartup` runs the check again.
 */
export type Status = "booting" | "unreachable" | "signed-out" | "signed-in";

/** How long the launch check waits for an answer before offering a retry. */
export const STARTUP_TIMEOUT_MS = 15_000;

export interface AuthCtx {
  status: Status;
  me: Me | null;
  /** Run the launch check again after it found the server unreachable. */
  retryStartup: () => void;
  /** Store the token pair after a login/social/refresh flow. */
  applyTokens: (
    t: TokenResponse | { access_token: string; refresh_token: string; expires_in: number },
    autoLogin: boolean,
  ) => void;
  /** Load /users/me and mark signed-in. Returns the profile. */
  bootstrapMe: () => Promise<Me>;
  setMe: (m: Me | ((prev: Me | null) => Me)) => void;
  /** Best-effort server-side session revocation only (no local sign-out). Lets a
   *  caller show a success step before clearing local state via hardSignOut. */
  revokeSession: () => Promise<void>;
  hardSignOut: () => void;
}

export const AuthContext = createContext<AuthCtx | null>(null);

/**
 * The server session id (`sid` claim) a token belongs to, or null when the
 * token is not a readable JWT. Rotation keeps the sid, so two refresh tokens
 * with the same sid are successive pairs of one sign-in. Read without
 * verification — it only decides which of our own stored pairs is newer.
 */
export function sessionIdOf(token: string): string | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const sid = (JSON.parse(json) as { sid?: unknown }).sid;
    return typeof sid === "string" ? sid : null;
  } catch {
    return null;
  }
}

/** Two refresh tokens of one sign-in: the same token, or pairs of the same sid. */
export function sameSignIn(a: string, b: string): boolean {
  if (a === b) return true;
  const sid = sessionIdOf(a);
  return sid !== null && sid === sessionIdOf(b);
}

export function useAuth(): AuthCtx {
  const c = useContext(AuthContext);
  if (!c) throw new Error("useAuth must be used within AuthProvider");
  return c;
}

/**
 * Non-throwing view of the auth context, for components that legitimately
 * render outside a provider (unauthenticated routes, isolated render tests).
 * Returns null there instead of blowing up. Use `useAuth` anywhere a session is
 * genuinely required.
 */
export function useAuthOptional(): AuthCtx | null {
  return useContext(AuthContext) ?? null;
}
