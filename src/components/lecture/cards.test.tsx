import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

type Handlers = {
  onSpoken: (spoken: {
    audio?: Blob;
    take?: { filename: string; durationMs: number };
    transcript?: {
      takeId: string;
      transcriptIds: string[];
      text: string;
      status: string;
      latencyMs: number;
      provider: string;
    };
  }) => Promise<void> | void;
  onNothingHeard?: () => void;
  onUnavailable: () => void;
};

const { attempt, speechAttempt, recorder } = vi.hoisted(() => ({
  attempt: vi.fn(),
  speechAttempt: vi.fn(),
  recorder: {
    start: vi.fn<(take?: { subject?: string; handlers?: Handlers }) => Promise<void>>(() => Promise.resolve()),
    stop: vi.fn(),
    cancel: vi.fn(),
    recording: false,
    processing: false,
    phase: "idle" as const,
    mode: "upload" as const,
    /** The handlers of the take started last. */
    take(): Handlers {
      const calls = recorder.start.mock.calls;
      return calls[calls.length - 1][0]!.handlers!;
    },
  },
}));
vi.mock("../../api/endpoints", () => ({
  quizApi: { attempt, bookmark: vi.fn(), unbookmark: vi.fn(), audio: vi.fn() },
  sentenceApi: { speechAttempt, audio: vi.fn(), bookmark: vi.fn(), unbookmark: vi.fn() },
}));
vi.mock("../../hooks/toast", () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn() }) }));

import { sentenceApi } from "../../api/endpoints";
import { InLanguage } from "../../test/InLanguage";
import { ApiError } from "../../lib/http";
import { QuestionCard } from "./QuestionCard";
import { SpeakingCard } from "./SpeakingCard";
import type { SpeechInput } from "../../hooks/useSpeechInput";
import type { Quiz, Sentence } from "../../lib/types";

const QUIZ = {
  quiz_id: "q1",
  prompt: "어제 충분히 휴식을 취한 ( ) 오늘 하루도 힘차게 시작할 수 있었다.",
  answer: {
    format: "single_choice",
    choices: [
      { key: "1", text: "덕분에" },
      { key: "2", text: "동안" },
    ],
  },
} as unknown as Quiz;

const SENTENCE = {
  sentence_id: "s1",
  korean: "반갑습니다",
  romanization: "bangapseumnida",
  translation: "Nice to meet you.",
  level: 1,
} as Sentence;

const ko = (ui: React.ReactNode) => render(<InLanguage language="ko">{ui}</InLanguage>);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("QuestionCard", () => {
  it("keeps the learner on a wrong answer until they pick another and get it right", async () => {
    const onDone = vi.fn();
    attempt
      .mockResolvedValueOnce({ attempt_id: "a1", correct: false })
      .mockResolvedValueOnce({ attempt_id: "a2", correct: true });
    ko(<QuestionCard quiz={QUIZ} source="lecture" onDone={onDone} />);

    fireEvent.click(screen.getByRole("radio", { name: /동안/ }));
    fireEvent.click(screen.getByRole("button", { name: "제출" }));
    expect(await screen.findByText("다시 풀어보세요")).toBeInTheDocument();
    expect(attempt).toHaveBeenCalledWith("q1", {
      answer: "2",
      source: "lecture",
      client_request_id: expect.any(String),
    });
    // COU-013: the rejected pick cannot be resubmitted.
    expect(screen.getByRole("button", { name: "제출" })).toBeDisabled();

    fireEvent.click(screen.getByRole("radio", { name: /덕분에/ }));
    fireEvent.click(screen.getByRole("button", { name: "제출" }));
    fireEvent.click(await screen.findByRole("button", { name: "다음" }));
    expect(screen.getByText("정답이에요!")).toBeInTheDocument();
    expect(onDone).toHaveBeenCalledWith(false);
    // Each new answer is its own submission (a fresh idempotency key).
    const keys = attempt.mock.calls.map((c) => (c[1] as { client_request_id: string }).client_request_id);
    expect(new Set(keys).size).toBe(2);
  });

  it("resends a failed submission under the same key, and sends the practice set id", async () => {
    attempt.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ attempt_id: "a1", correct: true });
    ko(<QuestionCard quiz={QUIZ} source="custom" learningSessionId="set-1" onDone={vi.fn()} />);

    fireEvent.click(screen.getByRole("radio", { name: /덕분에/ }));
    fireEvent.click(screen.getByRole("button", { name: "제출" }));
    await waitFor(() => expect(attempt).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "제출" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "제출" }));
    expect(await screen.findByRole("button", { name: "다음" })).toBeInTheDocument();

    const [first, second] = attempt.mock.calls.map((c) => c[1] as Record<string, unknown>);
    expect(second.client_request_id).toBe(first.client_request_id);
    expect(second.learning_session_id).toBe("set-1");
  });
});

const TAKE = { filename: "attempt.m4a", durationMs: 1800 };
/** The screen's speech session the card runs its takes on (SpeakPractice's or the lecture's). */
const session = recorder as unknown as SpeechInput;

describe("SpeakingCard", () => {
  it("a take still starting when the card moves on leaves no timer to stop a later card's take", async () => {
    vi.useFakeTimers();
    try {
      let startedFirst = () => {};
      recorder.start.mockImplementationOnce(() => new Promise<void>((resolve) => (startedFirst = resolve)));
      const session = recorder as unknown as SpeechInput;
      const card = (id: string) => (
        <InLanguage language="ko">
          <SpeakingCard
            speech={session}
            sentence={{ ...SENTENCE, sentence_id: id, korean: "오늘 날씨가 정말 좋아서 공원에 산책하러 가고 싶어요" }}
            onMicDeclined={vi.fn()}
          />
        </InLanguage>
      );
      const view = render(card("s1"));
      view.rerender(card("s2"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
        startedFirst(); // the first card's start answers after the second card's
        await vi.advanceTimersByTimeAsync(1000);
      });
      view.rerender(card("s3"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(7500); // inside the third card's 8 s window
      });
      expect(recorder.stop).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("listens as soon as it shows and turns blue on a good take", async () => {
    const onOutcome = vi.fn();
    speechAttempt.mockResolvedValue({ correct: true });
    ko(<SpeakingCard speech={session} sentence={SENTENCE} onOutcome={onOutcome} onMicDeclined={vi.fn()} />);

    expect(screen.getByText("따라해보세요!")).toBeInTheDocument();
    await waitFor(() => expect(recorder.start).toHaveBeenCalled());
    await act(async () => {
      await recorder.take().onSpoken({ audio: new Blob(["x"]), take: TAKE });
    });

    expect(speechAttempt).toHaveBeenCalledWith("s1", expect.any(Blob), TAKE, "lecture");
    expect(screen.getByText("완벽해요!")).toBeInTheDocument();
    expect(onOutcome).toHaveBeenLastCalledWith("correct");
  });

  it("submits a live transcript by id and grades on the server's verdict, not on hearing speech", async () => {
    const onOutcome = vi.fn();
    speechAttempt.mockResolvedValue({ correct: false, feedback_code: "unrelated_speech" });
    ko(<SpeakingCard speech={session} sentence={SENTENCE} onOutcome={onOutcome} onMicDeclined={vi.fn()} />);
    await waitFor(() => expect(recorder.start).toHaveBeenCalled());
    const transcript = {
      takeId: "take_1",
      transcriptIds: ["trn_1"],
      text: "감사합니다",
      status: "ok",
      latencyMs: 1200,
      provider: "whisper_local",
    };
    await act(async () => {
      await recorder.take().onSpoken({ transcript });
    });

    expect(speechAttempt).toHaveBeenCalledWith("s1", transcript, undefined, "lecture");
    expect(onOutcome).toHaveBeenLastCalledWith("wrong");
    expect(screen.getByText("다시 한 번 말해보세요!")).toBeInTheDocument();
    expect(screen.getByText("다른 말을 한 것 같아요. 위 문장을 읽어 주세요.")).toBeInTheDocument();
  });

  it("treats a failed grading as an error to retry, never as a wrong reading", async () => {
    const onOutcome = vi.fn();
    speechAttempt.mockRejectedValue(new ApiError(503, "speech_recognition_unavailable", "down"));
    ko(<SpeakingCard speech={session} sentence={SENTENCE} onOutcome={onOutcome} onMicDeclined={vi.fn()} />);
    await waitFor(() => expect(recorder.start).toHaveBeenCalled());
    await act(async () => {
      await recorder.take().onSpoken({ audio: new Blob(["x"]), take: TAKE });
    });

    expect(onOutcome).toHaveBeenLastCalledWith("error");
    expect(onOutcome).not.toHaveBeenCalledWith("wrong");
    expect(screen.getByText("채점하지 못했어요. 다시 시도해 주세요.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /다시하기/ }));
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(2));
  });

  it("stops breathing the moment the take ends and shows grading until the verdict", async () => {
    let verdict!: (value: { correct: boolean }) => void;
    speechAttempt.mockReturnValue(new Promise((r) => (verdict = r)));
    const view = ko(<SpeakingCard speech={session} sentence={SENTENCE} onMicDeclined={vi.fn()} />);
    await waitFor(() => expect(recorder.start).toHaveBeenCalled());
    const pill = () => screen.getByRole("button", { name: "문장 듣기" });

    recorder.recording = true;
    view.rerender(
      <InLanguage language="ko">
        <SpeakingCard speech={session} sentence={SENTENCE} onMicDeclined={vi.fn()} />
      </InLanguage>,
    );
    expect(pill()).toHaveClass("is-listening");
    expect(pill()).toBeEnabled();

    // The listening window is up: the session leaves recording at once and
    // processes the take's tail and transcript.
    recorder.recording = false;
    recorder.processing = true;
    try {
      view.rerender(
        <InLanguage language="ko">
          <SpeakingCard speech={session} sentence={SENTENCE} onMicDeclined={vi.fn()} />
        </InLanguage>,
      );
      expect(pill()).not.toHaveClass("is-listening");
      expect(pill()).toBeDisabled();
      expect(pill()).toHaveAttribute("aria-busy", "true");
      expect(pill().querySelector(".dots")).not.toBeNull();
      // Said in the card's title, not only to screen readers.
      expect(screen.getByRole("heading", { name: "발음을 확인하고 있어요…" })).toBeInTheDocument();
      expect(screen.getByText("발음을 확인하고 있어요.")).toBeInTheDocument();
    } finally {
      recorder.processing = false;
    }
    // Handed over: grading keeps the same busy pill until the verdict.
    act(() => void recorder.take().onSpoken({ audio: new Blob(["x"]), take: TAKE }));
    expect(pill()).toBeDisabled();
    expect(screen.getByRole("heading", { name: "발음을 확인하고 있어요…" })).toBeInTheDocument();
    expect(speechAttempt).toHaveBeenCalledTimes(1);
    await act(async () => verdict({ correct: true }));
    expect(screen.getByText("완벽해요!")).toBeInTheDocument();
  });

  it("still grades the next take after the speaker cut a live take that heard nothing", async () => {
    // Regression (LLRN-1): the speaker used to stop the take and arm a
    // discard flag that a take ending as "nothing heard" never cleared, so it
    // swallowed the learner's next real reading. It now cancels the take.
    vi.mocked(sentenceApi.audio).mockResolvedValue({ url: "https://cdn/s1.mp3" } as never);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    speechAttempt.mockResolvedValue({ correct: true });
    ko(<SpeakingCard speech={session} sentence={SENTENCE} onMicDeclined={vi.fn()} />);
    await waitFor(() => expect(recorder.start).toHaveBeenCalled());

    recorder.recording = true;
    try {
      fireEvent.click(screen.getByRole("button", { name: "문장 듣기" }));
      expect(recorder.cancel).toHaveBeenCalled();
      expect(recorder.stop).not.toHaveBeenCalled();
    } finally {
      recorder.recording = false;
    }
    await act(async () => {
      await recorder.take().onSpoken({ audio: new Blob(["x"]), take: TAKE });
    });

    expect(speechAttempt).toHaveBeenCalledTimes(1);
    expect(screen.getByText("완벽해요!")).toBeInTheDocument();
  });

  it("never plays the model sentence once the card is gone", async () => {
    let resolveAudio!: (value: { url: string }) => void;
    vi.mocked(sentenceApi.audio).mockReturnValue(new Promise((r) => (resolveAudio = r)) as never);
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const view = ko(<SpeakingCard speech={session} sentence={SENTENCE} onMicDeclined={vi.fn()} />);
    await waitFor(() => expect(recorder.start).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "문장 듣기" }));
    const unlockPlays = play.mock.calls.length;
    view.unmount();
    await act(async () => resolveAudio({ url: "https://cdn/s1.mp3" }));

    expect(play).toHaveBeenCalledTimes(unlockPlays);
  });

  it("does not count a silent take as wrong", async () => {
    const onOutcome = vi.fn();
    speechAttempt.mockRejectedValue(new ApiError(422, "speech.no_speech", "Nothing was heard."));
    ko(<SpeakingCard speech={session} sentence={SENTENCE} onOutcome={onOutcome} onMicDeclined={vi.fn()} />);
    await waitFor(() => expect(recorder.start).toHaveBeenCalled());
    await act(async () => {
      await recorder.take().onSpoken({ audio: new Blob(["x"]), take: TAKE });
    });

    expect(onOutcome).not.toHaveBeenCalledWith("wrong");
    expect(screen.queryByText("다시 한 번 말해보세요!")).not.toBeInTheDocument();
  });

  it("asks for the microphone when it cannot be used, and lets the learner decline", async () => {
    const onMicDeclined = vi.fn();
    ko(<SpeakingCard speech={session} sentence={SENTENCE} onMicDeclined={onMicDeclined} />);
    await waitFor(() => expect(recorder.start).toHaveBeenCalled());
    act(() => recorder.take().onUnavailable());

    expect(screen.getByText("마이크 접근을 허용해주세요")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(onMicDeclined).toHaveBeenCalled();
  });

  it("shows 다시 한 번 말해보세요! on a weak take and listens again on 다시하기", async () => {
    speechAttempt.mockResolvedValue({ correct: false });
    ko(<SpeakingCard speech={session} sentence={SENTENCE} onMicDeclined={vi.fn()} />);
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(1));
    await act(async () => {
      await recorder.take().onSpoken({ audio: new Blob(["x"]), take: TAKE });
    });
    expect(screen.getByText("다시 한 번 말해보세요!")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /다시하기/ }));
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(2));
  });

  it("names its sentence as the take's subject and drops the take when it goes away", async () => {
    const view = ko(<SpeakingCard speech={session} sentence={SENTENCE} onMicDeclined={vi.fn()} />);
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(1));
    expect(recorder.start.mock.calls[0][0]).toMatchObject({ subject: "s1" });
    view.unmount();
    expect(recorder.cancel).toHaveBeenCalled();
  });

  it("listens long enough for the sentence, within bounds, then ends the take", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      // [korean, how long the take listens]
      const cases: [string, number][] = [
        ["반갑습니다", 3250],
        ["네", 2500],
        ["가".repeat(40), 8000],
      ];
      for (const [korean, windowMs] of cases) {
        recorder.stop.mockClear();
        const view = ko(<SpeakingCard speech={session} sentence={{ ...SENTENCE, korean }} onMicDeclined={vi.fn()} />);
        await act(async () => {}); // the take has started
        act(() => void vi.advanceTimersByTime(windowMs - 1));
        expect(recorder.stop).not.toHaveBeenCalled();
        act(() => void vi.advanceTimersByTime(1));
        expect(recorder.stop).toHaveBeenCalledTimes(1);
        view.unmount();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("sets a short phrase at the designed size and steps longer sentences down", () => {
    const size = (korean: string) => {
      const view = ko(<SpeakingCard speech={session} sentence={{ ...SENTENCE, korean }} onMicDeclined={vi.fn()} />);
      const cls = view.container.querySelector(".lspk__korean")!.className;
      view.unmount();
      return cls.replace(/.*lspk__korean--/, "");
    };
    expect(size("안녕하세요")).toBe("lg");
    // Spaces do not count: it is the syllables that fill a line.
    expect(size("주말에 친구들과 공원에 갔어요")).toBe("md");
    expect(size("주말에 친구들과 함께 한강 공원에 가서 자전거를 타고 치킨을 먹었어요")).toBe("sm");
    expect(size("가".repeat(41))).toBe("xs");
  });
});
