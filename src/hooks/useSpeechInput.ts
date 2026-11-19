import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Room } from "livekit-client";
import { speechApi } from "../api/endpoints";
import { MAX_RECORDING_MS, STOP_TAIL_MS } from "../lib/recording";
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
import { ensureNativePermission, hasNativePermission } from "../native/permissions";
import { isNativeApp } from "../native/shell";
import { useVoiceRecorder } from "./useVoiceRecorder";

/**
 * Microphone input for the speaking screens — live when it can be, recorded
 * when it cannot.
 *
 * **Session and takes.** One hook is one speech *session*: a LiveKit room the
 * server opened for this learner, opened on the first `start()` (or on mount
 * with `warm`, see "Warming up") and ended when the hook unmounts or sits
 * idle. A screen that walks through several sentences
 * (speaking practice, a conversation set) keeps one hook — and so one room —
 * for all of them. Each recording within it is a *take*: `start({subject})`
 * gives it a fresh `take_id` and names what it answers (the sentence or study
 * activity), tells the agent (`{type:"start", take_id, subject}`) and unmutes
 * the microphone once the agent has acknowledged it (`{type:"started"}`);
 * every message the agent sends back carries the `take_id`,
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
 * answer. `stop()` is final, and the screen sees it at once: `recording` is
 * false and `processing` true in the same render as the tap, so a stop button
 * turns into a busy one before anything else happens (a second tap has
 * nothing to stop, and a take is delivered once). The agent is told at once
 * (`{type:"stop", take_id, tail_ms}`) while the microphone keeps capturing
 * for `STOP_TAIL_MS` — the tail, so the last syllable is not clipped — and
 * is then muted. The agent closes the utterance in flight once the tail (and
 * a moment for audio still on the wire) is in, without waiting for a pause;
 * a learner already silent at the tap is transcribed from the tap itself,
 * not after the tail. The take then ends as soon as that utterance's
 * transcript (if any) is in, and `processing` goes with it. `cancel()`
 * drops the take (`{type:"cancel", take_id}`): nothing it heard is
 * delivered, by the agent or by this hook.
 *
 * **Starting a take.** The agent joins a new session's room a moment after
 * the app does, and LiveKit delivers data only to who is in the room then — a
 * `start` sent into the empty room is lost, and the agent would refuse that
 * take's `stop` as an unknown take. So a take's `start` is resent every
 * `START_RESEND_MS` until the agent's `started` (a replayed start is a no-op
 * there), and the microphone is unmuted only after it: no speech falls in a
 * window the agent cannot attribute. The first take of a session also waits
 * (within `MIC_SUBSCRIBE_MS`) for the agent to subscribe to the newly
 * published microphone, whose audio would otherwise be lost. Only then is the
 * take `recording` (phase `listening`); until then it is `connecting`. An
 * agent that never acknowledges within `START_ACK_MS` is a failed live path:
 * the take is recorded and uploaded instead, and so is the rest of the
 * session.
 *
 * **Warming up.** A screen that will ask for speech passes `warm`: the
 * session is opened and its room joined as soon as it mounts, so the agent
 * is dispatched and in the room by the first tap, which then waits only for
 * the take's `start` round trip. When the microphone permission is already
 * granted (an earlier take, an earlier visit), the microphone is also
 * published — muted, its capture stopped at once — so the agent has
 * subscribed to it before the first take too; without that permission
 * nothing touches the microphone before a tap, so no prompt appears on its
 * own. A session with no take for `IDLE_CLOSE_MS` is let go (the next take
 * opens a new one), and unmounting ends it.
 *
 * **Reconnects.** A dropped connection ends the take in progress with what it
 * has; the next take re-joins the same session (its token is still valid)
 * while the agent is still waiting in the room, and opens a new session
 * otherwise.
 *
 * **Recorded (upload).** When the live path is off (`/speech/availability`
 * says so), refused, fails to connect, or breaks mid-screen, the take is
 * recorded with MediaRecorder and delivered as audio for the server to
 * transcribe; its `stop()` leaves `recording` at once too, keeps the same
 * tail, and the recorder's final data is in the audio delivered. Both are
 * graded by the same rules on the server, so a screen does not care which it
 * got.
 */
type SpeechInputPhase = "idle" | "connecting" | "listening" | "speaking" | "processing";
type SpeechInputMode = "realtime" | "upload";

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

type SpeechTakeRequest = {
  /** What the take answers (a sentence or study activity id); the server grades it only as that. */
  subject?: string;
  /** This take's handlers, in place of the hook's — so a result always reaches the screen that asked. */
  handlers?: Partial<SpeechTakeHandlers>;
};

export type SpeechInput = {
  /** True while a take is being recorded (either path); false from the moment `stop()` is called. */
  recording: boolean;
  /**
   * True from `stop()` until the take is handed over (or ends with nothing
   * heard): the tail, the transcript, the recording's flush. A screen shows
   * its grading state from here, and accepts no new take.
   */
  processing: boolean;
  /** Finer state of a live take, for indicators. `idle` between takes. */
  phase: SpeechInputPhase;
  /** Which path the current / last take used; null before the first take. */
  mode: SpeechInputMode | null;
  /** Ask for the microphone and begin a take. */
  start: (take?: SpeechTakeRequest) => Promise<void>;
  /** End the take: `recording` is false at once; after the tail a live one is closed by the agent and waits only for the transcript of what was heard, a recorded one is handed over. */
  stop: () => void;
  /** Drop the take: nothing it heard is delivered (live or recorded), and the agent is told. */
  cancel: () => void;
};

/**
 * What a speaking screen shows for its microphone, from one take's life:
 * `connecting` until the microphone is live (nothing said yet is lost),
 * `recording`, then `checking` from the stop tap until the verdict — the
 * take's tail and transcript (`processing`), then the screen's own grading
 * (`grading`) — as one state, so the mic does not flicker between the two.
 */
export type VoiceStatus = "idle" | "connecting" | "recording" | "checking";

export function voiceStatus(
  input: Pick<SpeechInput, "recording" | "processing" | "phase">,
  grading: boolean,
): VoiceStatus {
  if (input.recording) return "recording";
  if (grading || input.processing) return "checking";
  if (input.phase === "connecting") return "connecting";
  return "idle";
}

type SpeechInputOptions = Partial<SpeechTakeHandlers> & {
  /** What the learner speaks for — recorded with the session, informational. */
  purpose: "sentence" | "blank" | "study_session" | "conversation";
  /** What the session is about (ids), for diagnostics. */
  context?: Record<string, unknown>;
  /** The take stops itself after this long (the server's limit by default). */
  maxDurationMs?: number;
  /**
   * Open the session now, before the first take (see "Warming up"). A screen
   * passes it while speech is the way it is answered — not in keyboard mode.
   */
  warm?: boolean;
};

/** How long `stop()` waits for the transcript of speech the agent already heard. */
export const TRANSCRIPT_WAIT_MS = 15_000;
/**
 * With nothing heard at `stop()`, how long to wait for the agent's `stopped`
 * reply (speech may have just started) before closing the take as silent —
 * the fallback for a reply that never comes.
 */
export const STOP_GRACE_MS = 1_200;
/** A take's `start` is resent this often until the agent acknowledges it. */
export const START_RESEND_MS = 500;
/** With no `started` from the agent within this long, the take is recorded and uploaded instead. */
export const START_ACK_MS = 6_000;
/** How long the first take waits for the agent to subscribe to the newly published microphone. */
export const MIC_SUBSCRIBE_MS = 3_000;
/** A session with no take for this long (warmed and unused, or after its last take) is let go. */
export const IDLE_CLOSE_MS = 180_000;
/** A session is reopened this close to its token's expiry. */
const EXPIRY_MARGIN_MS = 30_000;
/**
 * A dropped connection re-joins its session within this long; after it the
 * agent (which waits 20 s for the learner) may have left, so a new session is
 * opened instead.
 */
const REJOIN_WINDOW_MS = 15_000;

type LiveSession = {
  room: Room;
  opened: SpeechSessionOpened;
  droppedAt: number | null;
  /** The agent has subscribed to the microphone published in this room. */
  micSubscribed: boolean;
  /** Waiting for that subscription. */
  onMicSubscribed?: () => void;
  /** The microphone was published (muted) while warming up. */
  micWarm: boolean;
};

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
  /** The learner is done (`stop()`, or the time limit): no longer recording on screen; the tail is being captured. */
  ending: boolean;
  /** The microphone is muted and the agent told: the take ends once nothing is in flight. */
  stopping: boolean;
  /** The agent's `started` arrived: it attributes the take's audio. */
  acked: boolean;
  /** Ends the wait for that acknowledgement (true: it came). */
  settleStart?: (acked: boolean) => void;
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

/**
 * Whether the microphone may be used without asking — so warming up can
 * publish it. Unknown (no Permissions API, or no "microphone" name in it, as
 * in older Safari and Firefox) counts as no: only a tap may prompt.
 */
async function microphoneGranted(): Promise<boolean> {
  // The native apps know for certain; a WebView's Permissions API does not.
  if (isNativeApp()) return hasNativePermission("microphone");
  try {
    const status = await navigator.permissions?.query({ name: "microphone" as PermissionName });
    return status?.state === "granted";
  } catch {
    return false;
  }
}

export function useSpeechInput({
  purpose,
  context,
  maxDurationMs = MAX_RECORDING_MS,
  warm = false,
  ...defaults
}: SpeechInputOptions): SpeechInput {
  const [phase, setPhase] = useState<SpeechInputPhase>("idle");
  const [mode, setMode] = useState<SpeechInputMode | null>(null);
  // The live take is over from the learner's side and its result is on the way.
  const [finishing, setFinishing] = useState(false);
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
  useLayoutEffect(() => {
    options.current = { defaults, purpose, context };
  });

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

  // Lets an unused session go after IDLE_CLOSE_MS (see "Warming up").
  const idleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armIdleRef = useRef<() => void>(noop);

  const clearTake = useCallback(() => {
    const take = takeRef.current;
    takeRef.current = null;
    take?.timers.forEach(clearTimeout);
    take?.settleStart?.(false);
    if (take) armIdleRef.current();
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
    setFinishing(false);
    const spoken = combine(take);
    if (spoken) void take.handlers.onSpoken(spoken);
    else if (take.failed) take.handlers.onFailed?.();
    else take.handlers.onNothingHeard?.();
  }, [clearTake, muteMicrophone]);

  /** The learner is done with the take: off "recording" on screen, into processing. */
  const markEnding = useCallback((take: LiveTake) => {
    take.ending = true;
    if (mountedRef.current) {
      setFinishing(true);
      setPhase("processing");
    }
  }, []);

  /** The take is over from the app's side: mute, and wait only for what was heard. */
  const beginStopping = useCallback(
    (take: LiveTake) => {
      markEnding(take);
      take.stopping = true;
      void muteMicrophone();
    },
    [markEnding, muteMicrophone],
  );

  /** After the tail: the microphone has nothing more to add, and only what was heard is waited for. */
  const closeLive = useCallback(
    (take: LiveTake) => {
      beginStopping(take);
      if (settled(take)) {
        if (take.utterances.length > 0 || take.failed) {
          finishTake();
          return;
        }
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
    },
    [beginStopping, finishTake],
  );

  const onAgentMessage = useCallback(
    (message: SpeechAgentMessage) => {
      const take = takeRef.current;
      // Only the current take's messages count: anything else is about a take
      // already finished or dropped (a late transcript, a replay).
      if (!take || !("take_id" in message) || message.take_id !== take.takeId) return;
      // A take the learner has ended stays "processing" on screen whatever
      // the agent still hears in its tail.
      const showing = mountedRef.current && !take.ending;
      if (message.type === "started") {
        take.acked = true;
        take.settleStart?.(true);
      } else if (message.type === "vad") {
        if (message.state === "speaking") {
          take.speaking = true;
          if (showing) setPhase("speaking");
        } else {
          take.speaking = false;
          take.pending += 1;
          if (showing) setPhase("processing");
        }
      } else if (message.type === "transcribing") {
        if (showing) setPhase("processing");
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
        else if (showing) setPhase(take.speaking ? "speaking" : "listening");
      } else if (message.type === "stopped") {
        // Everything up to the stop is accounted for: an utterance it cut
        // short has already been announced (`vad silence`), so if nothing is
        // pending now, nothing is coming. The agent stops a take that ran
        // far too long itself (`reason: "timeout"`).
        // Speech still in flight is waited for within the same bound as a
        // stop's, also when this reply (or the agent's own timeout) comes
        // before the app's tail has run out.
        if (settled(take)) finishTake();
        else if (!take.stopping) closeLive(take);
      } else if (message.type === "cancelled" || message.type === "error") {
        // The agent dropped this take (another start replaced it) or never
        // saw it start (it took the room over): nothing more is coming.
        take.failed = true;
        take.pending = 0;
        take.speaking = false;
        finishTake();
      }
    },
    [closeLive, finishTake],
  );

  const endLiveSession = useCallback(() => {
    const live = liveRef.current;
    liveRef.current = null;
    if (!live) return;
    void live.room.disconnect().catch(() => undefined);
    void speechApi.endSession(live.opened.session_id).catch(() => undefined);
  }, []);

  useLayoutEffect(() => {
    armIdleRef.current = () => {
      if (idleRef.current) clearTimeout(idleRef.current);
      idleRef.current = setTimeout(() => {
        idleRef.current = null;
        if (!takeRef.current && !startingRef.current) endLiveSession();
      }, IDLE_CLOSE_MS);
    };
  }, [endLiveSession]);

  /** Leave the room for good: the take in progress is dropped, the session ended. */
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      startingRef.current = null;
      if (idleRef.current) clearTimeout(idleRef.current);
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
      room.on(RoomEvent.LocalTrackSubscribed, () => {
        const live = liveRef.current;
        if (live?.room !== room) return;
        live.micSubscribed = true;
        live.onMicSubscribed?.();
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
  // Set to the latest `openOrReuse` below.
  const openOrReuseRef = useRef<() => Promise<LiveSession | null>>(async () => null);
  const ensureLive = useCallback((): Promise<LiveSession | null> => {
    ensuringRef.current ??= openOrReuseRef.current().finally(() => {
      ensuringRef.current = null;
    });
    return ensuringRef.current;
  }, []);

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
            const live = { room, opened: current.opened, droppedAt: null, micSubscribed: false, micWarm: false };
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
    const live = { room, opened, droppedAt: null, micSubscribed: false, micWarm: false };
    liveRef.current = live;
    return live;
  }
  useLayoutEffect(() => {
    openOrReuseRef.current = openOrReuse;
  });

  /**
   * Warm up (see "Warming up"): the room joined, and — only when it may be
   * used without asking — the microphone published muted, its capture
   * stopped (the take's unmute captures afresh). Anything that fails here is
   * left for the first take to meet and handle as it always does.
   */
  const warmingRef = useRef<Promise<void> | null>(null);
  const prewarm = useCallback(() => {
    if (liveDisabledRef.current || warmingRef.current || !mountedRef.current) return;
    const warming = (async () => {
      try {
        const live = await ensureLive();
        if (!live || live.micWarm || !mountedRef.current || !(await microphoneGranted())) return;
        if (liveRef.current !== live || takeRef.current) return;
        const participant = live.room.localParticipant;
        await participant.setMicrophoneEnabled(true);
        const publication = await participant.setMicrophoneEnabled(false);
        publication?.track?.mediaStreamTrack.stop();
        live.micWarm = true;
      } catch {
        /* the first take meets it */
      }
    })();
    warmingRef.current = warming;
    void warming.finally(() => {
      if (warmingRef.current === warming) warmingRef.current = null;
      if (mountedRef.current && !takeRef.current) armIdleRef.current();
    });
  }, [ensureLive]);

  useEffect(() => {
    if (warm) prewarm();
  }, [warm, prewarm]);

  const start = useCallback(
    async (request?: SpeechTakeRequest) => {
      // A take still being recorded, started, or finishing (a recorded one
      // until it is handed over): one take at a time, each delivered once.
      if (takeRef.current || startingRef.current || uploadTakeRef.current) return;
      const starting = {};
      startingRef.current = starting;
      const handlers = handlersFor(request);
      const stillStarting = () => mountedRef.current && startingRef.current === starting;
      if (idleRef.current) clearTimeout(idleRef.current);
      idleRef.current = null;
      try {
        // Native apps: say why the microphone is needed before the system
        // asks, or point to Settings once it was refused — before any
        // connection is made for a take that cannot happen. Skipped on the
        // web, where getUserMedia brings the browser's own prompt (and
        // nothing is awaited, so the take starts in the same turn as before).
        if (isNativeApp() && !(await ensureNativePermission("microphone"))) {
          if (mountedRef.current) {
            setPhase("idle");
            handlers.onUnavailable();
          }
          return;
        }
        let live: LiveSession | null = null;
        if (!liveDisabledRef.current) {
          if (mountedRef.current) setPhase("connecting");
          try {
            // A warm-up still under way is this take's head start, never a
            // second session or a microphone muted under the take.
            await warmingRef.current;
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
        const recordInstead = async () => {
          setPhase("idle");
          setMode("upload");
          uploadTakeRef.current = handlers;
          await upload.start();
        };
        if (!live) {
          await recordInstead();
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
          ending: false,
          stopping: false,
          acked: false,
          timers: [],
        };
        takeRef.current = take;
        // The agent knows the take before any of its audio arrives: the
        // start is resent until it says so (it may not be in the room yet).
        const startMessage: SpeechClientMessage = {
          type: "start",
          take_id: take.takeId,
          ...(take.subject ? { subject: take.subject } : {}),
        };
        const acked = await new Promise<boolean>((resolve) => {
          let resend: ReturnType<typeof setTimeout> | undefined;
          const limit = setTimeout(() => take.settleStart?.(false), START_ACK_MS);
          take.settleStart = (ok) => {
            take.settleStart = undefined;
            clearTimeout(resend);
            clearTimeout(limit);
            resolve(ok);
          };
          const publish = () => {
            void send(startMessage);
            resend = setTimeout(publish, START_RESEND_MS);
          };
          publish();
        });
        if (!acked) {
          // Cancelled (or the screen left) meanwhile: nothing more to do.
          if (takeRef.current !== take || !stillStarting()) return;
          // No agent to hear it: this take, and the rest of the session, are
          // recorded and uploaded instead — never a take the agent refuses.
          clearTake();
          void send({ type: "cancel", take_id: take.takeId });
          liveDisabledRef.current = true;
          endLiveSession();
          await recordInstead();
          return;
        }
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
        // Dropped while the microphone was opening (it may have got there after
        // the take's own mute): it must not stay on with no take to hear it.
        if (takeRef.current !== take) {
          if (!takeRef.current && !startingRef.current) void muteMicrophone();
          return;
        }
        if (!live.micSubscribed) {
          // The microphone was just published: its audio reaches the agent
          // once it has subscribed — wait for that (bounded) before saying so.
          await new Promise<void>((resolve) => {
            const limit = setTimeout(done, MIC_SUBSCRIBE_MS);
            function done() {
              clearTimeout(limit);
              if (live!.onMicSubscribed === done) live!.onMicSubscribed = undefined;
              resolve();
            }
            live!.onMicSubscribed = done;
          });
        }
        if (!mountedRef.current || takeRef.current !== take) return;
        setPhase("listening");
        // A take the learner forgets to stop ends at the server's limit (no tail).
        take.timers.push(setTimeout(() => endLiveRef.current(take, 0), maxDurationMs));
      } finally {
        if (startingRef.current === starting) startingRef.current = null;
        // Started nothing (refused, cancelled while connecting): the session
        // it woke from idle goes back on the idle clock.
        if (mountedRef.current && !takeRef.current && liveRef.current) armIdleRef.current();
      }
    },
    [clearTake, endLiveSession, ensureLive, handlersFor, maxDurationMs, muteMicrophone, send, upload],
  );

  /**
   * End a live take: on screen at once (out of recording, into processing),
   * at the microphone after `tailMs`. Only the first end of a take counts —
   * a second tap, or the time limit right after one, is nothing new.
   */
  const endLive = useCallback(
    (take: LiveTake, tailMs: number) => {
      if (take.ending) return;
      markEnding(take);
      // Told on the tap, not after the tail: a learner already done speaking
      // is transcribed from now (see "Live").
      void send({ type: "stop", take_id: take.takeId, ...(tailMs > 0 ? { tail_ms: tailMs } : {}) });
      const close = () => {
        // Cancelled, cut off by a drop, or stopped by the agent meanwhile.
        if (takeRef.current === take && !take.stopping) closeLive(take);
      };
      if (tailMs > 0) take.timers.push(setTimeout(close, tailMs));
      else close();
    },
    [closeLive, markEnding, send],
  );
  const endLiveRef = useRef(endLive);
  useLayoutEffect(() => {
    endLiveRef.current = endLive;
  });

  // Set to the latest `cancel` below (a take stopped before it started is cancelled).
  const cancelRef = useRef<() => void>(noop);

  const stop = useCallback(() => {
    const take = takeRef.current;
    // Stopped before the microphone was live: nothing was recorded, so the
    // take is dropped rather than handed over empty.
    if (take && (!take.acked || startingRef.current)) cancelRef.current();
    else if (take) endLive(take, STOP_TAIL_MS);
    else upload.stop();
  }, [endLive, upload]);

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
    if (mountedRef.current) {
      setPhase("idle");
      setFinishing(false);
    }
  }, [clearTake, muteMicrophone, send, upload]);
  useLayoutEffect(() => {
    cancelRef.current = cancel;
  });

  return {
    // Only once the microphone is live (and heard): a take still connecting
    // is not recording yet, so nothing the learner says is lost to it.
    // (A live take is under way whenever the phase is past connecting.)
    recording: upload.recording || (phase !== "idle" && phase !== "connecting" && !finishing),
    processing: finishing || upload.finishing,
    phase,
    mode,
    start,
    stop,
    cancel,
  };
}
