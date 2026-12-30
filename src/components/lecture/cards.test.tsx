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

const { attempt, speechAttempt, toastError, recorder } = vi.hoisted(() => ({
  attempt: vi.fn(),
  toastError: vi.fn(),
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
vi.mock("../../hooks/toast", () => ({ useToast: () => ({ error: toastError, success: vi.fn() }) }));

import { sentenceApi } from "../../api/endpoints";
import { InLanguage } from "../../test/InLanguage";
import { ALL_FEATURES, FeaturesContext } from "../../hooks/features";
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

  // A short-answer checkpoint showed its passage and its question twice (the
  // card's own, then QuestionView's), and its answer came back 422 for want
  // of the blank's label.
  it("shows a short-answer question's passage and prompt once, and labels the blank it sends", async () => {
    const SHORT = {
      quiz_id: "q2",
      prompt: "빈칸에 알맞은 말을 쓰십시오.",
      prompt_translation: "Fill in the blank.",
      material: { kind: "text", html: "<p>저는 매일 아침 ( ㄱ ) 운동을 합니다.</p>", image_url: null, audio: null },
      answer: { format: "short_answer", choices: [], blanks: [{ label: "ㄱ" }] },
    } as unknown as Quiz;
    attempt.mockResolvedValueOnce({ attempt_id: "a1", correct: true });
    ko(<QuestionCard quiz={SHORT} source="lecture" onDone={vi.fn()} />);

    expect(screen.getAllByText("저는 매일 아침 ( ㄱ ) 운동을 합니다.")).toHaveLength(1);
    expect(screen.getAllByText("빈칸에 알맞은 말을 쓰십시오.")).toHaveLength(1);
    expect(screen.getAllByText("Fill in the blank.")).toHaveLength(1);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: " 공원에서 " } });
    fireEvent.click(screen.getByRole("button", { name: "제출" }));
    await waitFor(() =>
      expect(attempt).toHaveBeenCalledWith("q2", {
        blank_answers: [{ label: "ㄱ", text: "공원에서" }],
        source: "lecture",
        client_request_id: expect.any(String),
      }),
    );
  });
});

const TAKE = { filename: "attempt.m4a", durationMs: 1800 };
/** The screen's speech session the card runs its takes on (SpeakPractice's or the lecture's). */
const session = recorder as unknown as SpeechInput;

describe("QuestionCard, writing", () => {
  const ESSAY = {
    quiz_id: "w1",
    prompt: "자신의 생각을 쓰십시오.",
    answer: { format: "free_response", choices: [], blanks: [], min_length: 1, max_length: 50 },
  } as unknown as Quiz;

  it("keeps the answer when the server cannot score it, and moves on", async () => {
    const onDone = vi.fn();
    attempt.mockRejectedValue(new ApiError(503, "llm.not_configured", ""));
    ko(<QuestionCard quiz={ESSAY} source="lecture" onDone={onDone} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "제 생각은" } });
    fireEvent.click(screen.getByRole("button", { name: "제출" }));

    fireEvent.click(await screen.findByRole("button", { name: "다음" }));
    expect(screen.getByRole("textbox")).toHaveValue("제 생각은");
    expect(screen.queryByRole("button", { name: "제출" })).not.toBeInTheDocument();
    expect(onDone).toHaveBeenCalledWith(false);
  });

  it("offers no submit where writing is not scored, but a choice question keeps its own", () => {
    const off = { ...ALL_FEATURES, writing_grading: false };
    ko(
      <FeaturesContext.Provider value={off}>
        <QuestionCard quiz={ESSAY} source="lecture" onDone={vi.fn()} />
        <QuestionCard quiz={QUIZ} source="lecture" onDone={vi.fn()} />
      </FeaturesContext.Provider>,
    );
    expect(screen.getAllByText(/쓰기 채점은 아직/)).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "제출" })).toHaveLength(1);
  });
});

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

  // A sentence stored with edge spaces arrives with a padded romanization.
  it("shows a padded romanization without the spaces inside its brackets", () => {
    const padded = {
      ...SENTENCE,
      korean: "  눈이 와서 길이 미끄러워요. ",
      romanization: "  nuni waseo giri mikkeureowoyo. ",
    };
    ko(<SpeakingCard speech={session} sentence={padded} onMicDeclined={vi.fn()} />);
    expect(document.querySelector(".lspk__roman")?.textContent).toBe("[nuni waseo giri mikkeureowoyo.]");
  });

  // With no playable clip the browser rejects play() with its own English
  // text, which the toast used to show as is.
  it("says the model audio could not play, not the browser's media error", async () => {
    vi.mocked(sentenceApi.audio).mockResolvedValue({ url: "https://cdn.example/x.mp3" } as never);
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockRejectedValue(
        new DOMException("Failed to load because no supported source was found.", "NotSupportedError"),
      );
    try {
      ko(<SpeakingCard speech={session} sentence={SENTENCE} onMicDeclined={vi.fn()} />);
      fireEvent.click(document.querySelector(".lspk__speaker")!);
      await waitFor(() => expect(toastError).toHaveBeenCalled());
      expect(toastError).toHaveBeenCalledWith("오디오를 재생할 수 없어요.");
      expect(toastError).not.toHaveBeenCalledWith(expect.stringContaining("supported source"));
    } finally {
      play.mockRestore();
    }
  });

  // Regression: with no playable model clip (TTS unconfigured → the mock's
  // placeholder bytes, or the provider down) the speaker cancelled the take,
  // the clip failed, and the card sat on its prompt with no take running and
  // no way to start one: the learner could never answer the sentence.
  it("listens again when the model clip cannot play, so the sentence can still be answered", async () => {
    vi.mocked(sentenceApi.audio).mockResolvedValue({ url: "https://cdn.example/mock.mp3" } as never);
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockRejectedValue(new DOMException("no supported source", "NotSupportedError"));
    try {
      ko(<SpeakingCard speech={session} sentence={SENTENCE} onMicDeclined={vi.fn()} />);
      await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(1));
      recorder.recording = true;
      try {
        fireEvent.click(screen.getByRole("button", { name: "문장 듣기" }));
      } finally {
        recorder.recording = false;
      }
      expect(recorder.cancel).toHaveBeenCalled();
      await waitFor(() => expect(toastError).toHaveBeenCalledWith("오디오를 재생할 수 없어요."));
      await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(2));
      expect(recorder.start).toHaveBeenLastCalledWith(expect.objectContaining({ subject: "s1" }));
    } finally {
      play.mockRestore();
    }
  });

  it("listens again when the sentence audio cannot be fetched", async () => {
    vi.mocked(sentenceApi.audio).mockRejectedValue(new ApiError(503, "Audio unavailable", "tts.unavailable"));
    ko(<SpeakingCard speech={session} sentence={SENTENCE} onMicDeclined={vi.fn()} />);
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "문장 듣기" }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(2));
  });

  it("listens again, once, when a playing model clip breaks off", async () => {
    vi.mocked(sentenceApi.audio).mockResolvedValue({ url: "https://cdn.example/s1.mp3" } as never);
    const created: HTMLMediaElement[] = [];
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
      if (!created.includes(this)) created.push(this);
      return Promise.resolve();
    });
    try {
      ko(<SpeakingCard speech={session} sentence={SENTENCE} onMicDeclined={vi.fn()} />);
      await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(1));
      fireEvent.click(screen.getByRole("button", { name: "문장 듣기" }));
      await waitFor(() => expect(created[0]?.src).toBe("https://cdn.example/s1.mp3"));
      await waitFor(() => expect(created[0].onerror).toBeTypeOf("function"));
      act(() => {
        created[0].dispatchEvent(new Event("error"));
        created[0].dispatchEvent(new Event("ended"));
      });
      expect(toastError).toHaveBeenCalledWith("오디오를 재생할 수 없어요.");
      await waitFor(() => expect(recorder.start).toHaveBeenCalledTimes(2));
      await new Promise((r) => setTimeout(r, 20));
      expect(recorder.start).toHaveBeenCalledTimes(2);
    } finally {
      play.mockRestore();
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
    speechAttempt.mockRejectedValue(new ApiError(500, "internal_error", "down"));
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

  it("says a take cannot be recognized right now, and moves on instead of asking for another", async () => {
    const onOutcome = vi.fn();
    const onContinue = vi.fn();
    speechAttempt.mockRejectedValue(new ApiError(503, "speech_recognition_unavailable", "down"));
    ko(
      <SpeakingCard
        speech={session}
        sentence={SENTENCE}
        onOutcome={onOutcome}
        onContinue={onContinue}
        onMicDeclined={vi.fn()}
      />,
    );
    await waitFor(() => expect(recorder.start).toHaveBeenCalled());
    await act(async () => {
      await recorder.take().onSpoken({ audio: new Blob(["x"]), take: TAKE });
    });

    expect(toastError).toHaveBeenCalledWith("지금은 음성 인식을 이용할 수 없어요.");
    expect(onOutcome).not.toHaveBeenCalledWith("wrong");
    expect(screen.queryByRole("button", { name: /다시하기/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다음" }));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("without speech or audio on the server: never listens, offers no listen button, and has a way on", async () => {
    const onContinue = vi.fn();
    ko(
      <FeaturesContext.Provider value={{ ...ALL_FEATURES, speech: false, tts: false }}>
        <SpeakingCard speech={session} sentence={SENTENCE} onContinue={onContinue} onMicDeclined={vi.fn()} />
      </FeaturesContext.Provider>,
    );
    expect(screen.getByText("반갑습니다")).toBeInTheDocument();
    expect(screen.getByText(/말하기는 아직/)).toBeInTheDocument();
    expect(screen.getByText("음성 듣기는 아직 이용할 수 없어요.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "문장 듣기" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다음" }));
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(recorder.start).not.toHaveBeenCalled();
  });

  it("still listens where only the sentence audio is missing", async () => {
    ko(
      <FeaturesContext.Provider value={{ ...ALL_FEATURES, tts: false }}>
        <SpeakingCard speech={session} sentence={SENTENCE} onMicDeclined={vi.fn()} />
      </FeaturesContext.Provider>,
    );
    await waitFor(() => expect(recorder.start).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "음성 듣기는 아직 이용할 수 없어요." })).toBeDisabled();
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
