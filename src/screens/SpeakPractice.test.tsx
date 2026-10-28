/**
 * LLRN-5: the speaking practice is one speech session for all its sentences —
 * moving between sentences re-uses the LiveKit room and only starts a new
 * take, named for the sentence on screen; the take it leaves is cancelled.
 * The real speech hook runs here against a stand-in room.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const { api, room, RoomEvent } = vi.hoisted(() => {
  const handlers: Record<string, ((...args: unknown[]) => void)[]> = {};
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
      setMicrophoneEnabled: vi.fn(async () => undefined),
      publishData: vi.fn(async () => undefined),
    },
    emit(event: string, ...args: unknown[]) {
      for (const handler of handlers[event] ?? []) handler(...args);
    },
  };
  return {
    room,
    RoomEvent: { DataReceived: "dataReceived", Disconnected: "disconnected" },
    api: {
      lecture: vi.fn(),
      speakPractice: vi.fn(),
      recordActivity: vi.fn(),
      checkpointInteraction: vi.fn(),
      speechAttempt: vi.fn(),
      availability: vi.fn(),
      openSession: vi.fn(),
      endSession: vi.fn(async () => undefined),
    },
  };
});
// Signed in, the profile not loaded yet: access is left to the server.
vi.mock("../hooks/auth", () => ({ useAuth: () => ({ me: null }) }));
vi.mock("../api/endpoints", () => ({
  learnApi: {
    lecture: api.lecture,
    speakPractice: api.speakPractice,
    recordActivity: api.recordActivity,
    checkpointInteraction: api.checkpointInteraction,
  },
  sentenceApi: {
    speechAttempt: api.speechAttempt,
    audio: vi.fn(),
    bookmark: vi.fn(),
    unbookmark: vi.fn(),
  },
  speechApi: { availability: api.availability, openSession: api.openSession, endSession: api.endSession },
  aiApi: {},
  studyApi: {},
}));
vi.mock("livekit-client", () => ({
  Room: vi.fn(function Room() {
    return room;
  }),
  RoomEvent,
}));
vi.mock("../hooks/toast", () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn(), show: vi.fn() }) }));

import { InLanguage } from "../test/InLanguage";
import { SpeakPractice } from "./SpeakPractice";

const sentence = (id: string, korean: string) => ({ sentence_id: id, korean, translation: `${korean} (en)`, level: 1 });

function sent(): Record<string, unknown>[] {
  return room.localParticipant.publishData.mock.calls.map(
    (call) => JSON.parse(new TextDecoder().decode((call as unknown as [Uint8Array])[0])) as Record<string, unknown>,
  );
}

function agentSays(body: Record<string, unknown>) {
  act(() =>
    room.emit("dataReceived", new TextEncoder().encode(JSON.stringify(body)), undefined, undefined, "hangyul.speech"),
  );
}

function renderPractice() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <InLanguage language="ko">
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/lectures/L1/speak"]}>
          <Routes>
            <Route path="/lectures/:lectureId/speak" element={<SpeakPractice />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </InLanguage>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  room.state = "disconnected";
  for (const key of Object.keys(room.handlers)) delete room.handlers[key];
  api.recordActivity.mockResolvedValue({});
  api.lecture.mockResolvedValue({ lecture_id: "L1", title: "강의 L1", kind: "video", access: "free" });
  api.speakPractice.mockResolvedValue({
    lecture_id: "L1",
    items: [
      { checkpoint_id: "c1", at_second: 10, sentence_id: "s1" },
      { checkpoint_id: "c2", at_second: 20, sentence_id: "s2" },
    ],
  });
  // The full sentence comes from the checkpoint, never GET /sentences/{id}.
  api.checkpointInteraction.mockImplementation((_lecture: string, checkpoint: string) =>
    Promise.resolve({
      checkpoint_id: checkpoint,
      interaction_type: "speaking_exercise",
      sentence: checkpoint === "c1" ? sentence("s1", "반갑습니다") : sentence("s2", "감사합니다"),
      question: null,
    }),
  );
  api.availability.mockResolvedValue({ realtime_available: true, livekit_configured: true, agent_online: true });
  api.openSession.mockResolvedValue({
    session_id: "spch_1",
    room: "speech-spch_1",
    url: "ws://livekit.test",
    token: "jwt",
    identity: "user_1",
    data_topic: "hangyul.speech",
    expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    provider: { provider: "whisper_local" },
    agent_online: true,
    protocol: 2,
  });
});

describe("SpeakPractice — one speech session", () => {
  it("keeps one room across sentences and starts a take per sentence, dropping the one it leaves", async () => {
    const view = renderPractice();
    expect(await screen.findByText("반갑습니다")).toBeInTheDocument();
    await waitFor(() => expect(sent().filter((m) => m.type === "start")).toHaveLength(1));
    const first = sent()[0];
    expect(first).toMatchObject({ type: "start", subject: "s1" });

    fireEvent.click(screen.getByRole("button", { name: "다음 문장" }));
    expect(await screen.findByText("감사합니다")).toBeInTheDocument();
    await waitFor(() => expect(sent().filter((m) => m.type === "start")).toHaveLength(2));

    const starts = sent().filter((m) => m.type === "start");
    expect(starts[1]).toMatchObject({ subject: "s2" });
    expect(starts[1].take_id).not.toBe(first.take_id);
    expect(sent()).toContainEqual({ type: "cancel", take_id: first.take_id });
    expect(api.openSession).toHaveBeenCalledTimes(1);
    expect(room.connect).toHaveBeenCalledTimes(1);
    expect(api.endSession).not.toHaveBeenCalled();

    // A late transcript of the first sentence's take is not graded as the second.
    agentSays({
      type: "transcript",
      take_id: first.take_id,
      utterance_id: "u-late",
      transcript_id: "trn_late",
      seq: 1,
      delivered: true,
      text: "반갑습니다",
      status: "ok",
      error: null,
      provider: "whisper_local",
      model: "large-v3-turbo",
      confidence: 0.9,
      latency_ms: 900,
      audio_duration_ms: 900,
      speech_ms: 800,
    });
    agentSays({ type: "stopped", take_id: first.take_id, in_flight: 0 });
    expect(api.speechAttempt).not.toHaveBeenCalled();

    // Leaving the practice ends the one session.
    view.unmount();
    expect(api.endSession).toHaveBeenCalledTimes(1);
    expect(api.endSession).toHaveBeenCalledWith("spch_1");
  });

  it("grades a take as the sentence it was started for", async () => {
    api.speechAttempt.mockResolvedValue({ correct: true });
    renderPractice();
    expect(await screen.findByText("반갑습니다")).toBeInTheDocument();
    await waitFor(() => expect(sent().filter((m) => m.type === "start")).toHaveLength(1));
    const take = String(sent()[0].take_id);
    agentSays({ type: "vad", take_id: take, state: "speaking" });
    agentSays({ type: "vad", take_id: take, state: "silence" });
    agentSays({
      type: "transcript",
      take_id: take,
      utterance_id: "u1",
      transcript_id: "trn_1",
      seq: 1,
      delivered: true,
      text: "반갑습니다",
      status: "ok",
      error: null,
      provider: "whisper_local",
      model: "large-v3-turbo",
      confidence: 0.9,
      latency_ms: 900,
      audio_duration_ms: 900,
      speech_ms: 800,
    });
    agentSays({ type: "stopped", take_id: take, in_flight: 0, reason: "timeout" });
    await waitFor(() => expect(api.speechAttempt).toHaveBeenCalledTimes(1));
    expect(api.speechAttempt).toHaveBeenCalledWith(
      "s1",
      expect.objectContaining({ takeId: take, subject: "s1", transcriptIds: ["trn_1"] }),
      undefined,
      "lecture",
    );
    expect(await screen.findByText("완벽해요!")).toBeInTheDocument();
  });
});
