import { useSyncExternalStore } from "react";
import type { RealtimeEvent, RealtimeStatus } from "./realtime";

/**
 * The app's side of the realtime stream: screens subscribe to the events
 * `components/RealtimeSync` receives, and read whether the stream is up (a
 * screen that would otherwise poll does so only while it is down).
 */

/** Event types the API sends (mirrors `src/modules/realtime/domain/events.py`). */
export const USER_EVENT = {
  hello: "hello",
  resync: "resync",
  notificationCreated: "notification.created",
  friendRequestReceived: "friend.request.received",
  friendRequestCancelled: "friend.request.cancelled",
  friendRequestAccepted: "friend.request.accepted",
  friendRequestRejected: "friend.request.rejected",
  friendRemoved: "friend.removed",
} as const;

type Listener = (event: RealtimeEvent) => void;
const listeners = new Set<Listener>();

export function subscribeUserEvents(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function emitUserEvent(event: RealtimeEvent): void {
  for (const fn of [...listeners]) fn(event);
}

let status: RealtimeStatus = "disconnected";
const statusListeners = new Set<() => void>();

export function setRealtimeStatus(next: RealtimeStatus): void {
  if (status === next) return;
  status = next;
  for (const fn of [...statusListeners]) fn();
}

export function isRealtimeConnected(): boolean {
  return status === "connected";
}

function subscribeStatus(fn: () => void): () => void {
  statusListeners.add(fn);
  return () => {
    statusListeners.delete(fn);
  };
}

/** Whether the realtime stream is connected right now. */
export function useRealtimeConnected(): boolean {
  return useSyncExternalStore(subscribeStatus, isRealtimeConnected);
}

/** Test seam. */
export function resetUserEvents(): void {
  listeners.clear();
  status = "disconnected";
  for (const fn of [...statusListeners]) fn();
}
