/**
 * What a spoken answer is, as far as submitting it goes.
 *
 * A take reaches the server one of two ways:
 *
 * * **Realtime** — the microphone was streamed into a LiveKit room, the STT
 *   agent segmented the speech (Silero VAD) and transcribed it, and the API
 *   stored each utterance's transcript. The app holds only the take's id and
 *   its `transcriptIds`: the answer endpoints grade the stored transcripts by
 *   id, never text the app sends.
 * * **Upload** — the take was recorded with MediaRecorder and is uploaded as
 *   audio for the server to transcribe (the fallback when the realtime path
 *   is off or unreachable).
 *
 * Either way the server decides correctness from what was said; the app only
 * carries the take.
 */
import type { RecordingInfo } from "./recording";
import { randomUuid } from "./uuid";

/**
 * The app ↔ agent message protocol this app speaks, sent when it opens a
 * session. 2: one session spans a practice flow and every recording in it is
 * a **take** with its own `take_id` (below). A server that needs more refuses
 * the session and the app records and uploads instead.
 */
export const SPEECH_PROTOCOL = 2;

/** A fresh id for one take — a retry of the same sentence is a new take. */
export function newTakeId(): string {
  return `take_${randomUuid()}`;
}

/** What the STT agent heard in one take of this learner's live session. */
export type SpokenTranscript = {
  /** The take the transcripts were heard in; submitted with them. */
  takeId: string;
  /** What the take was started for (a sentence or study activity id). */
  subject?: string;
  /** The stored transcripts of the take, in the order spoken (one per utterance). */
  transcriptIds: string[];
  /** What was heard, for display only — never submitted as the answer. */
  text: string;
  status: "ok" | "no_speech" | "failed";
  /** End of speech → transcript ready, as measured by the agent. */
  latencyMs: number;
  provider: string;
  model?: string;
};

/** One finished take: a live transcript, or a recording to upload. */
export type SpokenTake =
  | { transcript: SpokenTranscript; audio?: undefined; take?: undefined }
  | { audio: Blob; take: RecordingInfo; transcript?: undefined };

export function isTranscript(spoken: Blob | SpokenTranscript): spoken is SpokenTranscript {
  return !(spoken instanceof Blob) && Array.isArray((spoken as SpokenTranscript).transcriptIds);
}

/**
 * Messages the STT agent publishes on the session's data topic, each stamped
 * with the `take_id` it is about (null between takes): the app acts only on
 * its current take's. `started` / `cancelled` acknowledge the app's messages
 * (`cancelled` with `reason: "superseded"` when a new take replaced one
 * still recording); `vad` says whether the learner is being heard;
 * `transcript` is the result of one utterance (`transcript_id` is null when
 * the agent could not store it); `stopped` answers the app's `stop` once
 * everything heard before it has been reported (`in_flight`: utterances still
 * being transcribed; `reason: "timeout"` when the agent stopped a take that
 * ran too long itself); `error` with `unknown_take` means the agent never saw
 * that take start.
 */
export type SpeechAgentMessage =
  | { type: "started"; take_id: string }
  | { type: "cancelled"; take_id: string; reason?: "superseded" }
  | { type: "error"; code: "unknown_take" | "take_id_required"; take_id?: string | null }
  | { type: "vad"; take_id: string | null; state: "speaking" | "silence"; speech_ms?: number }
  | { type: "stopped"; take_id: string; in_flight: number; reason?: "timeout" }
  | { type: "vad_level"; take_id: string | null; probability: number; speaking: boolean }
  | { type: "transcribing"; take_id: string; utterance_id: string; audio_duration_ms: number }
  | {
      type: "transcript";
      take_id: string;
      utterance_id: string;
      transcript_id: string | null;
      seq: number | null;
      delivered: boolean;
      text: string;
      status: "ok" | "no_speech" | "failed";
      error: string | null;
      provider: string;
      model: string;
      confidence: number;
      latency_ms: number;
      audio_duration_ms: number;
      speech_ms: number;
    };

/**
 * Messages the app publishes to the agent on the same topic, one take at a
 * time. `start` opens a take (before the microphone is unmuted) and names
 * what it answers; `stop` ends it — close the utterance in flight instead of
 * waiting for silence, and deliver what was heard. It is sent on the tap,
 * while the microphone stays open `tail_ms` longer: the agent closes the
 * utterance once that tail is in, and can start transcribing a learner who
 * has already fallen silent straight away. `cancel` drops it — nothing it
 * heard is transcribed or delivered.
 */
export type SpeechClientMessage =
  | { type: "start"; take_id: string; subject?: string }
  | { type: "stop"; take_id: string; tail_ms?: number }
  | { type: "cancel"; take_id: string };

export function encodeClientMessage(message: SpeechClientMessage): Uint8Array<ArrayBuffer> {
  // Copied into a plain ArrayBuffer: `publishData` refuses a shared one.
  return new Uint8Array(new TextEncoder().encode(JSON.stringify(message)));
}

/** Parse one data-channel payload; null for anything that is not ours. */
export function parseAgentMessage(payload: Uint8Array): SpeechAgentMessage | null {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(payload)) as { type?: unknown };
    if (!parsed || typeof parsed.type !== "string") return null;
    return parsed as SpeechAgentMessage;
  } catch {
    return null;
  }
}

/** The server said the learner said something else entirely (not an attempt at the target). */
export function isUnrelatedSpeech(feedbackCode: string | undefined | null): boolean {
  return feedbackCode === "unrelated_speech";
}
