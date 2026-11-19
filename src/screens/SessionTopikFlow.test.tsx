import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryRouter } from "react-router-dom";

// Surface the SessionChrome progress props so the test can assert the counter +
// bar directly (correct/total = numerator/denominator, progress = 0..1).
vi.mock("../components/SessionChrome", () => ({
  SessionChrome: ({
    correct,
    total,
    progress,
    onBack,
    children,
  }: {
    correct: number;
    total: number;
    progress: number;
    onBack: () => void;
    children: React.ReactNode;
  }) => (
    <div>
      <button onClick={onBack}>chrome-back</button>
      <div data-testid="counter">
        {correct}/{total}
      </div>
      <div data-testid="progress">{Math.round(progress * 100)}</div>
      {children}
    </div>
  ),
}));
vi.mock("../components/SessionCompleteModal", () => ({
  SessionCompleteModal: ({ correctCount, points }: { correctCount: number; points: number }) => (
    <div data-testid="complete">
      완료 {correctCount} {points}P
    </div>
  ),
}));
const { questions, topikTypes, summary, attempt, recordSession, toastShow, study, quizBookmark } = vi.hoisted(() => ({
  quizBookmark: { bookmark: vi.fn(), unbookmark: vi.fn() },
  questions: vi.fn(),
  topikTypes: vi.fn(),
  summary: vi.fn(),
  attempt: vi.fn(),
  recordSession: vi.fn(),
  toastShow: vi.fn(),
  study: {
    start: vi.fn(),
    present: vi.fn(),
    attempt: vi.fn(),
    complete: vi.fn(),
    abandon: vi.fn(),
    bookmark: vi.fn(),
    unbookmark: vi.fn(),
  },
}));
vi.mock("../hooks/toast", () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn(), show: toastShow }) }));
vi.mock("../hooks/auth", () => ({ useAuth: () => ({ me: { app_language: "ko" } }) }));
vi.mock("../api/endpoints", () => ({
  recApi: { questions, topikQuestionTypes: topikTypes },
  quizApi: { attempt, audio: vi.fn(), ...quizBookmark },
  dashboardApi: { summary },
  learnApi: { recordSession },
  studyApi: study,
}));

import { SessionTopik } from "./SessionTopik";
import { InLanguage } from "../test/InLanguage";
import { ApiError } from "../lib/http";

function mc(id: string) {
  return {
    quiz_id: id,
    question_type: "reading_multiple_choice",
    prompt: `문제 ${id}`,
    level: 3,
    material: { kind: "text", html: null, image_url: null, audio: null },
    answer: {
      format: "single_choice",
      choices: [
        { key: "1", text: "선택 1" },
        { key: "2", text: "선택 2" },
        { key: "3", text: "선택 3" },
        { key: "4", text: "선택 4" },
      ],
      blanks: [],
    },
  };
}

// Attempt responses the mocked server returns.
const wrongRes = (id: string) => ({
  attempt_id: `att-w-${id}`,
  correct: false,
  points_earned: 0,
  completed_now: false,
  correct_answer: "1",
  daily_progress: { target: 3, current: 0, achieved: false },
});
const correctRes = (id: string, current: number) => ({
  attempt_id: `att-c-${id}`,
  correct: true,
  points_earned: 10,
  completed_now: true,
  daily_progress: { target: 3, current, achieved: current >= 3 },
});
// A retry re-answer: the server dedups within the session, so it grades correct
// but awards nothing and leaves the goal count unchanged (completed_now false).
const retryRes = (id: string) => ({
  attempt_id: `att-r-${id}`,
  correct: true,
  points_earned: 0,
  completed_now: false,
  daily_progress: { target: 3, current: 3, achieved: true },
});

function renderScreen(qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const router = createMemoryRouter([{ path: "/", element: <SessionTopik /> }], {
    initialEntries: [{ pathname: "/", state: { section: "reading" } }],
  });
  return render(
    <InLanguage language="ko">
      <QueryClientProvider client={qc}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </InLanguage>,
  );
}

const submitBtn = () => screen.getByRole("button", { name: "제출" });
const option = (key: string) => screen.getByRole("radio", { name: new RegExp(`선택 ${key}`) });

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  summary.mockResolvedValue({
    tracks: [{ category: "topik", level: 3, goal: { target: 3, current: 0, achieved: false } }],
  });
  topikTypes.mockResolvedValue({ section: "reading", items: [] });
  questions.mockResolvedValue({ items: [mc("A"), mc("B"), mc("C")] });
  // By default no reviewed content fits, so the recommender is the fallback —
  // the legacy path most of these tests exercise. The adaptive tests override.
  study.start.mockRejectedValue(new ApiError(409, "session.no_eligible_content", ""));
  study.present.mockResolvedValue(undefined);
  study.complete.mockResolvedValue({});
  study.abandon.mockResolvedValue({});
});

describe("SessionTopik — answer flow (incorrect → retry → correct)", () => {
  it("starts with Submit disabled and no progress", async () => {
    renderScreen();
    await screen.findByText("문제 A");
    // The question instruction is shown for every question (regression guard):
    // the heading before answering + the per-question prompt below it.
    expect(screen.getByText("문제를 풀어보세요")).toBeInTheDocument();
    expect(screen.getByText("문제 A")).toBeInTheDocument();
    expect(submitBtn()).toBeDisabled();
    expect(screen.getByTestId("counter")).toHaveTextContent("0/3");
    expect(screen.getByTestId("progress")).toHaveTextContent("0");
  });

  it("still loads the set when the dashboard request fails", async () => {
    // Regression: boot waited for dashboard DATA, so a failed dashboard left
    // the session on its loading spinner forever.
    summary.mockRejectedValue(new ApiError(500, "internal_error", "boom"));
    renderScreen();
    expect(await screen.findByText("문제 A")).toBeInTheDocument();
    expect(questions).toHaveBeenCalledTimes(1);
  });

  it("leaving an attempted session refreshes the learning-management stats", async () => {
    // Regression: exit invalidated a ["my-learning"] key no query uses, so the
    // Learning Management screen (["management", period]) kept stale totals.
    attempt.mockResolvedValueOnce(wrongRes("A"));
    recordSession.mockResolvedValue({ session_id: "ses_1", session_type: "sentence", duration_seconds: 60 });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(["management", "7d"], { period: "7d" });
    renderScreen(qc);
    await screen.findByText("문제 A");
    await userEvent.click(option("2"));
    await userEvent.click(submitBtn());
    await waitFor(() => expect(attempt).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByRole("button", { name: "chrome-back" }));
    // Questions are still open, so back asks first (cp_G_01_modals 1:5529).
    await userEvent.click(await screen.findByRole("button", { name: "지금 그만할래요" }));
    await waitFor(() => expect(recordSession).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(qc.getQueryState(["management", "7d"])?.isInvalidated).toBe(true));
  });

  it("selecting an option enables Submit but does not change progress", async () => {
    renderScreen();
    await screen.findByText("문제 A");
    await userEvent.click(option("2"));
    expect(submitBtn()).toBeEnabled();
    expect(screen.getByTestId("counter")).toHaveTextContent("0/3");
    expect(screen.getByTestId("progress")).toHaveTextContent("0");
    expect(attempt).not.toHaveBeenCalled(); // no auto-submit
  });

  it("incorrect submission keeps the same question, no progress, and allows immediate retry", async () => {
    attempt.mockResolvedValueOnce(wrongRes("A"));
    renderScreen();
    await screen.findByText("문제 A");

    await userEvent.click(option("2"));
    await userEvent.click(submitBtn());

    // Same question, no progress, Submit still the primary action (not Next).
    expect(await screen.findByText("문제 A")).toBeInTheDocument();
    expect(screen.getByTestId("counter")).toHaveTextContent("0/3");
    expect(screen.getByTestId("progress")).toHaveTextContent("0");
    expect(screen.queryByRole("button", { name: /다음|완료/ })).not.toBeInTheDocument();

    // The wrong option is marked red; options stay interactive.
    expect(option("2").className).toContain("is-wrong");

    // Submit is disabled until a DIFFERENT option is chosen…
    expect(submitBtn()).toBeDisabled();
    await userEvent.click(option("3"));
    // …then it re-enables, and the newly selected option is NOT red.
    expect(submitBtn()).toBeEnabled();
    expect(option("3").className).not.toContain("is-wrong");
    expect(option("2").className).toContain("is-wrong"); // prior wrong stays red
  });

  it("a second wrong retry still keeps progress at zero", async () => {
    attempt.mockResolvedValueOnce(wrongRes("A")).mockResolvedValueOnce(wrongRes("A"));
    renderScreen();
    await screen.findByText("문제 A");
    await userEvent.click(option("2"));
    await userEvent.click(submitBtn());
    await userEvent.click(option("3"));
    await userEvent.click(submitBtn());
    await waitFor(() => expect(attempt).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("counter")).toHaveTextContent("0/3");
    expect(screen.getByTestId("progress")).toHaveTextContent("0");
    expect(screen.getByText("문제 A")).toBeInTheDocument();
  });

  it("a correct retry increments progress exactly once and swaps Submit → Next", async () => {
    attempt.mockResolvedValueOnce(wrongRes("A")).mockResolvedValueOnce(correctRes("A", 1));
    renderScreen();
    await screen.findByText("문제 A");

    await userEvent.click(option("2"));
    await userEvent.click(submitBtn());
    await userEvent.click(option("1"));
    await userEvent.click(submitBtn());

    // Server-authoritative progress moved by exactly one; Next appears.
    await waitFor(() => expect(screen.getByTestId("counter")).toHaveTextContent("1/3"));
    expect(screen.getByTestId("progress")).toHaveTextContent("33");
    expect(screen.getByRole("button", { name: "다음" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "제출" })).not.toBeInTheDocument();
    // Correct option renders blue; the question is locked (options disabled).
    expect(option("1").className).toContain("is-correct");
    expect(option("3")).toBeDisabled();
  });

  it("the next question loads only after pressing Next", async () => {
    attempt.mockResolvedValueOnce(correctRes("A", 1));
    renderScreen();
    await screen.findByText("문제 A");
    await userEvent.click(option("1"));
    await userEvent.click(submitBtn());

    // Still on A after a correct answer — no auto-advance.
    await screen.findByRole("button", { name: "다음" });
    expect(screen.getByText("문제 A")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "다음" }));
    expect(await screen.findByText("문제 B")).toBeInTheDocument();
    // The new question starts fresh: Submit disabled again.
    expect(submitBtn()).toBeDisabled();
  });

  it("reaching the goal on the final correct answer shows completion", async () => {
    attempt
      .mockResolvedValueOnce(correctRes("A", 1))
      .mockResolvedValueOnce(correctRes("B", 2))
      .mockResolvedValueOnce(correctRes("C", 3));
    renderScreen();

    for (const q of ["A", "B", "C"]) {
      await screen.findByText(`문제 ${q}`);
      await userEvent.click(option("1"));
      await userEvent.click(submitBtn());
      const btn = await screen.findByRole("button", { name: q === "C" ? "완료" : "다음" });
      if (q === "C") {
        // The final step shows the same bottom sheet as Review — 다시 풀기 + 완료.
        const sheet = screen.getByRole("group", { name: "복습 완료!" });
        expect(sheet).toContainElement(btn);
        expect(within(sheet).getByRole("button", { name: "다시 풀기" })).toBeInTheDocument();
      } else {
        // …intermediate answers keep the inline 다음, with no sheet.
        expect(screen.queryByRole("group", { name: "복습 완료!" })).not.toBeInTheDocument();
      }
      await userEvent.click(btn);
    }
    // The first completion finalizes 3 correct answers and 30P (3 × 10).
    expect(await screen.findByTestId("complete")).toHaveTextContent("완료 3 30P");
  });

  it("다시 풀기 re-solves the set without changing the finalized count or points", async () => {
    attempt
      .mockResolvedValueOnce(correctRes("A", 1))
      .mockResolvedValueOnce(correctRes("B", 2))
      .mockResolvedValueOnce(correctRes("C", 3))
      // Retry: the server dedups, so each re-answer earns 0 and doesn't advance.
      .mockResolvedValueOnce(retryRes("A"))
      .mockResolvedValueOnce(retryRes("B"))
      .mockResolvedValueOnce(retryRes("C"));
    renderScreen();
    for (const q of ["A", "B", "C"]) {
      await screen.findByText(`문제 ${q}`);
      await userEvent.click(option("1"));
      await userEvent.click(submitBtn());
      await screen.findByRole("button", { name: q === "C" ? "완료" : "다음" });
      if (q !== "C") await userEvent.click(screen.getByRole("button", { name: "다음" }));
    }
    // Every attempt carries a learning_session_id (server dedups credit by it).
    const sessionId = attempt.mock.calls[0][1].learning_session_id;
    expect(sessionId).toBeTruthy();

    // 다시 풀기 → back to the first question, clean answer state, no summary yet.
    await userEvent.click(screen.getByRole("button", { name: "다시 풀기" }));
    await screen.findByText("문제 A");
    expect(submitBtn()).toBeDisabled();
    expect(screen.queryByTestId("complete")).not.toBeInTheDocument();

    // Re-solve all three; each re-answer reuses the SAME session id and earns 0.
    for (const q of ["A", "B", "C"]) {
      await screen.findByText(`문제 ${q}`);
      await userEvent.click(option("1"));
      await userEvent.click(submitBtn());
      const btn = await screen.findByRole("button", { name: q === "C" ? "완료" : "다음" });
      await userEvent.click(btn);
    }
    const calls = attempt.mock.calls;
    expect(calls[calls.length - 1][1].learning_session_id).toBe(sessionId);
    // The summary still shows the FIRST completion's 3 answers and 30P — the
    // retry earned nothing and must not have zeroed them out.
    expect(await screen.findByTestId("complete")).toHaveTextContent("완료 3 30P");
  });

  it("does not re-submit or double-count on a rapid double-tap of Submit", async () => {
    let resolve!: (v: unknown) => void;
    attempt.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    renderScreen();
    await screen.findByText("문제 A");
    await userEvent.click(option("1"));
    const btn = submitBtn();
    await userEvent.click(btn);
    await userEvent.click(btn); // second tap while the first is in flight
    resolve(correctRes("A", 1));
    await waitFor(() => expect(screen.getByTestId("counter")).toHaveTextContent("1/3"));
    // Exactly one request despite two taps.
    expect(attempt).toHaveBeenCalledTimes(1);
  });
});

/* ---- adaptive study sessions (/study-sessions) through the same screen ---- */

function quizActivity(id: string, over: Record<string, unknown> = {}) {
  return {
    activity_id: `act_${id}`,
    position: id.charCodeAt(0),
    phase: "practice",
    activity_kind: "quiz",
    review_kind: "none",
    status: "pending",
    content_version_id: `cv_${id}`,
    bookmarked: false,
    is_custom_practice: false,
    hints_used: 0,
    answer_revealed: false,
    attempts: [],
    attempts_left: 2,
    content: {
      answer_format: "single_choice",
      material_kind: "text",
      topik_section: "reading",
      topik_question_type: "reading_01",
      prompt: `문제 ${id}`,
      prompt_translation: null,
      content_html: null,
      image_url: null,
      choices: ["선택 1", "선택 2", "선택 3", "선택 4"],
      choice_keys: ["1", "2", "3", "4"],
      blanks: [],
    },
    reveal: null,
    ...over,
  };
}

const QUIZ_REVEAL = { answer_key: { correct_answer: "3" }, explanations: [] };

function topikSession(activities: unknown[]) {
  return {
    session_id: "ss_t",
    track: "topik",
    status: "active",
    current_revision: 1,
    learner_band: 3,
    requested_activity_count: 3,
    topik_section: "reading",
    topik_question_type: null,
    shortfall_reason: null,
    shortfall_message: null,
    started_at: "2026-09-26T00:00:00Z",
    activities,
  };
}

function studyRes(over: Record<string, unknown>) {
  return {
    attempt_no: 1,
    correct: false,
    replayed: false,
    activity_status: "attempted",
    attempts_left: 1,
    evidence_policy: "independent",
    reveal: null,
    daily_progress: null,
    completed_now: false,
    points_earned: 0,
    ...over,
  };
}

describe("SessionTopik — adaptive session", () => {
  beforeEach(() => {
    study.start.mockResolvedValue(topikSession([quizActivity("A"), quizActivity("B"), quizActivity("C")]));
  });

  it("takes the part's questions from the session and grades on the session", async () => {
    study.attempt.mockResolvedValue(
      studyRes({
        correct: true,
        activity_status: "completed",
        attempts_left: 0,
        reveal: QUIZ_REVEAL,
        completed_now: true,
        points_earned: 10,
        daily_progress: { track_id: "track_topik", target: 3, current: 1, achieved: false },
      }),
    );
    renderScreen();
    await screen.findByText("문제 A");
    expect(questions).not.toHaveBeenCalled();
    expect(study.start).toHaveBeenCalledWith(expect.objectContaining({ track: "topik", topik_section: "reading" }));
    await userEvent.click(option("3"));
    await userEvent.click(submitBtn());
    await waitFor(() =>
      expect(study.attempt).toHaveBeenCalledWith("ss_t", "act_A", expect.objectContaining({ answer: "3" })),
    );
    expect(attempt).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId("counter")).toHaveTextContent("1/3"));
    expect(screen.getByRole("button", { name: "다음" })).toBeInTheDocument();
  });

  it("sends a typed short answer: one blank as its text, several as a JSON object by label", async () => {
    const shortAnswer = (id: string, blanks: { label: string }[]) =>
      quizActivity(id, {
        content: {
          ...quizActivity(id).content,
          answer_format: "short_answer",
          topik_section: "writing",
          topik_question_type: "writing_51",
          choices: [],
          choice_keys: [],
          blanks,
        },
      });
    study.start.mockResolvedValue(
      topikSession([shortAnswer("A", [{ label: "" }]), shortAnswer("B", [{ label: "ㄱ" }, { label: "ㄴ" }])]),
    );
    study.attempt.mockResolvedValue(
      studyRes({
        correct: true,
        activity_status: "completed",
        attempts_left: 0,
        completed_now: true,
        points_earned: 10,
      }),
    );
    renderScreen();
    await screen.findByText("문제 A");
    await userEvent.type(screen.getByRole("textbox"), " 학교 ");
    await userEvent.click(submitBtn());
    await waitFor(() =>
      expect(study.attempt).toHaveBeenCalledWith("ss_t", "act_A", expect.objectContaining({ answer: "학교" })),
    );
    await userEvent.click(await screen.findByRole("button", { name: "다음" }));
    await screen.findByText("문제 B");
    const [first, second] = screen.getAllByRole("textbox");
    await userEvent.type(first, "가요");
    await userEvent.type(second, "와요");
    await userEvent.click(submitBtn());
    await waitFor(() => expect(study.attempt).toHaveBeenCalledTimes(2));
    expect(JSON.parse(study.attempt.mock.calls[1][2].answer)).toEqual({ ㄱ: "가요", ㄴ: "와요" });
  });

  it("bookmarks through the session activity, never by a question id", async () => {
    study.start.mockResolvedValue(topikSession([quizActivity("A", { bookmarked: true }), quizActivity("B")]));
    study.unbookmark.mockResolvedValue(undefined);
    study.bookmark.mockResolvedValue({});
    renderScreen();
    await screen.findByText("문제 A");
    const saved = screen.getByRole("button", { name: "저장 해제" });
    expect(saved).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(saved);
    await waitFor(() => expect(study.unbookmark).toHaveBeenCalledWith("ss_t", "act_A"));
    await userEvent.click(screen.getByRole("button", { name: "문제 저장" }));
    await waitFor(() => expect(study.bookmark).toHaveBeenCalledWith("ss_t", "act_A"));
    expect(quizBookmark.bookmark).not.toHaveBeenCalled();
    expect(quizBookmark.unbookmark).not.toHaveBeenCalled();
  });

  it("a second wrong answer shows the correct option and moves on, crediting nothing", async () => {
    study.attempt.mockResolvedValueOnce(studyRes({})).mockResolvedValueOnce(
      studyRes({
        attempt_no: 2,
        activity_status: "completed",
        attempts_left: 0,
        reveal: QUIZ_REVEAL,
        evidence_policy: "retry",
      }),
    );
    renderScreen();
    await screen.findByText("문제 A");
    await userEvent.click(option("1"));
    await userEvent.click(submitBtn());
    await waitFor(() => expect(option("1")).toHaveClass("is-wrong"));
    // First wrong: retry in place, as before.
    expect(screen.queryByRole("button", { name: "다음" })).not.toBeInTheDocument();
    await userEvent.click(option("2"));
    await userEvent.click(submitBtn());
    // Second wrong: the item closes, the right option is shown, Next appears.
    await waitFor(() => expect(option("3")).toHaveClass("is-correct"));
    expect(option("2")).toHaveClass("is-wrong");
    expect(toastShow).toHaveBeenCalledWith(expect.stringContaining("정답"));
    // No retry is offered any more, so the header no longer says "try again".
    expect(screen.getByText("정답을 확인해 보세요")).toBeInTheDocument();
    expect(screen.getByTestId("counter")).toHaveTextContent("0/3");
    await userEvent.click(screen.getByRole("button", { name: "다음" }));
    expect(await screen.findByText("문제 B")).toBeInTheDocument();
  });

  it("resumes the server session at its first open question", async () => {
    study.start.mockResolvedValue(
      topikSession([
        quizActivity("A", {
          status: "completed",
          attempts: [{ attempt_no: 1, correct: true, graded_at: "" }],
          reveal: QUIZ_REVEAL,
        }),
        quizActivity("B"),
        quizActivity("C"),
      ]),
    );
    renderScreen();
    expect(await screen.findByText("문제 B")).toBeInTheDocument();
  });
});

describe("SessionTopik — listening the server cannot serve", () => {
  it("shows the server's reason with a way back instead of a retry that is refused again", async () => {
    // Listening is refused with listening_audio_unavailable (no recorded
    // audio): the screen used to say "couldn't load" and offer 다시 시도,
    // which only ever got the same 422.
    questions.mockRejectedValue(
      new ApiError(422, "validation_error", "Listening questions can't be generated", {
        reason: "listening_audio_unavailable",
      }),
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter(
      [
        { path: "/prev", element: <p>practice page</p> },
        { path: "/", element: <SessionTopik /> },
      ],
      { initialEntries: ["/prev", { pathname: "/", state: { section: "listening" } }], initialIndex: 1 },
    );
    render(
      <InLanguage language="ko">
        <QueryClientProvider client={qc}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </InLanguage>,
    );
    expect(
      await screen.findByText("지금은 음성이 있는 듣기 문제가 없어요. 읽기 문제를 풀어 보세요."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "다시 시도" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "뒤로 가기" }));
    expect(await screen.findByText("practice page")).toBeInTheDocument();
  });
});
