import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { speechApi, room, agent, defaultPublish, defaultMic, RoomEvent } = vi.hoisted(() => {
  const handlers: Record<string, ((...args: unknown[]) => void)[]> = {};
  /**
   * The agent in the room: it acknowledges each take's first `start` it
   * receives (a replay is a no-op there) and subscribes to the microphone
   * once published. Tests switch these off to play an agent not there yet.
   */
  const agent = { acks: true, subscribes: true, acked: new Set<string>() };
  const later = (fn: () => void) => void Promise.resolve().then(fn);
  const defaultPublish = async (payload: Uint8Array) => {
    const m = JSON.parse(new TextDecoder().decode(payload)) as { type: string; take_id: string };
    if (m.type === "start" && agent.acks && !agent.acked.has(m.take_id)) {
      agent.acked.add(m.take_id);
      const ack = new TextEncoder().encode(JSON.stringify({ type: "started", take_id: m.take_id }));
      later(() => room.emit("dataReceived", ack, undefined, undefined, "hangyul.speech"));
    }
  };
  const defaultMic = async (on: boolean) => {
    if (on && agent.subscribes) later(() => room.emit("localTrackSubscribed"));
  };
  const room = {
    state: "disconnected",
    remoteParticipants: new Map<string, unknown>([["agent", {}]]),
    handlers,
    on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      (handlers[event] ??= []).push(handler);
      return room;
    }),
    connect: vi.fn(async () => {
      room.state = "connected";
    }),
    disconnect: vi.fn(async () => {
      room.state = "disconnected";
    }),
    localParticipant: {
      setMicrophoneEnabled: vi.fn(defaultMic),
      publishData: vi.fn(defaultPublish),
    },
    emit(event: string, ...args: unknown[]) {
      for (const handler of handlers[event] ?? []) handler(...args);
    },
  };
  return {
    room,
    agent,
    defaultPublish,
    defaultMic,
    RoomEvent: {
      DataReceived: "dataReceived",
      Disconnected: "disconnected",
      LocalTrackSubscribed: "localTrackSubscribed",
    },
    speechApi: {
      availability: vi.fn(),
      openSession: vi.fn(),
      endSession: vi.fn(async () => undefined),
    },
  };
});
vi.mock("../api/endpoints", () => ({ speechApi }));
vi.mock("livekit-client", () => ({
  Room: vi.fn(function Room() {
    return room;
  }),
  RoomEvent,
}));

import {
  IDLE_CLOSE_MS,
  MIC_SUBSCRIBE_MS,
  START_ACK_MS,
  START_RESEND_MS,
  STOP_GRACE_MS,
  TRANSCRIPT_WAIT_MS,
  useSpeechInput,
} from "./useSpeechInput";
import { STOP_TAIL_MS } from "../lib/recording";

const OPENED = {
  session_id: "spch_1",
  room: "speech-spch_1",
  url: "ws://livekit.test",
  token: "jwt",
  identity: "user_1",
  data_topic: "hangyul.speech",
  expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
  provider: { provider: "whisper_local", model: "large-v3-turbo" },
  agent_online: true,
};

/** What the app published to the agent, in order. */
function sent(): Record<string, unknown>[] {
  return room.localParticipant.publishData.mock.calls.map(
    (call) => JSON.parse(new TextDecoder().decode((call as unknown as [Uint8Array])[0])) as Record<string, unknown>,
  );
}

/** The take the app started last. */
function currentTake(): string {
  const starts = sent().filter((m) => m.type === "start");
  return String(starts[starts.length - 1]?.take_id);
}

/** An agent message about the current take (unless it names another). */
function message(body: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ take_id: currentTake(), ...body }));
}

function transcriptMessage(id: string | null, text: string, extra: Record<string, unknown> = {}): Uint8Array {
  return message({
    type: "transcript",
    utterance_id: `u-${id ?? "x"}`,
    transcript_id: id,
    seq: 1,
    delivered: id !== null,
    text,
    status: "ok",
    error: null,
    provider: "whisper_local",
    model: "large-v3-turbo",
    confidence: 0.9,
    latency_ms: 1300,
    audio_duration_ms: 1800,
    speech_ms: 900,
    ...extra,
  });
}

function emit(payload: Uint8Array, topic = "hangyul.speech") {
  act(() => room.emit("dataReceived", payload, undefined, undefined, topic));
}

class MockMediaRecorder {
  static instances: MockMediaRecorder[] = [];
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  state = "inactive";
  mimeType = "audio/webm";
  constructor() {
    MockMediaRecorder.instances.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["audio"], { type: "audio/webm" }) });
    this.onstop?.();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  agent.acks = true;
  agent.subscribes = true;
  agent.acked.clear();
  room.localParticipant.publishData.mockImplementation(defaultPublish);
  room.localParticipant.setMicrophoneEnabled.mockImplementation(defaultMic);
  room.state = "disconnected";
  room.remoteParticipants = new Map([["agent", {}]]);
  for (const key of Object.keys(room.handlers)) delete room.handlers[key];
  MockMediaRecorder.instances = [];
  (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = MockMediaRecorder;
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) },
  });
  speechApi.availability.mockResolvedValue({ realtime_available: true, livekit_configured: true, agent_online: true });
  speechApi.openSession.mockResolvedValue(OPENED);
});
afterEach(() => vi.useRealTimers());

function setup(overrides: Partial<Parameters<typeof useSpeechInput>[0]> = {}) {
  const onSpoken = vi.fn();
  const onNothingHeard = vi.fn();
  const onUnavailable = vi.fn();
  const hook = renderHook(() =>
    useSpeechInput({ purpose: "sentence", onSpoken, onNothingHeard, onUnavailable, ...overrides }),
  );
  return { ...hook, onSpoken, onNothingHeard, onUnavailable };
}

describe("useSpeechInput — live path", () => {
  it("opens a session, streams the microphone and delivers the agent's transcript by id", async () => {
    const { result, onSpoken } = setup();
    await act(async () => {
      await result.current.start();
    });

    expect(speechApi.openSession).toHaveBeenCalledWith({ purpose: "sentence", context: undefined });
    expect(sent()).toEqual([{ type: "start", take_id: expect.stringMatching(/^take_/) }]);
    expect(room.connect).toHaveBeenCalledWith("ws://livekit.test", "jwt");
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenCalledWith(true);
    expect(result.current.mode).toBe("realtime");
    expect(result.current.recording).toBe(true);
    expect(result.current.phase).toBe("listening");

    emit(message({ type: "vad", state: "speaking" }));
    expect(result.current.phase).toBe("speaking");
    emit(message({ type: "vad", state: "silence", speech_ms: 900 }));
    expect(result.current.phase).toBe("processing");
    emit(transcriptMessage("trn_1", "안녕하세요"));
    // The learner has not stopped: the take keeps listening for more.
    expect(onSpoken).not.toHaveBeenCalled();
    expect(result.current.phase).toBe("listening");

    act(() => result.current.stop());
    await waitFor(() => expect(onSpoken).toHaveBeenCalledTimes(1));
    expect(onSpoken).toHaveBeenCalledWith({
      transcript: {
        takeId: currentTake(),
        subject: undefined,
        transcriptIds: ["trn_1"],
        text: "안녕하세요",
        status: "ok",
        latencyMs: 1300,
        provider: "whisper_local",
        model: "large-v3-turbo",
      },
    });
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(result.current.recording).toBe(false));
    await waitFor(() => expect(result.current.phase).toBe("idle"));
    // No MediaRecorder was involved.
    expect(MockMediaRecorder.instances).toHaveLength(0);
  });

  it("a sentence spoken with a pause is one take with two transcripts, in order", async () => {
    const { result, onSpoken } = setup();
    await act(async () => {
      await result.current.start();
    });
    emit(message({ type: "vad", state: "speaking" }));
    emit(message({ type: "vad", state: "silence", speech_ms: 1200 }));
    emit(transcriptMessage("trn_a", "반가워요 같은 조니까 앞으로는", { latency_ms: 4000 }));
    emit(message({ type: "vad", state: "speaking" }));
    // Stopped while the second half is still being transcribed: the take waits for it.
    emit(message({ type: "vad", state: "silence", speech_ms: 900 }));
    act(() => result.current.stop());
    expect(onSpoken).not.toHaveBeenCalled();
    emit(transcriptMessage("trn_b", "말 편하게 해도 괜찮지?", { latency_ms: 5000 }));
    await waitFor(() => expect(onSpoken).toHaveBeenCalledTimes(1));
    const spoken = onSpoken.mock.calls[0][0].transcript;
    expect(spoken.transcriptIds).toEqual(["trn_a", "trn_b"]);
    expect(spoken.text).toBe("반가워요 같은 조니까 앞으로는 말 편하게 해도 괜찮지?");
    expect(spoken.latencyMs).toBe(5000);
  });

  it("ignores messages on other topics and reuses the room for the next take", async () => {
    const { result, onSpoken } = setup();
    await act(async () => {
      await result.current.start();
    });
    emit(transcriptMessage("x", "무시"), "other.topic");
    emit(transcriptMessage("trn_2", "네"));
    act(() => result.current.stop());
    await waitFor(() => expect(onSpoken).toHaveBeenCalledTimes(1));
    expect(onSpoken.mock.calls[0][0].transcript.transcriptIds).toEqual(["trn_2"]);

    await act(async () => {
      await result.current.start();
    });
    expect(speechApi.openSession).toHaveBeenCalledTimes(1);
    expect(room.connect).toHaveBeenCalledTimes(1);
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenCalledTimes(3); // on, off, on
  });

  it("a transcript the agent could not store is a failure to retry, not an answer", async () => {
    const onFailed = vi.fn();
    const { result, onSpoken, onNothingHeard } = setup({ onFailed });
    await act(async () => {
      await result.current.start();
    });
    emit(transcriptMessage(null, "안녕하세요"));
    act(() => result.current.stop());
    await waitFor(() => expect(onFailed).toHaveBeenCalledTimes(1));
    expect(onSpoken).not.toHaveBeenCalled();
    expect(onNothingHeard).not.toHaveBeenCalled();
    expect(result.current.recording).toBe(false);
  });

  it("stop() tells the agent on the tap, with the tail, and mutes the microphone after the tail", async () => {
    vi.useFakeTimers();
    const { result } = setup();
    await act(async () => {
      await result.current.start();
    });
    act(() => result.current.stop());
    const take = currentTake();
    // On the tap: the agent can start on a learner already done speaking,
    // and knows the microphone is open STOP_TAIL_MS longer.
    expect(sent()).toEqual([
      { type: "start", take_id: take },
      { type: "stop", take_id: take, tail_ms: STOP_TAIL_MS },
    ]);
    const options = room.localParticipant.publishData.mock.calls[1] as unknown as [Uint8Array, unknown];
    expect(options[1]).toEqual({ reliable: true, topic: "hangyul.speech" });
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STOP_TAIL_MS);
    });
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
    expect(sent()).toHaveLength(2); // told once
  });

  it("stop() with nothing heard ends the take as soon as the agent confirms nothing was in flight", async () => {
    vi.useFakeTimers();
    const { result, onSpoken, onNothingHeard } = setup();
    await act(async () => {
      await result.current.start();
    });
    act(() => result.current.stop());
    expect(result.current.phase).toBe("processing");
    expect(onNothingHeard).not.toHaveBeenCalled();
    emit(message({ type: "stopped", in_flight: 0 }));
    expect(onNothingHeard).toHaveBeenCalledTimes(1);
    expect(onSpoken).not.toHaveBeenCalled();
    expect(result.current.recording).toBe(false);
  });

  it("stop() with nothing heard and no reply from the agent reports silence after a short grace period", async () => {
    vi.useFakeTimers();
    const { result, onSpoken, onNothingHeard } = setup();
    await act(async () => {
      await result.current.start();
    });
    act(() => result.current.stop());
    expect(onNothingHeard).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STOP_TAIL_MS + STOP_GRACE_MS + 100);
    });
    expect(onNothingHeard).toHaveBeenCalledTimes(1);
    expect(onSpoken).not.toHaveBeenCalled();
    expect(result.current.recording).toBe(false);
  });

  it("stop() mid-utterance: the agent closes it on request and its transcript ends the take", async () => {
    vi.useFakeTimers();
    const { result, onSpoken, onNothingHeard } = setup();
    await act(async () => {
      await result.current.start();
    });
    emit(message({ type: "vad", state: "speaking" }));
    act(() => result.current.stop());
    // The agent ends the utterance at once (no 1.1 s pause), announces it and
    // confirms the stop while the transcript is still being made.
    emit(message({ type: "vad", state: "silence", speech_ms: 700 }));
    emit(message({ type: "stopped", in_flight: 1 }));
    expect(onSpoken).not.toHaveBeenCalled();
    expect(onNothingHeard).not.toHaveBeenCalled();
    emit(transcriptMessage("trn_cut", "합의됐습니다"));
    expect(onSpoken).toHaveBeenCalledTimes(1);
    expect(onSpoken.mock.calls[0][0].transcript.transcriptIds).toEqual(["trn_cut"]);
    expect(result.current.recording).toBe(false);
  });

  it("stop() after speech waits for the transcript, bounded", async () => {
    vi.useFakeTimers();
    const { result, onSpoken, onNothingHeard } = setup();
    await act(async () => {
      await result.current.start();
    });
    emit(message({ type: "vad", state: "speaking" }));
    act(() => result.current.stop());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(onNothingHeard).not.toHaveBeenCalled();
    emit(message({ type: "vad", state: "silence", speech_ms: 500 }));
    emit(transcriptMessage("trn_3", "네"));
    expect(onSpoken).toHaveBeenCalledTimes(1);

    // A stalled agent never leaves the screen hanging.
    await act(async () => {
      await result.current.start();
    });
    emit(message({ type: "vad", state: "speaking" }));
    act(() => result.current.stop());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STOP_TAIL_MS + TRANSCRIPT_WAIT_MS + 10);
    });
    expect(onNothingHeard).toHaveBeenCalledTimes(1);
  });

  it("a refused microphone is reported as unavailable", async () => {
    room.localParticipant.setMicrophoneEnabled.mockRejectedValueOnce(new Error("NotAllowedError"));
    const { result, onUnavailable } = setup();
    await act(async () => {
      await result.current.start();
    });
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(result.current.recording).toBe(false);
  });

  it("ends the session when the screen goes away", async () => {
    const { result, unmount } = setup();
    await act(async () => {
      await result.current.start();
    });
    unmount();
    expect(room.disconnect).toHaveBeenCalled();
    expect(speechApi.endSession).toHaveBeenCalledWith("spch_1");
  });
});

describe("useSpeechInput — recorded fallback", () => {
  it("records with MediaRecorder when the live path is off", async () => {
    speechApi.availability.mockResolvedValue({
      realtime_available: false,
      livekit_configured: false,
      agent_online: false,
    });
    const { result, onSpoken } = setup();
    await act(async () => {
      await result.current.start();
    });
    expect(speechApi.openSession).not.toHaveBeenCalled();
    expect(result.current.mode).toBe("upload");
    expect(MockMediaRecorder.instances).toHaveLength(1);
    expect(result.current.recording).toBe(true);

    act(() => result.current.stop());
    await waitFor(() => expect(onSpoken).toHaveBeenCalledTimes(1));
    const spoken = onSpoken.mock.calls[0][0];
    expect(spoken.audio).toBeInstanceOf(Blob);
    expect(spoken.take.filename).toBe("attempt.webm");
    expect(spoken.transcript).toBeUndefined();
  });

  it("falls back to recording when the session cannot be opened, and stays there", async () => {
    speechApi.openSession.mockRejectedValue(new Error("503"));
    const { result, onSpoken } = setup();
    await act(async () => {
      await result.current.start();
    });
    expect(result.current.mode).toBe("upload");
    expect(MockMediaRecorder.instances).toHaveLength(1);
    act(() => result.current.stop());
    await waitFor(() => expect(onSpoken).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.start();
    });
    expect(speechApi.availability).toHaveBeenCalledTimes(1);
    expect(MockMediaRecorder.instances).toHaveLength(2);
  });

  it("falls back to recording when the WebRTC connection fails", async () => {
    room.connect.mockRejectedValueOnce(new Error("ice failed"));
    const { result } = setup();
    await act(async () => {
      await result.current.start();
    });
    expect(result.current.mode).toBe("upload");
    expect(speechApi.endSession).toHaveBeenCalledWith("spch_1");
  });
});

describe("useSpeechInput — starting a take", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  const starts = () => sent().filter((m) => m.type === "start");
  const micOpened = () => room.localParticipant.setMicrophoneEnabled.mock.calls.some(([on]) => on === true);

  it("the agent not in the room yet: the start is resent until it is acknowledged, and only then is the take live", async () => {
    agent.acks = false; // a fresh session: the agent has not joined yet
    const { result, onSpoken } = setup();
    let started!: Promise<void>;
    await act(async () => {
      started = result.current.start({ subject: "sen_1" });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(starts()).toHaveLength(1);
    // Not live: the microphone stays shut and the screen does not say recording.
    expect(micOpened()).toBe(false);
    expect(result.current.recording).toBe(false);
    expect(result.current.phase).toBe("connecting");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(START_RESEND_MS * 2);
    });
    expect(starts()).toHaveLength(3);
    expect(micOpened()).toBe(false);

    agent.acks = true; // the agent is in: the next resend reaches it
    await act(async () => {
      await vi.advanceTimersByTimeAsync(START_RESEND_MS);
      await started;
    });
    // One take, named the same in every resend.
    expect(new Set(starts().map((m) => m.take_id)).size).toBe(1);
    expect(starts()[0]).toEqual({ type: "start", take_id: currentTake(), subject: "sen_1" });
    expect(micOpened()).toBe(true);
    expect(result.current.recording).toBe(true);
    expect(result.current.phase).toBe("listening");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(START_RESEND_MS * 3);
    });
    expect(starts()).toHaveLength(4); // no resend once acknowledged

    // The take is the agent's: its transcript is delivered, nothing refused.
    emit(transcriptMessage("trn_1", "안녕하세요"));
    act(() => result.current.stop());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STOP_TAIL_MS);
    });
    expect(onSpoken).toHaveBeenCalledTimes(1);
    expect(onSpoken.mock.calls[0][0].transcript).toMatchObject({ subject: "sen_1", transcriptIds: ["trn_1"] });
  });

  it("a start lost on the way is resent, and the acknowledgement opens the microphone", async () => {
    // The first publish never reaches the agent; the room itself is fine.
    room.localParticipant.publishData.mockImplementationOnce(async () => undefined);
    const { result } = setup();
    let started!: Promise<void>;
    await act(async () => {
      started = result.current.start();
      await vi.advanceTimersByTimeAsync(START_RESEND_MS - 1);
    });
    expect(micOpened()).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
      await started;
    });
    expect(starts()).toHaveLength(2);
    expect(micOpened()).toBe(true);
    expect(result.current.phase).toBe("listening");
  });

  it("no acknowledgement in time: the take is recorded and uploaded instead, never refused", async () => {
    agent.acks = false;
    const onFailed = vi.fn();
    const { result, onSpoken } = setup({ onFailed });
    let started!: Promise<void>;
    await act(async () => {
      started = result.current.start({ subject: "sen_1" });
      await vi.advanceTimersByTimeAsync(START_ACK_MS);
      await started;
    });
    const take = currentTake();
    expect(sent().filter((m) => m.type !== "start")).toEqual([{ type: "cancel", take_id: take }]);
    expect(micOpened()).toBe(false);
    expect(speechApi.endSession).toHaveBeenCalledWith("spch_1");
    expect(result.current.mode).toBe("upload");
    expect(result.current.recording).toBe(true);
    expect(MockMediaRecorder.instances).toHaveLength(1);

    act(() => result.current.stop());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STOP_TAIL_MS);
    });
    expect(onSpoken).toHaveBeenCalledTimes(1);
    expect(onSpoken.mock.calls[0][0].audio).toBeInstanceOf(Blob);
    expect(onFailed).not.toHaveBeenCalled();
    expect(sent().some((m) => m.type === "stop")).toBe(false);
  });

  it("the first take waits for the agent to subscribe to the new microphone before it is recording", async () => {
    agent.subscribes = false;
    const { result } = setup();
    let started!: Promise<void>;
    await act(async () => {
      started = result.current.start();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(micOpened()).toBe(true);
    expect(result.current.recording).toBe(false);
    await act(async () => {
      room.emit("localTrackSubscribed");
      await started;
    });
    expect(result.current.recording).toBe(true);

    // Later takes reuse the published microphone: no wait.
    act(() => result.current.cancel());
    await act(async () => {
      await result.current.start();
    });
    expect(result.current.recording).toBe(true);
  });

  it("a subscription that never shows does not hold the take up for long", async () => {
    agent.subscribes = false;
    const { result } = setup();
    let started!: Promise<void>;
    await act(async () => {
      started = result.current.start();
      await vi.advanceTimersByTimeAsync(MIC_SUBSCRIBE_MS);
      await started;
    });
    expect(result.current.recording).toBe(true);
  });

  it("stopped before the take was live, it is dropped: nothing is sent as a stop", async () => {
    agent.acks = false;
    const { result, onSpoken, onNothingHeard } = setup();
    await act(async () => {
      void result.current.start();
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() => result.current.stop());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(START_ACK_MS);
    });
    expect(sent().filter((m) => m.type !== "start")).toEqual([{ type: "cancel", take_id: currentTake() }]);
    expect(starts()).toHaveLength(1); // the resends stopped with it
    expect(micOpened()).toBe(false);
    expect(onSpoken).not.toHaveBeenCalled();
    expect(onNothingHeard).not.toHaveBeenCalled();
    expect(result.current.phase).toBe("idle");
  });
});

describe("useSpeechInput — a take dropped as the microphone opens", () => {
  it("does not leave the microphone on", async () => {
    let opened = () => {};
    room.localParticipant.setMicrophoneEnabled.mockImplementation(async (on: boolean) => {
      // The take's unmute is still with the browser when the learner cancels.
      if (on) await new Promise<void>((resolve) => (opened = resolve));
    });
    const { result } = setup();
    await act(async () => {
      void result.current.start();
      await waitFor(() => expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenCalledWith(true));
    });
    act(() => result.current.cancel());
    await act(async () => {
      opened();
      await Promise.resolve();
    });
    const calls = room.localParticipant.setMicrophoneEnabled.mock.calls.map(([on]) => on);
    expect(calls[calls.length - 1]).toBe(false);
    expect(calls.filter((on) => !on)).toHaveLength(2); // the cancel's mute lost the race; this one ends off
  });
});

describe("useSpeechInput — warming up", () => {
  /** The microphone's capture, stopped after warming publishes it. */
  const capture = { stop: vi.fn() };
  const mic = () => room.localParticipant.setMicrophoneEnabled.mock.calls.map(([on]) => on);
  function permission(state: PermissionState | null) {
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: state === null ? undefined : { query: vi.fn(async () => ({ state })) },
    });
  }

  beforeEach(() => {
    capture.stop.mockClear();
    room.localParticipant.setMicrophoneEnabled.mockImplementation(async (on: boolean) => {
      await defaultMic(on);
      return { track: { mediaStreamTrack: capture } } as never;
    });
    permission(null);
  });
  afterEach(() => permission(null));

  async function warmed(overrides: Partial<Parameters<typeof setup>[0]> = {}) {
    const hook = setup({ warm: true, ...overrides });
    // Microtasks only: the warm-up must not need any time to pass.
    await act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
    expect(room.connect).toHaveBeenCalled();
    return hook;
  }

  it("joins the room at mount, before any tap, and never touches the microphone without permission", async () => {
    permission("prompt");
    await warmed();
    expect(speechApi.openSession).toHaveBeenCalledTimes(1);
    expect(room.connect).toHaveBeenCalledWith("ws://livekit.test", "jwt");
    // No prompt of its own: nothing asks for the microphone before a tap.
    expect(mic()).toEqual([]);
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  });

  it("an unknown permission (no Permissions API) is not a grant", async () => {
    await warmed();
    expect(mic()).toEqual([]);
  });

  it("the first tap only waits for the take's start round trip: no second session, no new connection", async () => {
    vi.useFakeTimers();
    permission("prompt");
    const { result } = await warmed();
    await act(async () => {
      await result.current.start({ subject: "sen_1" });
    });
    expect(result.current.phase).toBe("listening");
    expect(speechApi.openSession).toHaveBeenCalledTimes(1);
    expect(room.connect).toHaveBeenCalledTimes(1);
  });

  it("with the microphone already granted, publishes it muted with its capture stopped, so the first take is live at once", async () => {
    vi.useFakeTimers();
    permission("granted");
    agent.subscribes = true;
    const { result } = await warmed();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mic()).toEqual([true, false]);
    expect(capture.stop).toHaveBeenCalledTimes(1);

    // The agent subscribed while warming: the take does not wait for it
    // (no MIC_SUBSCRIBE_MS timer runs — the start's round trip is all).
    agent.subscribes = false;
    await act(async () => {
      await result.current.start({ subject: "sen_1" });
    });
    expect(result.current.recording).toBe(true);
    expect(mic()).toEqual([true, false, true]);
  });

  it("a tap during the warm-up shares its session and is never muted by it", async () => {
    permission("granted");
    const { result } = setup({ warm: true });
    await act(async () => {
      await result.current.start();
    });
    expect(speechApi.openSession).toHaveBeenCalledTimes(1);
    expect(mic()).toEqual([true, false, true]);
    expect(result.current.recording).toBe(true);
  });

  it("is not warmed unless asked: nothing is opened before the first tap", async () => {
    setup();
    await act(async () => {
      await Promise.resolve();
    });
    expect(speechApi.availability).not.toHaveBeenCalled();
    expect(speechApi.openSession).not.toHaveBeenCalled();
  });

  it("a take cancelled while connecting leaves the session on the idle clock", async () => {
    vi.useFakeTimers();
    const { result } = await warmed();
    await act(async () => {
      void result.current.start();
      result.current.cancel();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(speechApi.endSession).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_CLOSE_MS);
    });
    expect(speechApi.endSession).toHaveBeenCalledWith("spch_1");
  });

  it("lets an unused warmed session go after a while; the next tap opens a new one", async () => {
    vi.useFakeTimers();
    const { result } = await warmed();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_CLOSE_MS - 1);
    });
    expect(speechApi.endSession).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(speechApi.endSession).toHaveBeenCalledWith("spch_1");
    expect(room.disconnect).toHaveBeenCalled();

    await act(async () => {
      await result.current.start();
    });
    expect(speechApi.openSession).toHaveBeenCalledTimes(2);
    expect(result.current.recording).toBe(true);
  });

  it("a take keeps the session from going idle, and the idle wait starts again after it", async () => {
    vi.useFakeTimers();
    const { result } = await warmed();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_CLOSE_MS - 1000);
      await result.current.start();
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(speechApi.endSession).not.toHaveBeenCalled();
    act(() => result.current.cancel());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_CLOSE_MS);
    });
    expect(speechApi.endSession).toHaveBeenCalledTimes(1);
  });

  it("leaving ends a warmed session", async () => {
    const { unmount } = await warmed();
    unmount();
    expect(speechApi.endSession).toHaveBeenCalledWith("spch_1");
  });
});

describe("useSpeechInput — the stop tap", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("a live take leaves recording on the tap, keeps the tail, and processes until the transcript", async () => {
    const { result, onSpoken } = setup();
    await act(async () => {
      await result.current.start();
    });
    emit(message({ type: "vad", state: "speaking" }));
    expect(result.current.recording).toBe(true);
    expect(result.current.processing).toBe(false);

    // Synchronous: the screen is out of recording in the tap's own render.
    act(() => result.current.stop());
    expect(result.current.recording).toBe(false);
    expect(result.current.processing).toBe(true);
    expect(result.current.phase).toBe("processing");
    // The tail: the microphone still captures the last syllable; the agent
    // was told on the tap, and how long the tail is.
    expect(sent().map((m) => m.type)).toEqual(["start", "stop"]);
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
    // What the agent still hears in the tail does not bring "recording" back.
    emit(message({ type: "vad", state: "silence", speech_ms: 900 }));
    expect(result.current.recording).toBe(false);
    expect(result.current.phase).toBe("processing");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(STOP_TAIL_MS);
    });
    expect(sent().map((m) => m.type)).toEqual(["start", "stop"]);
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
    emit(message({ type: "stopped", in_flight: 1 }));
    // Still processing until the transcript of what was heard is in.
    expect(result.current.processing).toBe(true);
    expect(onSpoken).not.toHaveBeenCalled();

    emit(transcriptMessage("trn_1", "안녕하세요"));
    expect(onSpoken).toHaveBeenCalledTimes(1);
    expect(result.current.processing).toBe(false);
    expect(result.current.recording).toBe(false);
    expect(result.current.phase).toBe("idle");
  });

  it("a double tap stops the take once, starts nothing, and delivers it once", async () => {
    const { result, onSpoken } = setup();
    await act(async () => {
      await result.current.start({ subject: "sen_1" });
    });
    emit(transcriptMessage("trn_1", "네"));
    act(() => result.current.stop());
    act(() => result.current.stop());
    // The busy button tapped again: no new take while this one is processing.
    await act(async () => {
      await result.current.start({ subject: "sen_1" });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STOP_TAIL_MS);
    });
    act(() => result.current.stop());
    expect(sent().map((m) => m.type)).toEqual(["start", "stop"]);
    expect(onSpoken).toHaveBeenCalledTimes(1);
    expect(onSpoken.mock.calls[0][0].transcript.transcriptIds).toEqual(["trn_1"]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TRANSCRIPT_WAIT_MS + STOP_GRACE_MS);
    });
    expect(onSpoken).toHaveBeenCalledTimes(1);
  });

  it("a cancel during the tail drops the take: nothing is delivered", async () => {
    const { result, onSpoken, onNothingHeard } = setup();
    await act(async () => {
      await result.current.start();
    });
    emit(transcriptMessage("trn_1", "네"));
    act(() => result.current.stop());
    act(() => result.current.cancel());
    expect(result.current.processing).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STOP_TAIL_MS + TRANSCRIPT_WAIT_MS);
    });
    // The stop went on the tap; the cancel drops the take after it.
    expect(sent().map((m) => m.type)).toEqual(["start", "stop", "cancel"]);
    expect(onSpoken).not.toHaveBeenCalled();
    expect(onNothingHeard).not.toHaveBeenCalled();
  });

  it("a recorded take leaves recording on the tap and is delivered, final data included, after the tail", async () => {
    speechApi.availability.mockResolvedValue({
      realtime_available: false,
      livekit_configured: false,
      agent_online: false,
    });
    const { result, onSpoken } = setup();
    await act(async () => {
      await result.current.start();
    });
    act(() => result.current.stop());
    expect(result.current.recording).toBe(false);
    expect(result.current.processing).toBe(true);
    // Tapped again while it finishes: still the one take, the one recorder.
    await act(async () => {
      await result.current.start();
    });
    expect(MockMediaRecorder.instances).toHaveLength(1);
    expect(MockMediaRecorder.instances[0].state).toBe("recording"); // the tail
    expect(onSpoken).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(STOP_TAIL_MS);
    });
    expect(onSpoken).toHaveBeenCalledTimes(1);
    expect((onSpoken.mock.calls[0][0].audio as Blob).size).toBe("audio".length);
    expect(result.current.processing).toBe(false);
  });
});

describe("useSpeechInput — takes in one session", () => {
  async function started(result: { current: ReturnType<typeof useSpeechInput> }, subject?: string) {
    await act(async () => {
      await result.current.start(subject ? { subject } : undefined);
    });
    return currentTake();
  }

  it("names the take and its sentence before the microphone opens", async () => {
    const order: string[] = [];
    room.localParticipant.publishData.mockImplementation(async (payload: Uint8Array) => {
      order.push("publish");
      await defaultPublish(payload);
    });
    room.localParticipant.setMicrophoneEnabled.mockImplementation(async (on: boolean) => {
      order.push(on ? "mic on" : "mic off");
      await defaultMic(on);
    });
    const { result } = setup();
    const take = await started(result, "sen_1");
    expect(sent()[0]).toEqual({ type: "start", take_id: take, subject: "sen_1" });
    expect(order).toEqual(["publish", "mic on"]);
  });

  it("every retry of a sentence is a new take, in the same room", async () => {
    const { result, onSpoken } = setup();
    const first = await started(result, "sen_1");
    emit(transcriptMessage("trn_1", "안녕"));
    act(() => result.current.stop());
    await waitFor(() => expect(onSpoken).toHaveBeenCalledTimes(1));
    const second = await started(result, "sen_1");
    expect(second).not.toBe(first);
    expect(speechApi.openSession).toHaveBeenCalledTimes(1);
    emit(transcriptMessage("trn_2", "안녕하세요"));
    act(() => result.current.stop());
    await waitFor(() => expect(onSpoken).toHaveBeenCalledTimes(2));
    expect(onSpoken.mock.calls[1][0].transcript).toMatchObject({
      takeId: second,
      subject: "sen_1",
      transcriptIds: ["trn_2"],
    });
  });

  it("a late transcript of a dropped take never lands in the next sentence's take", async () => {
    const { result, onSpoken, onNothingHeard } = setup();
    const dropped = await started(result, "sen_1");
    emit(message({ type: "vad", state: "speaking" }));
    act(() => result.current.cancel());
    expect(sent()[1]).toEqual({ type: "cancel", take_id: dropped });
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
    expect(result.current.recording).toBe(false);

    const next = await started(result, "sen_2");
    // The old take's events arrive late, out of order with the new take's.
    emit(message({ take_id: dropped, type: "vad", state: "silence" }));
    emit(transcriptMessage("trn_old", "안녕하세요", { take_id: dropped }));
    emit(transcriptMessage("trn_new", "감사합니다"));
    act(() => result.current.stop());
    await waitFor(() => expect(onSpoken).toHaveBeenCalledTimes(1));
    expect(onSpoken.mock.calls[0][0].transcript).toMatchObject({
      takeId: next,
      subject: "sen_2",
      transcriptIds: ["trn_new"],
    });
    expect(onNothingHeard).not.toHaveBeenCalled();
    expect(speechApi.openSession).toHaveBeenCalledTimes(1);
  });

  it("a replayed transcript is one utterance, not two", async () => {
    const { result, onSpoken } = setup();
    await started(result);
    emit(message({ type: "vad", state: "speaking" }));
    emit(message({ type: "vad", state: "silence" }));
    const once = transcriptMessage("trn_1", "네", { utterance_id: "u-1" });
    emit(once);
    emit(once);
    act(() => result.current.stop());
    await waitFor(() => expect(onSpoken).toHaveBeenCalledTimes(1));
    expect(onSpoken.mock.calls[0][0].transcript.transcriptIds).toEqual(["trn_1"]);
  });

  it("messages about no take, or another, are ignored", async () => {
    const { result, onSpoken } = setup();
    await started(result);
    emit(message({ take_id: null, type: "vad", state: "speaking" }));
    expect(result.current.phase).toBe("listening");
    emit(message({ take_id: "take_someone_else", type: "stopped", in_flight: 0 }));
    expect(result.current.recording).toBe(true);
    expect(onSpoken).not.toHaveBeenCalled();
  });

  it("a take the agent stopped itself (too long) ends like a stop", async () => {
    const { result, onSpoken } = setup();
    await started(result);
    emit(transcriptMessage("trn_1", "네"));
    emit(message({ type: "stopped", in_flight: 0, reason: "timeout" }));
    await waitFor(() => expect(onSpoken).toHaveBeenCalledTimes(1));
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(result.current.recording).toBe(false));
  });

  it("a take the agent stopped itself with speech in flight still ends, bounded, when the transcript stalls", async () => {
    vi.useFakeTimers();
    const { result, onSpoken, onNothingHeard } = setup();
    await started(result);
    emit(message({ type: "vad", state: "speaking" }));
    emit(message({ type: "vad", state: "silence", speech_ms: 800 }));
    emit(message({ type: "stopped", in_flight: 1, reason: "timeout" }));
    expect(result.current.processing).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TRANSCRIPT_WAIT_MS + 100);
    });
    expect(onNothingHeard).toHaveBeenCalledTimes(1);
    expect(onSpoken).not.toHaveBeenCalled();
    expect(result.current.processing).toBe(false);
  });

  it("a stop confirmed before the tail runs out still bounds the wait for a stalled transcript", async () => {
    vi.useFakeTimers();
    const { result, onNothingHeard } = setup();
    await started(result);
    emit(message({ type: "vad", state: "speaking" }));
    act(() => result.current.stop());
    emit(message({ type: "vad", state: "silence", speech_ms: 800 }));
    emit(message({ type: "stopped", in_flight: 1 }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STOP_TAIL_MS + TRANSCRIPT_WAIT_MS + 100);
    });
    expect(onNothingHeard).toHaveBeenCalledTimes(1);
    expect(result.current.processing).toBe(false);
  });

  it("a take the agent never saw start is a failure to retry", async () => {
    const onFailed = vi.fn();
    const { result, onNothingHeard } = setup({ onFailed });
    await started(result);
    emit(message({ type: "error", code: "unknown_take" }));
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(onNothingHeard).not.toHaveBeenCalled();
    expect(result.current.recording).toBe(false);
  });

  it("each take reports to the handlers it was started with", async () => {
    const { result, onSpoken } = setup();
    const mine = vi.fn();
    await act(async () => {
      await result.current.start({ subject: "sen_9", handlers: { onSpoken: mine } });
    });
    emit(transcriptMessage("trn_9", "네"));
    act(() => result.current.stop());
    await waitFor(() => expect(mine).toHaveBeenCalledTimes(1));
    expect(onSpoken).not.toHaveBeenCalled();
  });

  it("a take dropped while connecting and the next one share one session", async () => {
    let release = () => {};
    speechApi.openSession.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(OPENED);
        }),
    );
    const { result } = setup();
    let first!: Promise<void>;
    act(() => {
      first = result.current.start({ subject: "sen_1" });
    });
    await waitFor(() => expect(speechApi.openSession).toHaveBeenCalledTimes(1));
    act(() => result.current.cancel());
    let second!: Promise<void>;
    act(() => {
      second = result.current.start({ subject: "sen_2" });
    });
    await act(async () => {
      release();
      await Promise.all([first, second]);
    });
    expect(speechApi.openSession).toHaveBeenCalledTimes(1);
    expect(sent().filter((m) => m.type === "start")).toEqual([
      { type: "start", take_id: expect.any(String), subject: "sen_2" },
    ]);
    expect(result.current.recording).toBe(true);
  });

  it("a dropped connection ends the take and the next take re-joins the same session", async () => {
    const { result, onSpoken } = setup();
    await started(result);
    emit(transcriptMessage("trn_1", "안녕"));
    act(() => {
      room.state = "disconnected";
      room.emit("disconnected");
    });
    // Ended with what it had.
    await waitFor(() => expect(onSpoken).toHaveBeenCalledTimes(1));
    expect(speechApi.endSession).not.toHaveBeenCalled();

    await started(result);
    expect(room.connect).toHaveBeenCalledTimes(2);
    expect(room.connect).toHaveBeenLastCalledWith("ws://livekit.test", "jwt");
    expect(speechApi.openSession).toHaveBeenCalledTimes(1);
    expect(result.current.mode).toBe("realtime");
  });

  it("a re-joined room the agent has left is replaced by a new session", async () => {
    const { result } = setup();
    await started(result);
    act(() => {
      room.state = "disconnected";
      room.emit("disconnected");
    });
    room.remoteParticipants = new Map();
    speechApi.openSession.mockResolvedValueOnce({ ...OPENED, session_id: "spch_2", token: "jwt-2" });
    await started(result);
    expect(speechApi.endSession).toHaveBeenCalledWith("spch_1");
    expect(speechApi.openSession).toHaveBeenCalledTimes(2);
    expect(room.connect).toHaveBeenLastCalledWith("ws://livekit.test", "jwt-2");
  });

  it("leaving mid-take drops the take with the agent and ends the session", async () => {
    const { result, unmount, onSpoken } = setup();
    const take = await started(result);
    unmount();
    expect(sent()).toContainEqual({ type: "cancel", take_id: take });
    expect(speechApi.endSession).toHaveBeenCalledWith("spch_1");
    expect(onSpoken).not.toHaveBeenCalled();
  });
});

describe("useSpeechInput — cancelling a recorded take", () => {
  it("drops the recording instead of delivering it", async () => {
    speechApi.availability.mockResolvedValue({
      realtime_available: false,
      livekit_configured: false,
      agent_online: false,
    });
    const { result, onSpoken } = setup();
    await act(async () => {
      await result.current.start();
    });
    act(() => result.current.cancel());
    expect(result.current.recording).toBe(false);
    MockMediaRecorder.instances[0].stop();
    expect(onSpoken).not.toHaveBeenCalled();
  });
});
