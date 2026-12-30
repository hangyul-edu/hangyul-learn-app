/**
 * The member's realtime event stream — `GET /events/stream`, Server-Sent
 * Events read over `fetch` so the bearer token travels in the Authorization
 * header (the browser's EventSource cannot set one, and a token in the URL
 * would land in proxy logs).
 *
 * The transport alone: connect, parse, hand each event over, reconnect. What
 * the events mean to the app lives in `components/RealtimeSync`.
 *
 * - **Reconnection**: the stream ends at the token's expiry (`reconnect`
 *   event), when the server restarts, or when the network drops; each time
 *   the client reconnects, immediately after a healthy session and with an
 *   exponential, jittered backoff after failures. `wake()` (foreground,
 *   back online) cuts a pending wait short.
 * - **Auth**: a 401 refreshes the token once through the http layer and
 *   reconnects; a refresh the server rejects signs the app out there.
 * - **Missed events**: the last `id:` seen goes back as `Last-Event-ID`, so
 *   the server replays what followed, or says `resync` when it cannot.
 * - **Duplicates**: an event whose id is not newer than the last one
 *   delivered is dropped (a replay overlapping what was already seen).
 */

export interface RealtimeEvent {
  /** The server's event id, or null for frames without one (hello, reconnect). */
  id: string | null;
  type: string;
  data: Record<string, unknown>;
  /** When the server produced it (ISO-8601), when it says. */
  at?: string;
}

export type RealtimeStatus = "connected" | "disconnected";

interface SseFrame {
  id?: string;
  event?: string;
  data: string[];
  retry?: number;
  /** A comment-only frame (the server's `: ping`). */
  comment?: boolean;
}

/** Incremental parser for the `text/event-stream` format. */
export class SseParser {
  private buffer = "";
  private frame: SseFrame = { data: [] };
  private sawField = false;

  /** Feed decoded text; returns every frame completed by it. */
  feed(text: string): SseFrame[] {
    this.buffer += text;
    const frames: SseFrame[] = [];
    let nl: number;
    while ((nl = this.buffer.search(/\r\n|\n|\r/)) !== -1) {
      const line = this.buffer.slice(0, nl);
      const sepLen = this.buffer[nl] === "\r" && this.buffer[nl + 1] === "\n" ? 2 : 1;
      this.buffer = this.buffer.slice(nl + sepLen);
      if (line === "") {
        if (this.sawField) frames.push(this.frame);
        this.frame = { data: [] };
        this.sawField = false;
        continue;
      }
      this.sawField = true;
      if (line.startsWith(":")) {
        this.frame.comment = true;
        continue;
      }
      const colon = line.indexOf(":");
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? "" : line.slice(colon + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "data") this.frame.data.push(value);
      else if (field === "event") this.frame.event = value;
      else if (field === "id") this.frame.id = value;
      else if (field === "retry" && /^\d+$/.test(value)) this.frame.retry = Number(value);
    }
    return frames;
  }
}

/** `"1697000000000-3"` → [ms, seq]; malformed ids sort first. */
export function parseEventId(id: string): [number, number] {
  const [ms, seq = "0"] = id.split("-");
  const a = Number(ms);
  const b = Number(seq);
  return [Number.isFinite(a) ? a : 0, Number.isFinite(b) ? b : 0];
}

export function isNewerEventId(id: string, than: string | null): boolean {
  if (than === null) return true;
  const [ams, aseq] = parseEventId(id);
  const [bms, bseq] = parseEventId(than);
  return ams > bms || (ams === bms && aseq > bseq);
}

export interface UserEventStreamOptions {
  url: string;
  getToken: () => string | null;
  /** After a 401: the refreshed token, or null when the session is over. */
  refreshToken: () => Promise<string | null>;
  onEvent: (event: RealtimeEvent) => void;
  onStatus?: (status: RealtimeStatus) => void;
  fetchImpl?: typeof fetch;
  /** Reconnect wait after a healthy session ended (ms). */
  minDelayMs?: number;
  /** Ceiling of the failure backoff (ms). */
  maxDelayMs?: number;
  /** A session shorter than this counts as a failure for backoff purposes. */
  healthyAfterMs?: number;
}

const DEFAULT_MIN_DELAY_MS = 1_000;
const DEFAULT_MAX_DELAY_MS = 30_000;
const DEFAULT_HEALTHY_AFTER_MS = 10_000;

export class UserEventStream {
  private readonly opts: Required<Pick<UserEventStreamOptions, "minDelayMs" | "maxDelayMs" | "healthyAfterMs">> &
    UserEventStreamOptions;
  private stopped = true;
  private attempt = 0;
  private controller: AbortController | null = null;
  private wakeUp: (() => void) | null = null;
  private retryHintMs: number | null = null;
  /** The last event id delivered — sent back as Last-Event-ID. */
  lastEventId: string | null = null;
  status: RealtimeStatus = "disconnected";

  constructor(options: UserEventStreamOptions) {
    this.opts = {
      minDelayMs: DEFAULT_MIN_DELAY_MS,
      maxDelayMs: DEFAULT_MAX_DELAY_MS,
      healthyAfterMs: DEFAULT_HEALTHY_AFTER_MS,
      ...options,
    };
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.attempt = 0;
    void this.run();
  }

  stop(): void {
    this.stopped = true;
    this.controller?.abort();
    this.controller = null;
    this.wakeUp?.();
    this.setStatus("disconnected");
  }

  /** Reconnect now if waiting between attempts (foreground, back online). */
  wake(): void {
    this.attempt = 0;
    this.wakeUp?.();
  }

  private setStatus(status: RealtimeStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.opts.onStatus?.(status);
  }

  private async run(): Promise<void> {
    while (!this.stopped) {
      const outcome = await this.connectOnce();
      if (this.stopped) return;
      let delay: number;
      if (outcome === "retry-now") delay = 0;
      else if (outcome === "healthy") delay = this.retryHintMs ?? this.opts.minDelayMs;
      else delay = this.backoff();
      await this.sleep(delay);
    }
  }

  private backoff(): number {
    const base = Math.min(this.opts.maxDelayMs, this.opts.minDelayMs * 2 ** this.attempt);
    this.attempt = Math.min(this.attempt + 1, 10);
    return base / 2 + Math.random() * (base / 2); // jitter within [base/2, base]
  }

  private sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        resolve();
      }
      this.wakeUp = done;
    }).then(() => {
      this.wakeUp = null;
    });
  }

  private async connectOnce(): Promise<"healthy" | "failed" | "retry-now"> {
    const token = this.opts.getToken();
    if (!token) return "failed";
    const controller = new AbortController();
    this.controller = controller;
    const headers: Record<string, string> = {
      accept: "text/event-stream",
      authorization: `Bearer ${token}`,
    };
    if (this.lastEventId) headers["last-event-id"] = this.lastEventId;
    // api-contract-ignore: the caller names the address (components/RealtimeSync), where it is checked
    const fetchImpl = this.opts.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await fetchImpl(this.opts.url, { headers, signal: controller.signal, cache: "no-store" });
    } catch {
      return "failed";
    }
    if (res.status === 401) {
      const fresh = await this.opts.refreshToken();
      return fresh ? "retry-now" : "failed";
    }
    if (!res.ok || !res.body) return "failed";
    const startedAt = Date.now();
    this.setStatus("connected");
    let reconnectAsked = false;
    try {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SseParser();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (const frame of parser.feed(decoder.decode(value, { stream: true }))) {
          if (frame.retry !== undefined) this.retryHintMs = frame.retry;
          // Comments and retry-only frames carry nothing to deliver.
          if (!frame.event && frame.data.length === 0 && frame.id === undefined) continue;
          if (frame.event === "reconnect") {
            reconnectAsked = true;
            break;
          }
          this.dispatch(frame);
        }
        if (reconnectAsked) break;
      }
    } catch {
      /* aborted or the socket broke: fall through to reconnect */
    } finally {
      this.controller = null;
      this.setStatus("disconnected");
    }
    // A `reconnect` right after opening is a server draining (its worker is
    // being replaced): reconnecting at once would just hit it again, many
    // times a second, until the new worker answers. Only a session that
    // lived long enough to be healthy reconnects immediately (the token
    // expired) and resets the backoff.
    const healthy = Date.now() - startedAt >= this.opts.healthyAfterMs;
    if (healthy) this.attempt = 0;
    if (reconnectAsked) return healthy ? "retry-now" : "failed";
    return healthy ? "healthy" : "failed";
  }

  private dispatch(frame: SseFrame): void {
    const type = frame.event ?? "message";
    if (frame.id !== undefined) {
      if (!isNewerEventId(frame.id, this.lastEventId)) return; // replayed: already seen
      this.lastEventId = frame.id;
    }
    let payload: { data?: unknown; at?: string } = {};
    const raw = frame.data.join("\n");
    if (raw) {
      try {
        payload = JSON.parse(raw) as { data?: unknown; at?: string };
      } catch {
        payload = {};
      }
    }
    const data =
      payload.data && typeof payload.data === "object"
        ? (payload.data as Record<string, unknown>)
        : // hello / reconnect carry their fields at the top level
          ((payload as Record<string, unknown>) ?? {});
    this.opts.onEvent({ id: frame.id ?? null, type, data, at: payload.at });
  }
}
