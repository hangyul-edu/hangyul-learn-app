/**
 * COU-002 / COU-014..021: the course page's practice entry points and reward,
 * the repeat-after-me practice, and the TOPIK practice run.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

const api = vi.hoisted(() => ({
  course: vi.fn(),
  series: vi.fn(),
  lecture: vi.fn(),
  speakPractice: vi.fn(),
  recordActivity: vi.fn(),
  checkpointInteraction: vi.fn(),
  speechAttempt: vi.fn(),
  start: vi.fn(),
  attempt: vi.fn(),
  // Each time a card starts listening: its take's subject and handlers.
  listen: vi.fn<
    (take?: {
      subject?: string;
      handlers?: {
        onSpoken: (spoken: { audio: Blob; take: { filename: string; durationMs: number } }) => Promise<void> | void;
      };
    }) => Promise<void>
  >(() => Promise.resolve()),
  /** The handlers of the take started last. */
  take() {
    const calls = api.listen.mock.calls;
    return calls.length ? calls[calls.length - 1][0]?.handlers : undefined;
  },
}));
// Signed in, the profile not loaded yet: access is left to the server.
vi.mock("../hooks/auth", () => ({ useAuth: () => ({ me: null }) }));
vi.mock("../api/endpoints", () => ({
  learnApi: {
    course: api.course,
    series: api.series,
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
  practiceApi: { start: api.start },
  quizApi: { attempt: api.attempt, bookmark: vi.fn(), unbookmark: vi.fn(), audio: vi.fn() },
  aiApi: {},
  studyApi: {},
}));
vi.mock("../hooks/toast", () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn(), show: vi.fn() }) }));
vi.mock("../hooks/useSpeechInput", () => ({
  useSpeechInput: () => ({ recording: false, start: api.listen, stop: vi.fn(), cancel: vi.fn() }),
}));

import { InLanguage } from "../test/InLanguage";
import { CourseRedirect, SeriesPage } from "./Courses";
import { SpeakPractice } from "./SpeakPractice";
import { Practice } from "./Practice";

function Where() {
  const location = useLocation();
  return <div data-testid="where">{location.pathname}</div>;
}

function renderAt(path: string, state?: unknown) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <InLanguage language="ko">
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[{ pathname: path, state }]}>
          <Routes>
            <Route path="/series/:seriesId" element={<SeriesPage />} />
            <Route path="/courses/:courseId" element={<CourseRedirect />} />
            <Route path="/lectures/:lectureId/speak" element={<SpeakPractice />} />
            <Route path="/lectures/:lectureId/practice" element={<Practice />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </InLanguage>,
  );
}

const lesson = (id: string, track: string, extra = {}) => ({
  lecture_id: id,
  track_id: track,
  course_id: "C1",
  title: `강의 ${id}`,
  kind: "video",
  duration_seconds: 210,
  thumbnail_url: null,
  topik_question_type: null,
  completed: false,
  started: false,
  access: "free",
  ...extra,
});

const sentence = (id: string, korean: string) => ({ sentence_id: id, korean, translation: `${korean} (en)`, level: 1 });

const QUIZ = (id: string) => ({
  quiz_id: id,
  prompt: `문제 ${id}`,
  answer: {
    format: "single_choice",
    choices: [
      { key: "1", text: "덕분에" },
      { key: "2", text: "동안" },
    ],
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  api.recordActivity.mockResolvedValue({});
  api.lecture.mockResolvedValue(lesson("L1", "track_conversation"));
});

const series = (
  lessons: ReturnType<typeof lesson>[],
  resume: { lecture_id: string; position_seconds: number } | null,
) => ({
  series_id: "S1",
  course_id: "C1",
  course_title: "Speak Korean Instantly",
  track_id: "track_conversation",
  title: "KOREAN SURVIVAL KIT",
  description: "",
  thumbnail_url: "https://cdn.example.com/s1.png",
  lesson_count: lessons.length,
  completed_lesson_count: 0,
  started: false,
  has_free_lesson: true,
  lessons,
  resume,
});

describe("SeriesPage", () => {
  it("shows the series' own key art over its lessons", async () => {
    api.series.mockResolvedValue(
      series([lesson("L1", "track_conversation")], { lecture_id: "L1", position_seconds: 0 }),
    );
    renderAt("/series/S1");
    expect(await screen.findByRole("img", { name: "KOREAN SURVIVAL KIT" })).toHaveAttribute(
      "src",
      "https://cdn.example.com/s1.png",
    );
    expect(screen.getByRole("list", { name: "KOREAN SURVIVAL KIT" })).toBeInTheDocument();
  });

  it("drops cover and lesson art that fails to load instead of the broken-image box", async () => {
    api.series.mockResolvedValue(
      series([lesson("L1", "track_conversation", { thumbnail_url: "https://cdn.example.com/l1.png" })], {
        lecture_id: "L1",
        position_seconds: 0,
      }),
    );
    const { container } = renderAt("/series/S1");
    const cover = await screen.findByRole("img", { name: "KOREAN SURVIVAL KIT" });
    fireEvent.error(cover);
    expect(cover.style.visibility).toBe("hidden");
    const thumb = container.querySelector<HTMLImageElement>(".cdet__thumb-img")!;
    fireEvent.error(thumb);
    expect(thumb.style.visibility).toBe("hidden");
  });

  it("sends the mic to speaking practice and the TOPIK notebook to question practice", async () => {
    api.series.mockResolvedValue(
      series([lesson("L1", "track_conversation"), lesson("T1", "track_topik")], {
        lecture_id: "L1",
        position_seconds: 0,
      }),
    );
    api.speakPractice.mockResolvedValue({ lecture_id: "L1", items: [] });
    const first = renderAt("/series/S1");
    fireEvent.click(await screen.findByRole("button", { name: "강의 T1 문제 연습" }));
    expect(await screen.findByText("몇 문제 풀어볼까요?")).toBeInTheDocument();
    first.unmount();

    renderAt("/series/S1");
    fireEvent.click(await screen.findByRole("button", { name: "강의 L1 말하기 연습" }));
    expect(await screen.findByText("이 강의에는 따라 말하기 연습이 없어요")).toBeInTheDocument();
  });

  it("바로 학습하기 opens the lesson watched most recently, as the server reports it", async () => {
    // L2 is part-way through, but L1 was watched last: L1 is where to resume.
    api.series.mockResolvedValue(
      series(
        [lesson("L1", "track_conversation", { started: true }), lesson("L2", "track_conversation", { started: true })],
        { lecture_id: "L1", position_seconds: 52 },
      ),
    );
    renderAt("/series/S1");
    fireEvent.click(await screen.findByRole("button", { name: "바로 학습하기" }));
    expect(await screen.findByTestId("where")).toHaveTextContent("/lectures/L1");
  });

  it("opens an old course link at that course's first series", async () => {
    api.course.mockResolvedValue({
      course_id: "C1",
      track_id: "track_conversation",
      title: "코스",
      lesson_count: 1,
      completed_lesson_count: 0,
      series: [series([], null), { ...series([], null), series_id: "S2" }],
    });
    api.series.mockResolvedValue(
      series([lesson("L1", "track_conversation")], { lecture_id: "L1", position_seconds: 0 }),
    );
    renderAt("/courses/C1");
    expect(await screen.findByRole("img", { name: "KOREAN SURVIVAL KIT" })).toBeInTheDocument();
    expect(api.series).toHaveBeenCalledWith("S1", "ko");
  });

  it("opens lessons marked as coming from this series, and shows a reward handed back on stepping back", async () => {
    api.series.mockResolvedValue(
      series([lesson("L1", "track_conversation")], { lecture_id: "L1", position_seconds: 0 }),
    );
    sessionStorage.setItem("hangyul.seriesReward:S1", "100");
    renderAt("/series/S1");
    // The player stepped back here with the points (no route state).
    expect(await screen.findByText("+100P")).toBeInTheDocument();
    // Read once: a later visit does not show it again.
    expect(sessionStorage.getItem("hangyul.seriesReward:S1")).toBeNull();
  });

  it("shows the watch-complete reward the player handed back (COU-021)", async () => {
    api.series.mockResolvedValue(series([], null));
    renderAt("/series/S1", { rewardPoints: 100 });
    expect(await screen.findByText("시청 완료!")).toBeInTheDocument();
    expect(screen.getByText("+100P")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "확인" }));
    await waitFor(() => expect(screen.queryByText("시청 완료!")).toBeNull());
  });
});

describe("SpeakPractice", () => {
  beforeEach(() => {
    api.speakPractice.mockResolvedValue({
      lecture_id: "L1",
      items: [
        { checkpoint_id: "c1", at_second: 10, sentence_id: "s1" },
        { checkpoint_id: "c2", at_second: 20, sentence_id: "s2" },
      ],
    });
    api.checkpointInteraction.mockImplementation((_lecture: string, checkpoint: string) =>
      Promise.resolve({
        checkpoint_id: checkpoint,
        interaction_type: "speaking_exercise",
        sentence: checkpoint === "c1" ? sentence("s1", "반갑습니다") : sentence("s2", "감사합니다"),
        question: null,
      }),
    );
  });

  it("steps through the lecture's sentences and offers 다시 시작 / 완료 on the last", async () => {
    api.speechAttempt.mockResolvedValue({ correct: true });
    renderAt("/lectures/L1/speak");
    expect(await screen.findByText("연습 문장 1/2")).toBeInTheDocument();
    expect(await screen.findByText("반갑습니다")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "이전 문장" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "다음 문장" }));
    expect(await screen.findByText("감사합니다")).toBeInTheDocument();
    expect(screen.getByText("연습 문장 2/2")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "완료" })).toBeNull();

    await waitFor(() => expect(api.take()).toBeDefined());
    await act(async () => {
      await api.take()!.onSpoken({
        audio: new Blob(["x"]),
        take: { filename: "attempt.webm", durationMs: 1500 },
      });
    });
    expect(screen.getByText("완벽해요!")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다시 시작" }));
    expect(await screen.findByText("연습 문장 1/2")).toBeInTheDocument();
  });

  it("다시 시작 restarts a one-checkpoint practice at once — no second tap", async () => {
    // Regression: with one checkpoint the practice was already on sentence 1,
    // so 다시 시작 changed nothing but hid the bar; the card kept its graded
    // "try again" state and its own 다시하기 had to be tapped as well.
    api.speakPractice.mockResolvedValue({
      lecture_id: "L1",
      items: [{ checkpoint_id: "c1", at_second: 10, sentence_id: "s1" }],
    });
    api.speechAttempt.mockResolvedValue({ correct: false });
    renderAt("/lectures/L1/speak");
    expect(await screen.findByText("연습 문장 1/1")).toBeInTheDocument();
    await waitFor(() => expect(api.take()).toBeDefined());
    await waitFor(() => expect(api.listen).toHaveBeenCalledTimes(1));
    await act(async () => {
      await api.take()!.onSpoken({
        audio: new Blob(["x"]),
        take: { filename: "attempt.webm", durationMs: 1500 },
      });
    });
    expect(screen.getByText("다시 한 번 말해보세요!")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "다시 시작" }));

    // One tap: the card is back to its prompt and already listening again.
    expect(await screen.findByText("따라해보세요!")).toBeInTheDocument();
    expect(screen.queryByText("다시 한 번 말해보세요!")).toBeNull();
    await waitFor(() => expect(api.listen).toHaveBeenCalledTimes(2));
    // …and the new take is graded like the first.
    await act(async () => {
      await api.take()!.onSpoken({
        audio: new Blob(["y"]),
        take: { filename: "attempt.webm", durationMs: 1500 },
      });
    });
    expect(api.speechAttempt).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "다시 시작" })).toBeInTheDocument();
  });

  it("다시 시작 on the last of several sentences starts the first one listening", async () => {
    api.speechAttempt.mockResolvedValue({ correct: false });
    renderAt("/lectures/L1/speak");
    await screen.findByText("반갑습니다");
    fireEvent.click(screen.getByRole("button", { name: "다음 문장" }));
    expect(await screen.findByText("감사합니다")).toBeInTheDocument();
    await waitFor(() => expect(api.take()).toBeDefined());
    await act(async () => {
      await api.take()!.onSpoken({
        audio: new Blob(["x"]),
        take: { filename: "attempt.webm", durationMs: 1500 },
      });
    });
    const before = api.listen.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "다시 시작" }));
    expect(await screen.findByText("반갑습니다")).toBeInTheDocument();
    expect(screen.getByText("연습 문장 1/2")).toBeInTheDocument();
    expect(screen.getByText("따라해보세요!")).toBeInTheDocument();
    await waitFor(() => expect(api.listen.mock.calls.length).toBeGreaterThan(before));
  });

  it("asks before leaving mid-practice", async () => {
    renderAt("/lectures/L1/speak");
    await screen.findByText("연습 문장 1/2");
    fireEvent.click(screen.getByRole("button", { name: "뒤로 가기" }));
    expect(await screen.findByText("연습을 마칠까요?")).toBeInTheDocument();
  });

  it("draws COU-014's chrome: the topnav back glyph, the centred title and the ringed mascot", async () => {
    // Regression: the screen used the generic topbar's tiny "‹" and the
    // full-body character instead of 511:8870's nav and 511:9103's disc.
    const { container } = renderAt("/lectures/L1/speak");
    await screen.findByText("연습 문장 1/2");
    const back = screen.getByRole("button", { name: "뒤로 가기" });
    expect(back).toHaveClass("topnav__back");
    expect(back.querySelector("img")).not.toBeNull();
    expect(back.textContent).toBe("");
    expect(container.querySelector(".topnav--practice .topnav__title")).not.toBeNull();
    const mascot = screen.getByRole("button", { name: /한귤|물어|chatbot|챗봇/i });
    // The same ringed disc as the player's tutor button — no per-screen variant.
    expect(mascot.querySelector(".lecp__mascot")).not.toBeNull();
    expect(mascot.querySelector("[class*='lecp__mascot--']")).toBeNull();
  });

  it("offers a retry when the practice's sentences fail to load", async () => {
    // The screen's own query retries twice before it gives up.
    api.speakPractice
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"));
    api.speakPractice.mockResolvedValueOnce({ lecture_id: "L1", items: [] });
    renderAt("/lectures/L1/speak");
    fireEvent.click(await screen.findByRole("button", { name: "다시 시도" }, { timeout: 8000 }));
    expect(await screen.findByText("이 강의에는 따라 말하기 연습이 없어요")).toBeInTheDocument();
  }, 12000);

  it("says so when the lecture has no speaking checkpoints", async () => {
    api.speakPractice.mockResolvedValue({ lecture_id: "L1", items: [] });
    renderAt("/lectures/L1/speak");
    expect(await screen.findByText("이 강의에는 따라 말하기 연습이 없어요")).toBeInTheDocument();
  });
});

describe("Practice", () => {
  it("offers the explanation after a wrong answer and the bottom bar after the last", async () => {
    api.start.mockResolvedValue({ practice_set_id: "p1", items: [QUIZ("q1")], count: 1 });
    api.attempt
      .mockResolvedValueOnce({ attempt_id: "a1", correct: false })
      .mockResolvedValueOnce({ attempt_id: "a2", correct: true });
    renderAt("/lectures/L1/practice");
    fireEvent.click(await screen.findByRole("button", { name: "시작할게요!" }));

    fireEvent.click(await screen.findByRole("radio", { name: /동안/ }));
    fireEvent.click(screen.getByRole("button", { name: "제출" }));
    expect(await screen.findByRole("button", { name: "헷갈린 부분 내가 알려줄게!" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: /덕분에/ }));
    fireEvent.click(screen.getByRole("button", { name: "제출" }));
    expect(await screen.findByRole("button", { name: "다시 풀기" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "완료" })).toBeInTheDocument();
  });
});
