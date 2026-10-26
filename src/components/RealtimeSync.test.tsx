import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { RealtimeEvent, RealtimeStatus, UserEventStreamOptions } from "../lib/realtime";
import { isRealtimeConnected, setRealtimeStatus, subscribeUserEvents } from "../lib/userEvents";

let mockStatus = "signed-in";
vi.mock("../hooks/auth", () => ({ useAuth: () => ({ status: mockStatus, me: null }) }));
vi.mock("../lib/http", () => ({ getAccessToken: () => "tok", refreshAccessToken: async () => "tok" }));

const instances: { opts: UserEventStreamOptions; started: boolean; stopped: boolean; woken: number }[] = [];
vi.mock("../lib/realtime", () => ({
  UserEventStream: class {
    opts: UserEventStreamOptions;
    started = false;
    stopped = false;
    woken = 0;
    constructor(opts: UserEventStreamOptions) {
      this.opts = opts;
      instances.push(this);
    }
    start() {
      this.started = true;
    }
    stop() {
      this.stopped = true;
    }
    wake() {
      this.woken += 1;
    }
  },
}));

import { RealtimeSync } from "./RealtimeSync";

const emit = (event: RealtimeEvent) => act(() => instances[instances.length - 1].opts.onEvent(event));
const status = (s: RealtimeStatus) => act(() => instances[instances.length - 1].opts.onStatus?.(s));
const ev = (type: string, data: Record<string, unknown> = {}, id: string | null = "1-0"): RealtimeEvent => ({
  id,
  type,
  data,
});

let qc: QueryClient;
let invalidated: string[];
function renderSync() {
  qc = new QueryClient();
  invalidated = [];
  vi.spyOn(qc, "invalidateQueries").mockImplementation(async (filters) => {
    invalidated.push(JSON.stringify((filters as { queryKey: unknown }).queryKey));
  });
  return render(
    <QueryClientProvider client={qc}>
      <RealtimeSync />
    </QueryClientProvider>,
  );
}
const keys = (...k: (readonly string[])[]) => k.map((x) => JSON.stringify([...x]));
/** What a (re)connection must re-read: everything the stream would have
 *  reported while it was down — the bell, the friend lists, the league. */
const LIVE = keys(
  ["notif-unread"],
  ["friend-requests-received"],
  ["friends"],
  ["friend-requests-sent"],
  ["league-status"],
);

beforeEach(() => {
  instances.length = 0;
  mockStatus = "signed-in";
  setRealtimeStatus("disconnected");
});
afterEach(() => setRealtimeStatus("disconnected"));

describe("RealtimeSync", () => {
  it("opens the stream at the API's events route while signed in, and closes it on sign-out", () => {
    const view = renderSync();
    expect(instances).toHaveLength(1);
    expect(instances[0].opts.url).toBe("/api/events/stream");
    expect(instances[0].started).toBe(true);
    mockStatus = "signed-out";
    view.rerender(
      <QueryClientProvider client={qc}>
        <RealtimeSync />
      </QueryClientProvider>,
    );
    expect(instances[0].stopped).toBe(true);
    expect(instances).toHaveLength(1);
  });

  it("does not connect for a signed-out session", () => {
    mockStatus = "signed-out";
    renderSync();
    expect(instances).toHaveLength(0);
  });

  it("publishes the connection state", () => {
    renderSync();
    expect(isRealtimeConnected()).toBe(false);
    status("connected");
    expect(isRealtimeConnected()).toBe(true);
    status("disconnected");
    expect(isRealtimeConnected()).toBe(false);
  });

  it("turns each event into the cache invalidations its screens need, and re-emits it", () => {
    renderSync();
    const seen: string[] = [];
    const unsub = subscribeUserEvents((e) => seen.push(e.type));

    emit(ev("friend.request.received", { request_id: "r1" }));
    expect(invalidated).toEqual(keys(["friend-requests-received"]));
    invalidated = [];
    emit(ev("friend.request.cancelled", { request_id: "r1" }, "1-1"));
    expect(invalidated).toEqual(keys(["friend-requests-received"]));
    invalidated = [];
    emit(ev("friend.request.accepted", { user_id: "u" }, "1-2"));
    expect(invalidated).toEqual(keys(["friends"], ["friend-requests-sent"], ["league-rankings"]));
    invalidated = [];
    emit(ev("friend.request.rejected", {}, "1-3"));
    expect(invalidated).toEqual(keys(["friend-requests-sent"]));
    invalidated = [];
    emit(ev("friend.removed", {}, "1-4"));
    expect(invalidated).toEqual(keys(["friends"], ["league-rankings"]));
    invalidated = [];
    emit(ev("notification.created", { category: "friend" }, "1-5"));
    expect(invalidated).toEqual(keys(["notif-unread"]));
    invalidated = [];
    // A league notification (new league, result settled) re-reads the one
    // status query the League screen is built on.
    emit(ev("notification.created", { category: "league" }, "1-6"));
    expect(invalidated).toEqual(keys(["notif-unread"], ["league-status"]));
    invalidated = [];
    emit(ev("resync", {}, null));
    expect(invalidated).toEqual(LIVE);

    expect(seen).toEqual([
      "friend.request.received",
      "friend.request.cancelled",
      "friend.request.accepted",
      "friend.request.rejected",
      "friend.removed",
      "notification.created",
      "notification.created",
      "resync",
    ]);
    unsub();
  });

  it("re-reads the live queries on a fresh connection that follows an earlier one", () => {
    renderSync();
    emit(ev("hello", { resumed: false }, null));
    expect(invalidated).toEqual([]); // the first connection: everything loads fresh anyway
    emit(ev("hello", { resumed: true }, null));
    expect(invalidated).toEqual([]); // resumed: the server replayed what was missed
    emit(ev("hello", { resumed: false }, null));
    expect(invalidated).toEqual(LIVE); // a new connection with no id to resume from
  });

  it("wakes the stream when the tab comes back", () => {
    renderSync();
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
    });
    expect(instances[0].woken).toBe(2);
  });
});
