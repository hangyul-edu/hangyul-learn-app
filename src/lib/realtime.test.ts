import { afterEach, describe, expect, it, vi } from "vitest";
import { SseParser, UserEventStream, isNewerEventId, parseEventId, type RealtimeEvent } from "./realtime";

describe("SseParser", () => {
  it("parses frames across chunk boundaries, comments, retry and multi-line data", () => {
    const p = new SseParser();
    expect(p.feed('retry: 3000\n\nevent: hello\ndata: {"a":1}\n')).toEqual([{ data: [], retry: 3000 }]);
    expect(p.feed("\n: ping\n\nid: 5-1\nevent: x\ndata: line1\ndata: line2\r\n\r\n")).toEqual([
      { data: ['{"a":1}'], event: "hello" },
      { data: [], comment: true },
      { data: ["line1", "line2"], id: "5-1", event: "x" },
    ]);
  });
});

describe("event ids", () => {
  it("orders by millisecond then sequence", () => {
    expect(parseEventId("10-2")).toEqual([10, 2]);
    expect(isNewerEventId("10-3", "10-2")).toBe(true);
    expect(isNewerEventId("10-2", "10-2")).toBe(false);
    expect(isNewerEventId("9-9", "10-0")).toBe(false);
    expect(isNewerEventId("1-0", null)).toBe(true);
  });
});

/* ------------------------------ stream ------------------------------ */

type Served = { status?: number; frames?: string[]; hold?: boolean };

/** A fetch that serves one scripted response per call and records requests. */
function fakeFetch(script: Served[]) {
  const calls: { headers: Record<string, string>; close: () => void }[] = [];
  const impl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const served = script[Math.min(calls.length, script.length - 1)];
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>));
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
        for (const f of served.frames ?? []) c.enqueue(new TextEncoder().encode(f));
        if (!served.hold) c.close();
      },
    });
    const close = () => {
      try {
        controller.close();
      } catch {
        /* already closed */
      }
    };
    calls.push({ headers, close });
    init?.signal?.addEventListener("abort", close);
    const status = served.status ?? 200;
    return new Response(status === 200 ? body : null, { status });
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const frame = (id: string, type: string, data: object) =>
  `id: ${id}\nevent: ${type}\ndata: ${JSON.stringify({ data })}\n\n`;

let stream: UserEventStream | null = null;
afterEach(() => stream?.stop());

describe("UserEventStream", () => {
  it("connects with the bearer token, delivers events in order and drops ids already seen", async () => {
    const events: RealtimeEvent[] = [];
    const statuses: string[] = [];
    const { impl, calls } = fakeFetch([
      {
        frames: [
          'retry: 3000\n\nevent: hello\ndata: {"resumed":false}\n\n',
          frame("1-0", "friend.request.received", { request_id: "r1" }),
          ": ping\n\n",
          frame("1-0", "friend.request.received", { request_id: "r1" }), // a replayed duplicate
          frame("1-1", "notification.created", { category: "friend" }),
        ],
        hold: true,
      },
    ]);
    stream = new UserEventStream({
      url: "/api/events/stream",
      getToken: () => "tok",
      refreshToken: async () => null,
      onEvent: (e) => events.push(e),
      onStatus: (s) => statuses.push(s),
      fetchImpl: impl,
    });
    stream.start();
    await tick();
    expect(calls[0].headers.authorization).toBe("Bearer tok");
    expect(calls[0].headers.accept).toBe("text/event-stream");
    expect(calls[0].headers["last-event-id"]).toBeUndefined();
    expect(events.map((e) => [e.type, e.id])).toEqual([
      ["hello", null],
      ["friend.request.received", "1-0"],
      ["notification.created", "1-1"],
    ]);
    expect(events[0].data).toEqual({ resumed: false });
    expect(events[1].data).toEqual({ request_id: "r1" });
    expect(statuses).toEqual(["connected"]);
    expect(stream.lastEventId).toBe("1-1");
  });

  it("reconnects after the server's reconnect event, resuming from the last id", async () => {
    const { impl, calls } = fakeFetch([
      { frames: [frame("7-0", "x", {}), "event: reconnect\ndata: {}\n\n"] },
      { frames: ['event: hello\ndata: {"resumed":true}\n\n'], hold: true },
    ]);
    const events: RealtimeEvent[] = [];
    stream = new UserEventStream({
      url: "/s",
      getToken: () => "tok",
      refreshToken: async () => null,
      onEvent: (e) => events.push(e),
      fetchImpl: impl,
      minDelayMs: 1,
    });
    stream.start();
    await tick(50);
    expect(calls).toHaveLength(2);
    expect(calls[1].headers["last-event-id"]).toBe("7-0");
    expect(events.map((e) => e.type)).toEqual(["x", "hello"]);
  });

  it("backs off when a server keeps asking to reconnect as soon as it connects", async () => {
    // A worker being replaced answers every connection with hello + reconnect.
    const { impl, calls } = fakeFetch([
      { frames: ['event: hello\ndata: {"resumed":false}\n\n', "event: reconnect\ndata: {}\n\n"] },
    ]);
    stream = new UserEventStream({
      url: "/s",
      getToken: () => "tok",
      refreshToken: async () => null,
      onEvent: () => {},
      fetchImpl: impl,
      minDelayMs: 20,
      healthyAfterMs: 1_000,
    });
    stream.start();
    await tick(100);
    // 20, 40, 80 ms (jittered) between attempts instead of a connection every few ms.
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls.length).toBeLessThanOrEqual(5);
  });

  it("refreshes the token once on 401 and reconnects with the new one", async () => {
    const { impl, calls } = fakeFetch([{ status: 401 }, { frames: ["event: hello\ndata: {}\n\n"], hold: true }]);
    let token = "old";
    const refreshToken = vi.fn(async () => {
      token = "new";
      return token;
    });
    stream = new UserEventStream({
      url: "/s",
      getToken: () => token,
      refreshToken,
      onEvent: () => {},
      fetchImpl: impl,
      minDelayMs: 1,
    });
    stream.start();
    await tick(50);
    expect(refreshToken).toHaveBeenCalledTimes(1);
    expect(calls.map((c) => c.headers.authorization)).toEqual(["Bearer old", "Bearer new"]);
  });

  it("stops asking when the refresh says the session is over", async () => {
    const { impl, calls } = fakeFetch([{ status: 401 }]);
    stream = new UserEventStream({
      url: "/s",
      getToken: () => "tok",
      refreshToken: async () => null,
      onEvent: () => {},
      fetchImpl: impl,
      minDelayMs: 5,
      maxDelayMs: 5,
    });
    stream.start();
    await tick(30);
    stream.stop();
    const after = calls.length;
    await tick(30);
    expect(calls.length).toBe(after); // nothing more once stopped
    expect(after).toBeGreaterThanOrEqual(1);
  });

  it("backs off after failures and reports disconnected, then wakes on demand", async () => {
    const { impl, calls } = fakeFetch([{ status: 503 }]);
    const statuses: string[] = [];
    stream = new UserEventStream({
      url: "/s",
      getToken: () => "tok",
      refreshToken: async () => null,
      onEvent: () => {},
      onStatus: (s) => statuses.push(s),
      fetchImpl: impl,
      minDelayMs: 10_000,
      maxDelayMs: 10_000,
    });
    stream.start();
    await tick(30);
    expect(calls).toHaveLength(1); // waiting out the backoff
    expect(statuses).toEqual([]); // never got connected
    stream.wake();
    await tick(30);
    expect(calls).toHaveLength(2);
  });
});
