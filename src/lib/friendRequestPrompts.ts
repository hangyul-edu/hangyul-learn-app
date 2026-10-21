import { useSyncExternalStore } from "react";
import type { FriendRequest } from "./types";

/**
 * The friend-request prompt (Figma LEG-021): the incoming-request sheet raised
 * over whatever screen the learner is on. This module holds the parts that are
 * independent of React rendering — which screens may be interrupted, the order
 * requests are raised in, the per-account memory of which requests were already
 * raised, and the bus a notification tap uses to ask for a request explicitly.
 * `components/social/FriendRequestGate` drives the sheet with them.
 */

/**
 * Screens the sheet must not interrupt: a lecture (and its practice / speaking
 * pages), a learning session or review, and the invite landing. A request
 * that arrives there waits until the learner is back on a main screen — the
 * lecture home, 맞춤 학습, home, the league, … Pausing a lecture or an overlay
 * inside the session changes nothing here: the address is the same.
 */
const DEFERRED_PREFIXES = ["/lectures/", "/session/", "/review/", "/friend/invite/"] as const;

/** Whether the sheet may be raised on the screen at `pathname`. */
export function promptEligiblePath(pathname: string): boolean {
  return !DEFERRED_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * The order requests are raised in: the one that has waited longest first, so
 * two learners' requests are answered in the order they were sent. `created_at`
 * is ISO-8601 (lexically sortable); a request without one goes last. Ties fall
 * back to the id so the order is the same on every poll.
 */
export function promptOrder(requests: readonly FriendRequest[]): FriendRequest[] {
  return [...requests].sort((a, b) => {
    const ta = a.created_at ?? "￿";
    const tb = b.created_at ?? "￿";
    if (ta !== tb) return ta < tb ? -1 : 1;
    return a.request_id < b.request_id ? -1 : a.request_id > b.request_id ? 1 : 0;
  });
}

/* ------------------------- shown-once memory ------------------------- */

const STORAGE_PREFIX = "hangyul.friendRequestPrompts.v1.";
/** Ids remembered per account; the oldest are dropped past this. */
export const MAX_REMEMBERED_REQUESTS = 300;

const storageKey = (userId: string) => `${STORAGE_PREFIX}${userId}`;

function readStored(userId: string): string[] {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function writeStored(userId: string, ids: string[]): void {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(ids));
  } catch {
    /* storage unavailable (private mode) — the in-memory copy still holds for this run */
  }
}

// One snapshot per account, shared by every subscriber (useSyncExternalStore
// needs a stable reference while nothing changed).
const snapshots = new Map<string, ReadonlySet<string>>();
const listeners = new Set<() => void>();
const EMPTY: ReadonlySet<string> = new Set();

/** The requests already raised for `userId`, persisted across restarts. */
export function shownFriendRequests(userId: string | null): ReadonlySet<string> {
  if (!userId) return EMPTY;
  let snap = snapshots.get(userId);
  if (!snap) {
    snap = new Set(readStored(userId));
    snapshots.set(userId, snap);
  }
  return snap;
}

/**
 * Remember that `requestId`'s sheet appeared for `userId` — called once the
 * sheet is on screen, never before. From then on the request is left to the
 * Received tab; only an explicit tap raises it again.
 */
export function rememberShownFriendRequest(userId: string, requestId: string): void {
  const current = shownFriendRequests(userId);
  if (current.has(requestId)) return;
  const ids = [...current, requestId].slice(-MAX_REMEMBERED_REQUESTS);
  snapshots.set(userId, new Set(ids));
  writeStored(userId, ids);
  listeners.forEach((fn) => fn());
}

/** Test seam: forget every remembered request (memory and storage). */
export function resetShownFriendRequests(): void {
  for (const userId of snapshots.keys()) {
    try {
      localStorage.removeItem(storageKey(userId));
    } catch {
      /* ignore */
    }
  }
  snapshots.clear();
  listeners.forEach((fn) => fn());
}

function subscribeShown(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** React view of `shownFriendRequests`, updated when a sheet is remembered. */
export function useShownFriendRequests(userId: string | null): ReadonlySet<string> {
  return useSyncExternalStore(subscribeShown, () => shownFriendRequests(userId));
}

/* ----------------------------- explicit opens ----------------------------- */

type PromptListener = (requestId: string) => void;
let promptListener: PromptListener | null = null;
let queuedBeforeMount: string[] = [];

/**
 * Ask for `requestId`'s sheet explicitly — a notification tap, or the
 * `?request=` deep link. Unlike an arriving request this may raise a request
 * that was already shown once; the gate still defers it on a lecture or behind
 * another popup, and never opens it twice. Before the gate mounts the ask is
 * kept and delivered when it does.
 */
export function openFriendRequestPrompt(requestId: string): void {
  if (promptListener) promptListener(requestId);
  else queuedBeforeMount.push(requestId);
}

/** The gate's end of the bus; the previous listener (if any) is replaced. */
export function subscribeFriendRequestPrompts(fn: PromptListener): () => void {
  promptListener = fn;
  const queued = queuedBeforeMount;
  queuedBeforeMount = [];
  queued.forEach((id) => fn(id));
  return () => {
    if (promptListener === fn) promptListener = null;
  };
}

/* ----------------------------- deep links ----------------------------- */

/** The request a notification's deep link names (`/social?…&request=<id>`). */
export function friendRequestIdFromLink(link: string | null | undefined): string | null {
  if (!link || !isSocialLink(link)) return null;
  const query = link.split("?")[1];
  if (!query) return null;
  return new URLSearchParams(query.split("#")[0]).get("request");
}

/** A deep link into the friend screens (`/social`, with or without a query). */
export function isSocialLink(link: string | null | undefined): boolean {
  return !!link && /^\/social(\?|#|$)/.test(link);
}
