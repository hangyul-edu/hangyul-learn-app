/**
 * The microphone must never outlive the screen that opened it.
 *
 * These tests drive the recorder through every way a take can end — finished,
 * stopped by hand, abandoned by unmount, or never started because the device
 * refused — and assert the two things that matter each time: the microphone
 * tracks are stopped, and a take nobody is waiting for is not delivered.
 */
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVoiceRecorder, type VoiceRecorder } from "./useVoiceRecorder";
import { STOP_TAIL_MS, type RecordingInfo } from "../lib/recording";

/** A microphone track that remembers whether it was handed back. */
function fakeTrack() {
  return { stop: vi.fn(), kind: "audio" };
}

type FakeStream = { getTracks: () => ReturnType<typeof fakeTrack>[] };

function fakeStream(): FakeStream {
  const tracks = [fakeTrack()];
  return { getTracks: () => tracks };
}

/** Records what the component asked of the MediaRecorder API. */
class FakeMediaRecorder {
  static instances: FakeMediaRecorder[] = [];
  static failOnConstruct = false;
  static failOnStart = false;
  /** What this "browser" can record (Chrome's list by default). */
  static supported = new Set(["audio/webm;codecs=opus", "audio/webm"]);
  /** Safari ignores the request and records MP4 regardless. */
  static forcedType: string | null = null;
  /**
   * Flush like a real browser: `stop()` only queues the final
   * `dataavailable` and then `stop` as tasks of their own, instead of
   * firing them inside the call.
   */
  static asyncFlush = false;
  /** The final data a stop flushes. */
  static finalChunk = "audio";
  static isTypeSupported(type: string) {
    return FakeMediaRecorder.supported.has(type);
  }

  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  state: "inactive" | "recording" = "inactive";
  stopCalls = 0;
  mimeType: string;

  constructor(
    public stream: FakeStream,
    public options?: { mimeType?: string },
  ) {
    if (FakeMediaRecorder.failOnConstruct) throw new Error("unsupported mimeType");
    this.mimeType = FakeMediaRecorder.forcedType ?? options?.mimeType ?? "";
    FakeMediaRecorder.instances.push(this);
  }

  start() {
    if (FakeMediaRecorder.failOnStart) throw new Error("device vanished");
    this.state = "recording";
  }

  /** What a browser does on stop(): emit the data, then fire onstop. */
  stop() {
    this.stopCalls += 1;
    if (this.state === "inactive") throw new Error("InvalidStateError");
    this.state = "inactive";
    const flush = () => {
      this.ondataavailable?.({ data: new Blob([FakeMediaRecorder.finalChunk], { type: this.mimeType }) });
      if (FakeMediaRecorder.asyncFlush) setTimeout(() => this.onstop?.(), 0);
      else this.onstop?.();
    };
    if (FakeMediaRecorder.asyncFlush) setTimeout(flush, 0);
    else flush();
  }

  static get latest(): FakeMediaRecorder {
    return FakeMediaRecorder.instances[FakeMediaRecorder.instances.length - 1];
  }
}

let openedStreams: FakeStream[];
let getUserMedia: ReturnType<typeof vi.fn>;

function useRecorderUnderTest(handlers: {
  onRecorded: (audio: Blob, take: RecordingInfo) => void;
  onUnavailable: () => void;
  maxDurationMs?: number;
}) {
  return useVoiceRecorder(handlers);
}

/** Mounts the hook and exposes its API to the test. */
function mountRecorder(
  handlers: {
    onRecorded?: (audio: Blob, take: RecordingInfo) => void;
    onUnavailable?: () => void;
    maxDurationMs?: number;
  } = {},
) {
  const api: { current: VoiceRecorder | null } = { current: null };
  function Screen() {
    api.current = useRecorderUnderTest({
      onRecorded: handlers.onRecorded ?? vi.fn(),
      onUnavailable: handlers.onUnavailable ?? vi.fn(),
      maxDurationMs: handlers.maxDurationMs,
    });
    return null;
  }
  const view = render(<Screen />);
  return { api, unmount: view.unmount };
}

async function startRecording(api: { current: VoiceRecorder | null }) {
  await act(async () => {
    await api.current!.start();
  });
}

/** The learner's stop tap, then the tail the microphone keeps capturing after it. */
async function stopTake(api: { current: VoiceRecorder | null }) {
  const fake = vi.isFakeTimers();
  if (!fake) vi.useFakeTimers();
  try {
    await act(async () => {
      api.current!.stop();
      await vi.advanceTimersByTimeAsync(STOP_TAIL_MS);
    });
  } finally {
    if (!fake) vi.useRealTimers();
  }
}

const microphoneTracks = () => openedStreams.flatMap((stream) => stream.getTracks());
const allTracksStopped = () => microphoneTracks().every((track) => track.stop.mock.calls.length > 0);

beforeEach(() => {
  FakeMediaRecorder.instances = [];
  FakeMediaRecorder.failOnConstruct = false;
  FakeMediaRecorder.failOnStart = false;
  FakeMediaRecorder.supported = new Set(["audio/webm;codecs=opus", "audio/webm"]);
  FakeMediaRecorder.forcedType = null;
  FakeMediaRecorder.asyncFlush = false;
  FakeMediaRecorder.finalChunk = "audio";
  openedStreams = [];
  getUserMedia = vi.fn().mockImplementation(async () => {
    const stream = fakeStream();
    openedStreams.push(stream);
    return stream;
  });
  (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeMediaRecorder;
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
});

afterEach(() => vi.restoreAllMocks());

describe("a take that finishes normally", () => {
  it("delivers the audio and releases the microphone", async () => {
    const onRecorded = vi.fn();
    const { api } = mountRecorder({ onRecorded });

    await startRecording(api);
    expect(api.current!.recording).toBe(true);

    await stopTake(api);

    expect(onRecorded).toHaveBeenCalledTimes(1);
    expect(onRecorded.mock.calls[0][0]).toBeInstanceOf(Blob);
    expect(allTracksStopped()).toBe(true);
    expect(api.current!.recording).toBe(false);
  });

  it("can record again afterwards", async () => {
    const onRecorded = vi.fn();
    const { api } = mountRecorder({ onRecorded });

    await startRecording(api);
    await stopTake(api);
    await startRecording(api);
    await stopTake(api);

    expect(onRecorded).toHaveBeenCalledTimes(2);
    expect(openedStreams).toHaveLength(2);
    expect(allTracksStopped()).toBe(true);
  });
});

describe("stopping by hand", () => {
  it("is harmless when nothing is recording", async () => {
    const onRecorded = vi.fn();
    const { api } = mountRecorder({ onRecorded });

    expect(() => api.current!.stop()).not.toThrow();
    expect(onRecorded).not.toHaveBeenCalled();
  });

  it("ignores a second stop for the same take", async () => {
    const onRecorded = vi.fn();
    const { api } = mountRecorder({ onRecorded });

    await startRecording(api);
    vi.useFakeTimers();
    try {
      await act(async () => {
        api.current!.stop();
        api.current!.stop(); // double-tap
        await vi.advanceTimersByTimeAsync(STOP_TAIL_MS);
      });
    } finally {
      vi.useRealTimers();
    }

    expect(onRecorded).toHaveBeenCalledTimes(1);
    expect(FakeMediaRecorder.latest.stopCalls).toBe(1);
  });

  it("does not open a second microphone while one take is running", async () => {
    const { api } = mountRecorder();

    await startRecording(api);
    await startRecording(api);

    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("does not open a second microphone when tapped again during the permission prompt", async () => {
    // `recording` only turns true once the prompt is answered, so a second tap
    // while it is up must not start a parallel take that orphans the first.
    const { api } = mountRecorder();

    await act(async () => {
      await Promise.all([api.current!.start(), api.current!.start()]);
    });

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(FakeMediaRecorder.instances).toHaveLength(1);
  });
});

describe("the stop tap", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeMediaRecorder.asyncFlush = true;
  });
  afterEach(() => vi.useRealTimers());

  it("leaves recording on the tap itself, and finishes until the take is handed over", async () => {
    const onRecorded = vi.fn();
    const { api } = mountRecorder({ onRecorded });
    await startRecording(api);

    // Synchronous: no await between the tap and the screen leaving recording.
    act(() => api.current!.stop());
    expect(api.current!.recording).toBe(false);
    expect(api.current!.finishing).toBe(true);
    expect(onRecorded).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(STOP_TAIL_MS + 10);
    });
    expect(onRecorded).toHaveBeenCalledTimes(1);
    expect(api.current!.finishing).toBe(false);
    expect(allTracksStopped()).toBe(true);
  });

  it("keeps the microphone open for the tail, and delivers the recorder's final data", async () => {
    const onRecorded = vi.fn();
    const { api } = mountRecorder({ onRecorded });
    await startRecording(api);
    const recorder = FakeMediaRecorder.latest;
    // Data the recorder handed over while the learner spoke…
    act(() => recorder.ondataavailable?.({ data: new Blob(["first-words "]) }));
    // …and what it still holds — the last syllable — which only a stop flushes.
    FakeMediaRecorder.finalChunk = "last-word";

    act(() => api.current!.stop());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STOP_TAIL_MS - 1);
    });
    // Still capturing the tail: nothing stopped, the microphone still open.
    expect(recorder.stopCalls).toBe(0);
    expect(allTracksStopped()).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(recorder.stopCalls).toBe(1);
    expect(onRecorded).toHaveBeenCalledTimes(1);
    const audio = onRecorded.mock.calls[0][0] as Blob;
    // Both parts, the flushed one included (jsdom's Blob has no text()).
    expect(audio.size).toBe("first-words last-word".length);
  });

  it("a tap during the tail is not a second take, and a cancel then drops it", async () => {
    const onRecorded = vi.fn();
    const { api } = mountRecorder({ onRecorded });
    await startRecording(api);

    act(() => api.current!.stop());
    await startRecording(api); // the busy button tapped again
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    act(() => api.current!.cancel());
    expect(api.current!.finishing).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STOP_TAIL_MS + 10);
    });
    expect(onRecorded).not.toHaveBeenCalled();
    expect(allTracksStopped()).toBe(true);
  });
});

describe("unmounting", () => {
  it("releases the microphone when the screen goes away mid-take", async () => {
    const onRecorded = vi.fn();
    const { api, unmount } = mountRecorder({ onRecorded });
    await startRecording(api);

    act(() => unmount());

    expect(allTracksStopped()).toBe(true);
    expect(FakeMediaRecorder.latest.state).toBe("inactive");
  });

  it("does not deliver a take the learner walked away from", async () => {
    const onRecorded = vi.fn();
    const { api, unmount } = mountRecorder({ onRecorded });
    await startRecording(api);

    act(() => unmount());

    expect(onRecorded).not.toHaveBeenCalled();
  });

  it("is safe once the take has already finished", async () => {
    const onRecorded = vi.fn();
    const { api, unmount } = mountRecorder({ onRecorded });
    await startRecording(api);
    await stopTake(api);
    const stopsBefore = FakeMediaRecorder.latest.stopCalls;

    expect(() => act(() => unmount())).not.toThrow();

    expect(onRecorded).toHaveBeenCalledTimes(1); // not delivered twice
    expect(FakeMediaRecorder.latest.stopCalls).toBe(stopsBefore); // not stopped again
  });

  it("hands back a microphone granted after the screen was gone", async () => {
    // The permission prompt outlives the screen: the stream arrives with
    // nobody left to record for.
    let grant: (stream: FakeStream) => void = () => {};
    getUserMedia.mockImplementation(
      () =>
        new Promise((resolve) => {
          grant = (stream) => resolve(stream);
        }),
    );
    const onRecorded = vi.fn();
    const { api, unmount } = mountRecorder({ onRecorded });

    // Started outside act(): nothing touches React state until the prompt is
    // answered, and overlapping act() calls would break the environment.
    const pending = api.current!.start();
    act(() => unmount());
    const late = fakeStream();
    openedStreams.push(late);
    await act(async () => {
      grant(late);
      await pending;
    });

    expect(late.getTracks()[0].stop).toHaveBeenCalled();
    expect(FakeMediaRecorder.instances).toHaveLength(0); // never started a take
    expect(onRecorded).not.toHaveBeenCalled();
  });
});

describe("when the microphone cannot be used", () => {
  it("reports a refused permission and opens nothing", async () => {
    getUserMedia.mockImplementation(() => Promise.reject(new Error("NotAllowedError")));
    const onUnavailable = vi.fn();
    const { api } = mountRecorder({ onUnavailable });

    await startRecording(api);

    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(api.current!.recording).toBe(false);
    expect(FakeMediaRecorder.instances).toHaveLength(0);
  });

  it("releases the microphone when the recorder cannot be created", async () => {
    FakeMediaRecorder.failOnConstruct = true;
    const onUnavailable = vi.fn();
    const { api } = mountRecorder({ onUnavailable });

    await startRecording(api);

    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(allTracksStopped()).toBe(true); // the granted stream is handed back
    expect(api.current!.recording).toBe(false);
  });

  it("releases the microphone when the recorder refuses to start", async () => {
    FakeMediaRecorder.failOnStart = true;
    const onUnavailable = vi.fn();
    const { api } = mountRecorder({ onUnavailable });

    await startRecording(api);

    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(allTracksStopped()).toBe(true);
    expect(api.current!.recording).toBe(false);
  });

  it("can try again after a failure", async () => {
    getUserMedia.mockImplementationOnce(() => Promise.reject(new Error("NotAllowedError")));
    const onRecorded = vi.fn();
    const onUnavailable = vi.fn();
    const { api } = mountRecorder({ onRecorded, onUnavailable });

    await startRecording(api); // refused
    await startRecording(api); // granted
    await stopTake(api);

    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(onRecorded).toHaveBeenCalledTimes(1);
  });
});

describe("the recording's format", () => {
  it("asks Chrome for WebM/Opus and uploads it as .webm", async () => {
    const onRecorded = vi.fn();
    const { api } = mountRecorder({ onRecorded });

    await startRecording(api);
    await stopTake(api);

    expect(FakeMediaRecorder.latest.options?.mimeType).toBe("audio/webm;codecs=opus");
    const [audio, take] = onRecorded.mock.calls[0] as [Blob, RecordingInfo];
    expect(audio.type).toBe("audio/webm;codecs=opus");
    expect(take.filename).toBe("attempt.webm");
    expect(take.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("falls back to Ogg/Opus on Firefox", async () => {
    FakeMediaRecorder.supported = new Set(["audio/ogg;codecs=opus"]);
    const onRecorded = vi.fn();
    const { api } = mountRecorder({ onRecorded });

    await startRecording(api);
    await stopTake(api);

    const [audio, take] = onRecorded.mock.calls[0] as [Blob, RecordingInfo];
    expect(audio.type).toBe("audio/ogg;codecs=opus");
    expect(take.filename).toBe("attempt.ogg");
  });

  it("labels Safari's MP4 as what it is, never .webm", async () => {
    FakeMediaRecorder.supported = new Set(["audio/mp4"]);
    FakeMediaRecorder.forcedType = "audio/mp4;codecs=mp4a.40.2";
    const onRecorded = vi.fn();
    const { api } = mountRecorder({ onRecorded });

    await startRecording(api);
    await stopTake(api);

    const [audio, take] = onRecorded.mock.calls[0] as [Blob, RecordingInfo];
    expect(audio.type).toBe("audio/mp4;codecs=mp4a.40.2");
    expect(take.filename).toBe("attempt.m4a");
  });
});

describe("a take nobody stops", () => {
  it("ends itself at the limit and is delivered", async () => {
    vi.useFakeTimers();
    try {
      const onRecorded = vi.fn();
      const { api } = mountRecorder({ onRecorded, maxDurationMs: 15_000 });

      await startRecording(api);
      await act(async () => {
        vi.advanceTimersByTime(14_999);
      });
      expect(onRecorded).not.toHaveBeenCalled();
      await act(async () => {
        vi.advanceTimersByTime(1);
      });

      expect(onRecorded).toHaveBeenCalledTimes(1);
      expect(allTracksStopped()).toBe(true);
      expect(api.current!.recording).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not fire after a take that was stopped by hand", async () => {
    vi.useFakeTimers();
    try {
      const onRecorded = vi.fn();
      const { api } = mountRecorder({ onRecorded, maxDurationMs: 1_000 });

      await startRecording(api);
      await stopTake(api);
      await startRecording(api);
      await act(async () => {
        vi.advanceTimersByTime(999);
      });

      // The first take's timer was cleared; only the second take is running.
      expect(onRecorded).toHaveBeenCalledTimes(1);
      expect(api.current!.recording).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
