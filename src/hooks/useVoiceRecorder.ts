import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  MAX_RECORDING_MS,
  pickRecordingMimeType,
  recordingFilename,
  STOP_TAIL_MS,
  type RecordingInfo,
} from "../lib/recording";
import { ensureNativePermission } from "../native/permissions";
import { isNativeApp } from "../native/shell";

/**
 * Microphone capture for the speaking screens.
 *
 * Owns only the MediaRecorder lifecycle — permission, chunk collection, and
 * releasing the microphone. What happens to the recording afterwards (grading
 * a speech attempt, filling in a blank) is the caller's business, which is why
 * the audio arrives through `onRecorded` rather than this hook knowing about
 * attempts.
 *
 * A take ends in exactly one of two ways:
 *
 * * **Finished** — `stop()` was called (or the take reached `maxDurationMs`),
 *   so the audio goes to `onRecorded` and the microphone is released.
 *   `recording` turns false on the `stop()` call itself, so the screen can
 *   show the take as handed over at once; `finishing` covers the rest — the
 *   `STOP_TAIL_MS` the microphone keeps capturing so the last syllable is not
 *   clipped, then the recorder's flush of its final data (`stop()` emits it
 *   before `onstop`), which is in the audio delivered.
 * * **Abandoned** — `cancel()` was called (the learner dropped the take) or
 *   the screen unmounted mid-take. The microphone is released just the same,
 *   but `onRecorded` never fires: grading a recording the learner walked away
 *   from would credit an attempt they never submitted.
 *
 * Releasing is idempotent, so the two cannot fight over a take that finishes
 * at the same moment its screen goes away.
 */
export type VoiceRecorder = {
  /** True from `start()` until the take is over from the learner's side (stopped, dropped, or at the limit). */
  recording: boolean;
  /** True from `stop()` until the take is handed to `onRecorded`: its tail is captured and the recorder flushed. */
  finishing: boolean;
  /** Ask for the microphone and begin a take. */
  start: () => Promise<void>;
  /** End the take — `recording` is false at once; `onRecorded` receives the audio, tail included. */
  stop: () => void;
  /** Drop the take: the microphone is released and `onRecorded` never fires. */
  cancel: () => void;
};

type VoiceRecorderOptions = {
  /**
   * The finished take. `audio` is labelled with the format the browser really
   * recorded (WebM, Ogg or Safari's MP4); upload it under `take.filename`.
   */
  onRecorded: (audio: Blob, take: RecordingInfo) => void | Promise<void>;
  /**
   * The microphone cannot be used: permission refused, no device, or the
   * recorder failed to start. All three leave the learner unable to record,
   * so they are reported the same way.
   */
  onUnavailable: () => void;
  /** The take stops itself after this long (the server's limit by default). */
  maxDurationMs?: number;
};

/** A take in progress, and the functions that end it. */
type ActiveTake = {
  /** Ends the take after `tailMs` more of capture; `onRecorded` follows. Only the first call counts. */
  end: (tailMs: number) => void;
  /** Stops the recorder and releases the microphone, delivering nothing. Safe to call twice. */
  release: () => void;
};

export function useVoiceRecorder({
  onRecorded,
  onUnavailable,
  maxDurationMs = MAX_RECORDING_MS,
}: VoiceRecorderOptions): VoiceRecorder {
  const [recording, setRecording] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const takeRef = useRef<ActiveTake | null>(null);
  const openingRef = useRef(false);
  // `cancel()` while the permission prompt is up: the grant must not start it.
  const droppedWhileOpeningRef = useRef(false);
  const mountedRef = useRef(true);
  // Callbacks are read when the take ends, so a re-render never leaves it
  // holding a stale closure over the screen's state.
  const handlers = useRef({ onRecorded, onUnavailable });
  useLayoutEffect(() => {
    handlers.current = { onRecorded, onUnavailable };
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      // The screen is going away: drop the take on the floor, but never leave
      // the microphone open behind it.
      mountedRef.current = false;
      takeRef.current?.release();
      takeRef.current = null;
    };
  }, []);

  const start = useCallback(async () => {
    // A take is already running, or its permission prompt is still up.
    if (takeRef.current || openingRef.current) return;
    openingRef.current = true;
    droppedWhileOpeningRef.current = false;
    let stream: MediaStream | null;
    try {
      stream = await openMicrophone();
    } finally {
      openingRef.current = false;
    }
    if (stream === null) {
      if (mountedRef.current) handlers.current.onUnavailable();
      return;
    }
    // The permission prompt is asynchronous, so the screen may already be
    // gone (or the take dropped) by the time it is answered. Hand the
    // microphone straight back.
    if (!mountedRef.current || droppedWhileOpeningRef.current) {
      releaseStream(stream);
      return;
    }

    const chunks: Blob[] = [];
    let recorder: MediaRecorder;
    let startedAt = 0;
    try {
      const preferred = pickRecordingMimeType();
      recorder = preferred ? new MediaRecorder(stream, { mimeType: preferred }) : new MediaRecorder(stream);
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstop = () => {
        const finished = takeRef.current;
        takeRef.current = null;
        finished?.release();
        if (!mountedRef.current) return; // abandoned — no result to deliver
        setRecording(false);
        setFinishing(false);
        // The recorder's own type is the truth (Safari records MP4 whatever
        // was preferred); the chunks' type is the fallback, then WebM.
        const type = recorder.mimeType || chunks[0]?.type || preferred || "audio/webm";
        const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
        void handlers.current.onRecorded(new Blob(chunks, { type }), {
          filename: recordingFilename(type),
          durationMs,
        });
      };
      recorder.start();
      startedAt = performance.now();
    } catch {
      // Unsupported format, or a device that disappeared between the
      // permission grant and the first byte.
      releaseStream(stream);
      if (mountedRef.current) handlers.current.onUnavailable();
      return;
    }

    let ending = false;
    let tail: ReturnType<typeof setTimeout> | undefined;
    const end = (tailMs: number) => {
      if (ending) return; // a second tap, or the limit right after a tap
      ending = true;
      clearTimeout(autoStop);
      if (mountedRef.current) {
        setRecording(false);
        setFinishing(true);
      }
      // The recorder keeps capturing through the tail; its `stop()` then
      // emits the final data, `onstop` delivers it.
      if (tailMs > 0) tail = setTimeout(() => stopRecorder(recorder), tailMs);
      else stopRecorder(recorder);
    };
    // A take the learner forgets to stop ends at the server's limit and is
    // delivered as usual, instead of growing into an upload that is refused
    // (so no tail: the limit is the limit).
    const autoStop = setTimeout(() => end(0), maxDurationMs);
    takeRef.current = {
      end,
      release: releaseOnce(() => {
        clearTimeout(autoStop);
        clearTimeout(tail);
        recorder.ondataavailable = null;
        recorder.onstop = null;
        stopRecorder(recorder);
        releaseStream(stream);
      }),
    };
    setRecording(true);
  }, [maxDurationMs]);

  const stop = useCallback(() => {
    // Nothing running, or already stopping — stopping twice is harmless.
    takeRef.current?.end(STOP_TAIL_MS);
  }, []);

  const cancel = useCallback(() => {
    if (openingRef.current) droppedWhileOpeningRef.current = true;
    const take = takeRef.current;
    takeRef.current = null;
    if (!take) return;
    take.release();
    if (mountedRef.current) {
      setRecording(false);
      setFinishing(false);
    }
  }, []);

  return { recording, finishing, start, stop, cancel };
}

async function openMicrophone(): Promise<MediaStream | null> {
  // Native apps: the app's own explanation (or the way to Settings) first.
  // useSpeechInput has usually asked already; then this answers at once.
  // Not awaited on the web, so the browser prompt opens in the same turn.
  if (isNativeApp() && !(await ensureNativePermission("microphone"))) return null;
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    return null;
  }
}

/** Stop a recorder that is still running; ignore one that already stopped. */
function stopRecorder(recorder: MediaRecorder): void {
  try {
    if (recorder.state !== "inactive") recorder.stop();
  } catch {
    /* already stopped — nothing to do */
  }
}

/** Hand the microphone back to the browser, so the recording indicator clears. */
function releaseStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      /* already stopped */
    }
  }
}

function releaseOnce(release: () => void): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    release();
  };
}
