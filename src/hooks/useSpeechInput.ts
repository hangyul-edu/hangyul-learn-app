import { useCallback, useEffect, useRef, useState } from "react";
import type { Room } from "livekit-client";
import { speechApi } from "../api/endpoints";
import { MAX_RECORDING_MS } from "../lib/recording";
import {
  encodeClientMessage,
  newTakeId,
  parseAgentMessage,
  type SpeechAgentMessage,
  type SpeechClientMessage,
  type SpokenTake,
  type SpokenTranscript,
} from "../lib/speech";
import type { SpeechSessionOpened } from "../lib/types";
import { useVoiceRecorder } from "./useVoiceRecorder";

/**
 * Microphone input for the speaking screens — live when it can be, recorded
 * when it cannot.
 *
 * **Session and takes.** One hook is one speech *session*: a LiveKit room the
 * server opened for this learner, opened on the first `start()` and ended
 * when the hook unmounts. A screen that walks through several sentences
 * (speaking practice, a conversation set) keeps one hook — and so one room —
 * for all of them. Each recording within it is a *take*: `start({subject})`
 * gives it a fresh `take_id` and names what it answers (the sentence or study
 * activity), tells the agent (`{type:"start", take_id, subject}`) and unmutes
 * the microphone; every message the agent sends back carries the `take_id`,
 * and anything not about the current take — a late transcript of a take
 * already dropped, a replay — is ignored. A retry of the same sentence is a
 * new take.
 *
 * **Live (realtime).** The STT agent in the room decides with Silero VAD where
 * each utterance starts and ends, transcribes it, stores the transcript with
 * the API (stamped with the take) and sends it back here with its
 * `transcript_id`. Every utterance of a take — a learner who pauses
 * mid-sentence produces two — is delivered to `onSpoken` together, with the
 * `take_id`, as what the answer endpoints grade; they accept the transcripts
 * only for that take and its subject. The app never submits text as an
 * answer. `stop()` is final: the microphone is muted at once and the agent is
 * told (`{type:"stop", take_id}`), so it closes the utterance in flight right
 * away; the take then ends as soon as that utterance's transcript (if any) is
 * in. `cancel()` drops the take (`{type:"cancel", take_id}`): nothing it heard
 * is delivered, by the agent or by this hook.
 *
 * **Reconnects.** A dropped connection ends the take in progress with what it
 * has; the next take re-joins the same session (its token is still valid)
 * while the agent is still waiting in the room, and opens a new session
 * otherwise.
 *
 * **Recorded (upload).** When the live path is off (`/speech/availability`
 * says so), refused, fails to connect, or breaks mid-screen, the take is
 * recorded with MediaRecorder and delivered as audio for the server to
 * transcribe. Both are graded by the same rules on the server, so a screen
 * does not care which it got.
 */
export type SpeechInputPhase = "idle" | "connecting" | "listening" | "speaking" | "processing";
export type SpeechInputMode = "realtime" | "upload";

/** What one take reports, to whoever started it. */
export type SpeechTakeHandlers = {
  /** The finished take: the live transcripts' ids (with the take id), or the recording to upload. */
  onSpoken: (spoken: SpokenTake) => void | Promise<void>;
  /**
   * A live take ended without the agent hearing any speech (the recorded path
   * reports the same case as the server's `speech.no_speech` instead).
   */
  onNothingHeard?: () => void;
  /** Speech was heard but the agent could not transcribe or store it — a retry, never a verdict. */
  onFailed?: () => void;
  /** The microphone cannot be used: permission refused, no device, or the capture failed. */
  onUnavailable: () => void;
};

export type SpeechTakeRequest = {
  /** What the take answers (a sentence or study activity id); the server grades it only as that. */
  subject?: string;
  /** This take's handlers, in place of the hook's — so a result always reaches the screen that asked. */
  handlers?: Partial<SpeechTakeHandlers>;
};

export type SpeechInput = {
  /** True while a take is in progress (either path). */
  recording: boolean;
  /** Finer state of a live take, for indicators. `idle` between takes. */
  phase: SpeechInputPhase;
  /** Which path the current / last take used; null before the first take. */
  mode: SpeechInputMode | null;
  /** Ask for the microphone and begin a take. */
  start: (take?: SpeechTakeRequest) => Promise<void>;
  /** End the take now: a live one is closed by the agent and waits only for the transcript of what was heard; a recorded one is handed over. */
  stop: () => void;
  /** Drop the take: nothing it heard is delivered (live or recorded), and the agent is told. */
  cancel: () => void;
};

export type SpeechInputOptions = Partial<SpeechTakeHandlers> & {
  /** What the learner speaks for — recorded with the session, informational. */
  purpose: "sentence" | "blank" | "study_session" | "conversation";
  /** What the session is about (ids), for diagnostics. */
  context?: Record<string, unknown>;
  /** The take stops itself after this long (the server's limit by default). */
  maxDurationMs?: number;
};

/** How long `stop()` waits for the transcript of speech the agent already heard. */
export const TRANSCRIPT_WAIT_MS = 15_000;
/**
 * With nothing heard at `stop()`, how long to wait for the agent's `stopped`
 * reply (speech may have just started) before closing the take as silent —
 * the fallback for a reply that never comes.
 */
export const STOP_GRACE_MS = 1_200;
/** A session is reopened this close to its token's expiry. */
const EXPIRY_MARGIN_MS = 30_000;
/**
 * A dropped connection re-joins its session within this long; after it the
 * agent (which waits 20 s for the learner) may have left, so a new session is
 * opened instead.
 */
export const REJOIN_WINDOW_MS = 15_000;

type LiveSession = { room: Room; opened: SpeechSessionOpened; droppedAt: number | null };

type Utterance = { id: string; text: string; latencyMs: number; provider: string; model: string };

/** A live take in progress. */
type LiveTake = {
  takeId: string;
  subject?: string;
  handlers: SpeechTakeHandlers;
  /** Utterances transcribed and stored so far, in the order spoken. */
  utterances: Utterance[];
  /** Utterance ids already counted: a replayed transcript is not a second utterance. */
  seen: Set<string>;
  /** An utterance the agent heard but could not transcribe or store. */
  failed: boolean;
  /** The agent currently hears the learner speaking. */
  speaking: boolean;
  /** Utterances that ended and whose transcript has not arrived yet. */
  pending: number;
  /** `stop()` was called: the take ends once nothing is in flight. */
  stopping: boolean;
  timers: ReturnType<typeof setTimeout>[];
};

function settled(take: LiveTake): boolean {
  return !take.speaking && take.pending === 0;
}

function combine(take: LiveTake): SpokenTake | null {
  if (take.utterances.length === 0) return null;
  const transcript: SpokenTranscript = {
    takeId: take.takeId,
    subject: take.subject,
    transcriptIds: take.utterances.map((u) => u.id),
    text: take.utterances
      .map((u) => u.text)
      .join(" ")
      .trim(),
    status: "ok",
    latencyMs: Math.max(...take.utterances.map((u) => u.latencyMs)),
    provider: take.utterances[0].provider,
    model: take.utterances[0].model,
  };
  return { transcript };
}

function tokenFresh(opened: SpeechSessionOpened): boolean {
  const expiresAt = Date.parse(opened.expires_at);
  return Number.isNaN(expiresAt) || expiresAt - Date.now() > EXPIRY_MARGIN_MS;
}

const noop = () => undefined;

export function useSpeechInput({
  purpose,
  context,
  maxDurationMs = MAX_RECORDING_MS,
  ...defaults
}: SpeechInputOptions): SpeechInput {
  const [phase, setPhase] = useState<SpeechInputPhase>("idle");
  const [mode, setMode] = useState<SpeechInputMode | null>(null);
  const liveRef = useRef<LiveSession | null>(null);
  const takeRef = useRef<LiveTake | null>(null);
  // The take being started (connecting, asking for the microphone): a
  // `cancel()` meanwhile clears it, and the start then goes no further.
  const startingRef = useRef<object | null>(null);
  // The recorded take's handlers, bound when it started.
  const uploadTakeRef = useRef<SpeechTakeHandlers | null>(null);
  const mountedRef = useRef(true);
  // Once the live path has failed in this session it stays off: a learner
  // mid-exercise should not wait on a reconnect attempt per take.
  const liveDisabledRef = useRef(false);
  const options = useRef({ defaults, purpose, context });
  options.current = { defaults, purpose, context };

  const handlersFor = useCallback((request?: SpeechTakeRequest): SpeechTakeHandlers => {
    const d = options.current.defaults;
    return {
      onSpoken: d.onSpoken ?? noop,
      onNothingHeard: d.onNothingHeard,
      onFailed: d.onFailed,
      onUnavailable: d.onUnavailable ?? noop,
      ...request?.handlers,
    };
  }, []);

  const upload = useVoiceRecorder({
    onRecorded: (audio, take) => {
      const handlers = uploadTakeRef.current;
      uploadTakeRef.current = null;
      return handlers?.onSpoken({ audio, take });
    },
    onUnavailable: () => {
      const handlers = uploadTakeRef.current;
      uploadTakeRef.current = null;
      handlers?.onUnavailable();
    },
    maxDurationMs,
  });

  const clearTake = useCallback(() => {
    const take = takeRef.current;
    takeRef.current = null;
    take?.timers.forEach(clearTimeout);
  }, []);

  const muteMicrophone = useCallback(async () => {
    const live = liveRef.current;
    if (!live) return;
    try {
      await live.room.localParticipant.setMicrophoneEnabled(false);
    } catch {
      /* the room may already be gone */
    }
  }, []);

  /** Tell the agent about the take; a lost message is covered by the timers and the take id. */
  const send = useCallback(async (message: SpeechClientMessage) => {
    const live = liveRef.current;
    if (!live) return;
    try {
      await live.room.localParticipant.publishData(encodeClientMessage(message), {
        reliable: true,
        topic: live.opened.data_topic,
      });
    } catch {
      /* the room is gone — the timers still end the take */
    }
  }, []);

  /** End the take with whatever it collected. */
  const finishTake = useCallback(() => {
    const take = takeRef.current;
    if (!take) return;
    clearTake();
    // A take ended by `stop()` muted the microphone there; one cut short by
    // a disconnect or the agent has not.
    if (!take.stopping) void muteMicrophone();
    if (!mountedRef.current) return;
    setPhase("idle");
    const spoken = combine(take);
    if (spoken) void take.handlers.onSpoken(spoken);
    else if (take.failed) take.handlers.onFailed?.();
    else take.handlers.onNothingHeard?.();
  }, [clearTake, muteMicrophone]);

  /** The take is over from the app's side: mute, and wait only for what was heard. */
  const beginStopping = useCallback(
    (take: LiveTake) => {
      take.stopping = true;
      void muteMicrophone();
    },
    [muteMicrophone],
  );

  const onAgentMessage = useCallback(
    (message: SpeechAgentMessage) => {
      const take = takeRef.current;
      // Only the current take's messages count: anything else is about a take
      // already finished or dropped (a late transcript, a replay).
      if (!take || !("take_id" in message) || message.take_id !== take.takeId) return;
      if (message.type === "vad") {
        if (message.state === "speaking") {
          take.speaking = true;
          if (mountedRef.current) setPhase("speaking");
        } else {
          take.speaking = false;
          take.pending += 1;
          if (mountedRef.current) setPhase("processing");
        }
      } else if (message.type === "transcribing") {
        if (mountedRef.current) setPhase("processing");
      } else if (message.type === "transcript") {
        if (take.seen.has(message.utterance_id)) return; // replayed
        take.seen.add(message.utterance_id);
        take.pending = Math.max(0, take.pending - 1);
        if (message.delivered && message.transcript_id && message.status === "ok") {
          take.utterances.push({
            id: message.transcript_id,
            text: message.text,
            latencyMs: message.latency_ms,
            provider: message.provider,
            model: message.model,
          });
        } else if (message.status === "failed" || !message.delivered || !message.transcript_id) {
          // Heard, but not transcribed or not stored: cannot be graded.
          take.failed = true;
        }
        // `no_speech`: the agent heard nothing worth a transcript — not a failure.
        if (take.stopping && settled(take)) finishTake();
        else if (!take.stopping && mountedRef.current) setPhase(take.speaking ? "speaking" : "listening");
      } else if (message.type === "stopped") {
        // Everything up to the stop is accounted for: an utterance it cut
        // short has already been announced (`vad silence`), so if nothing is
        // pending now, nothing is coming. The agent stops a take that ran
        // far too long itself (`reason: "timeout"`).
        if (!take.stopping) beginStopping(take);
        if (settled(take)) finishTake();
      } else if (message.type === "cancelled" || message.type === "error") {
        // The agent dropped this take (another start replaced it) or never
        // saw it start (it took the room over): nothing more is coming.
        take.failed = true;
        take.pending = 0;
        take.speaking = false;
        finishTake();
      }
    },
    [beginStopping, finishTake],
  );

  const endLiveSession = useCallback(() => {
    const live = liveRef.current;
    liveRef.current = null;
    if (!live) return;
    void live.room.disconnect().catch(() => undefined);
    void speechApi.endSession(live.opened.session_id).catch(() => undefined);
  }, []);

  /** Leave the room for good: the take in progress is dropped, the session ended. */
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      startingRef.current = null;
      const take = takeRef.current;
      if (take) void send({ type: "cancel", take_id: take.takeId });
      clearTake();
      endLiveSession();
    };
  }, [clearTake, endLiveSession, send]);

  /** Join the session's room (first time, or again after a drop). */
  const connect = useCallback(
    async (opened: SpeechSessionOpened): Promise<Room> => {
      const { Room, RoomEvent } = await import("livekit-client");
      const room = new Room({ adaptiveStream: false, dynacast: false });
      room.on(RoomEvent.DataReceived, (payload, _participant, _kind, topic) => {
        if (liveRef.current?.room !== room || topic !== opened.data_topic) return;
        const message = parseAgentMessage(payload);
        if (message) onAgentMessage(message);
      });
      room.on(RoomEvent.Disconnected, () => {
        const live = liveRef.current;
        if (live?.room !== room) return; // left on purpose
        // Kept: the next take re-joins this session while the agent waits.
        live.droppedAt = Date.now();
        // A take cut off by the drop ends with what it has.
        if (takeRef.current) finishTake();
      });
      await room.connect(opened.url, opened.token);
      return room;
    },
    [finishTake, onAgentMessage],
  );

  /**
   * The room for this session — reused across takes, re-joined after a drop,
   * reopened near expiry. Concurrent callers (a take dropped while connecting,
   * and the next sentence's) share one attempt: never two sessions.
   */
  const ensuringRef = useRef<Promise<LiveSession | null> | null>(null);
  const ensureLive = useCallback((): Promise<LiveSession | null> => {
    ensuringRef.current ??= openOrReuseRef.current().finally(() => {
      ensuringRef.current = null;
    });
    return ensuringRef.current;
  }, []);
  const openOrReuseRef = useRef(openOrReuse);
  openOrReuseRef.current = openOrReuse;

  async function openOrReuse(): Promise<LiveSession | null> {
    const current = liveRef.current;
    if (current) {
      const fresh = tokenFresh(current.opened);
      if (fresh && current.room.state === "connected") return current;
      const rejoin = fresh && current.droppedAt !== null && Date.now() - current.droppedAt < REJOIN_WINDOW_MS;
      if (rejoin) {
        try {
          const room = await connect(current.opened);
          // Re-joined the same session; the agent is still in it (a room it
          // has left would hear nothing, so that is a new session instead).
          if (room.remoteParticipants.size > 0 && liveRef.current === current) {
            const live = { room, opened: current.opened, droppedAt: null };
            liveRef.current = live;
            return live;
          }
          void room.disconnect().catch(() => undefined);
        } catch {
          /* fall through to a new session */
        }
      }
      endLiveSession();
    }
    const availability = await speechApi.availability();
    if (!availability.realtime_available) return null;
    const opened = await speechApi.openSession({
      purpose: options.current.purpose,
      context: options.current.context,
    });
    let room: Room;
    try {
      room = await connect(opened);
    } catch (e) {
      void speechApi.endSession(opened.session_id).catch(() => undefined);
      throw e;
    }
    if (!mountedRef.current) {
      void room.disconnect().catch(() => undefined);
      void speechApi.endSession(opened.session_id).catch(() => undefined);
      return null;
    }
    const live = { room, opened, droppedAt: null };
    liveRef.current = live;
    return live;
  }

  const start = useCallback(
    async (request?: SpeechTakeRequest) => {
      if (takeRef.current || startingRef.current || upload.recording) return;
      const starting = {};
      startingRef.current = starting;
      const handlers = handlersFor(request);
      const stillStarting = () => mountedRef.current && startingRef.current === starting;
      try {
        let live: LiveSession | null = null;
        if (!liveDisabledRef.current) {
          if (mountedRef.current) setPhase("connecting");
          try {
            live = await ensureLive();
          } catch {
            // Unreachable server, refused session, failed WebRTC connection:
            // this session records and uploads from here on.
            liveDisabledRef.current = true;
            live = null;
          }
        }
        if (!stillStarting()) {
          if (mountedRef.current) setPhase("idle");
          return;
        }
        if (!live) {
          setPhase("idle");
          setMode("upload");
          uploadTakeRef.current = handlers;
          await upload.start();
          return;
        }
        setMode("realtime");
        const take: LiveTake = {
          takeId: newTakeId(),
          subject: request?.subject,
          handlers,
          utterances: [],
          seen: new Set(),
          failed: false,
          speaking: false,
          pending: 0,
          stopping: false,
          timers: [],
        };
        takeRef.current = take;
        // The agent knows the take before any of its audio arrives.
        await send({ type: "start", take_id: take.takeId, ...(take.subject ? { subject: take.subject } : {}) });
        try {
          await live.room.localParticipant.setMicrophoneEnabled(true);
        } catch {
          // Permission refused or no device — the same dead end as the recorder's.
          if (takeRef.current === take) {
            clearTake();
            void send({ type: "cancel", take_id: take.takeId });
          }
          if (mountedRef.current) {
            setPhase("idle");
            handlers.onUnavailable();
          }
          return;
        }
        if (!mountedRef.current || takeRef.current !== take) return;
        setPhase("listening");
        // A take the learner forgets to stop ends at the server's limit.
        take.timers.push(setTimeout(() => stopRef.current(), maxDurationMs));
      } finally {
        if (startingRef.current === starting) startingRef.current = null;
      }
    },
    [clearTake, ensureLive, handlersFor, maxDurationMs, send, upload],
  );

  const stop = useCallback(() => {
    const take = takeRef.current;
    if (!take) {
      upload.stop();
      return;
    }
    if (take.stopping) return;
    // The recording is over: the agent closes the utterance in flight now,
    // and the microphone has nothing more to add.
    void send({ type: "stop", take_id: take.takeId });
    beginStopping(take);
    if (settled(take)) {
      if (take.utterances.length > 0 || take.failed) {
        finishTake();
        return;
      }
      if (mountedRef.current) setPhase("processing");
      // Nothing heard yet: the agent's `stopped` reply settles whether speech
      // had just started; if it never comes, close the take as silent.
      take.timers.push(
        setTimeout(() => {
          if (takeRef.current === take && settled(take)) finishTake();
        }, STOP_GRACE_MS),
      );
    }
    // Speech in flight: its transcript ends the take — within a bound, so a
    // stalled agent never leaves the screen hanging.
    take.timers.push(
      setTimeout(() => {
        if (takeRef.current === take) finishTake();
      }, TRANSCRIPT_WAIT_MS),
    );
  }, [beginStopping, finishTake, send, upload]);
  const stopRef = useRef(stop);
  stopRef.current = stop;

  const cancel = useCallback(() => {
    startingRef.current = null;
    const take = takeRef.current;
    if (!take) {
      uploadTakeRef.current = null;
      upload.cancel();
      if (mountedRef.current) setPhase("idle");
      return;
    }
    clearTake();
    void send({ type: "cancel", take_id: take.takeId });
    if (!take.stopping) void muteMicrophone();
    if (mountedRef.current) setPhase("idle");
  }, [clearTake, muteMicrophone, send, upload]);

  return {
    recording: upload.recording || (phase !== "idle" && takeRef.current !== null) || phase === "connecting",
    phase,
    mode,
    start,
    stop,
    cancel,
  };
}
