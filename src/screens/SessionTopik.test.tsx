import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryRouter } from "react-router-dom";

vi.mock("../components/SessionChrome", () => ({
  SessionChrome: ({
    children,
    panel,
    onBack,
    correct,
    total,
  }: {
    children: React.ReactNode;
    panel?: React.ReactNode;
    onBack?: () => void;
    correct?: number;
    total?: number;
  }) => (
    <div>
      <button aria-label="뒤로" onClick={onBack} />
      <span data-testid="goal">{`${correct}/${total}`}</span>
      {panel}
      {children}
    </div>
  ),
}));
vi.mock("../components/SessionCompleteModal", () => ({ SessionCompleteModal: () => null }));
const { toastShow, auth } = vi.hoisted(() => ({ toastShow: vi.fn(), auth: { premium: true } }));
vi.mock("../hooks/toast", () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn(), show: toastShow }) }));
vi.mock("../hooks/auth", () => ({
  useAuth: () => ({
    me: { app_language: "ko", membership: { tier: "free", is_premium: auth.premium, expires_at: null } },
  }),
}));

const { questions, topikTypes, summary, attempt, audio, recordSession } = vi.hoisted(() => ({
  questions: vi.fn(),
  topikTypes: vi.fn(),
  summary: vi.fn(),
  attempt: vi.fn(),
  audio: vi.fn(),
  recordSession: vi.fn(),
}));
vi.mock("../api/endpoints", () => ({
  recApi: { questions, topikQuestionTypes: topikTypes },
  quizApi: { attempt, audio, bookmark: vi.fn(), unbookmark: vi.fn() },
  dashboardApi: { summary },
  learnApi: { recordSession },
}));

import { ApiError } from "../lib/http";
import { SessionTopik } from "./SessionTopik";
import { InLanguage } from "../test/InLanguage";

const KEY = "hangyul.session.topik.v1";

const WRITING = {
  quiz_id: "q_essay",
  question_type: "writing_opinion_essay",
  prompt: "자신의 생각을 600~700자로 쓰십시오.",
  level: 5,
  material: { kind: "text", html: null, image_url: null, audio: null },
  answer: { format: "free_response", choices: [], blanks: [], min_length: 600, max_length: 700 },
};

function renderScreen(qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const router = createMemoryRouter([{ path: "/", element: <SessionTopik /> }], {
    initialEntries: [{ pathname: "/", state: { section: "writing" } }],
  });
  return render(
    <InLanguage language="ko">
      <QueryClientProvider client={qc}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </InLanguage>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  auth.premium = true;
  summary.mockResolvedValue({
    tracks: [{ category: "topik", level: 5, goal: { target: 3, current: 0, achieved: false } }],
  });
  topikTypes.mockResolvedValue({ section: "writing", items: [] });
  questions.mockResolvedValue({ items: [WRITING] });
});
afterEach(() => vi.restoreAllMocks());

describe("SessionTopik — draft persistence + refresh restore", () => {
  it("restores the session and the writing draft on refresh without regenerating", async () => {
    const first = renderScreen();
    const area = await screen.findByRole("textbox");
    await userEvent.type(area, "내 생각은");
    expect(questions).toHaveBeenCalledTimes(1);

    // Wait until the debounced snapshot has captured the typed draft.
    await waitFor(() => {
      const raw = sessionStorage.getItem(KEY);
      expect(raw && JSON.parse(raw).drafts.q_essay?.text).toBe("내 생각은");
    });

    // Simulate a page refresh: tear down and mount a fresh tree.
    first.unmount();
    questions.mockClear();
    renderScreen();

    // The same item + draft are restored; no new questions are requested.
    const restored = await screen.findByRole("textbox");
    expect(restored).toHaveValue("내 생각은");
    expect(questions).not.toHaveBeenCalled();
  });

  it("requests a fresh set when there is no saved session", async () => {
    renderScreen();
    await screen.findByRole("textbox");
    expect(questions).toHaveBeenCalledTimes(1);
  });
});

describe("SessionTopik — the daily goal after a refresh", () => {
  const saveYesterdaysSession = () =>
    sessionStorage.setItem(
      KEY,
      JSON.stringify({
        section: "writing",
        items: [WRITING],
        idx: 0,
        drafts: {},
        correct: [],
        attempted: [],
        typeCode: null,
        goalCurrent: 2,
        goalTarget: 3,
      }),
    );

  it("takes today's progress from the fresh dashboard, not the saved session", async () => {
    saveYesterdaysSession();
    summary.mockResolvedValue({
      tracks: [{ category: "topik", level: 5, goal: { target: 5, current: 0, achieved: false } }],
    });
    renderScreen();
    await screen.findByRole("textbox");
    await waitFor(() => expect(screen.getByTestId("goal")).toHaveTextContent("0/5"));
  });

  it("keeps the saved progress when the dashboard cannot be loaded", async () => {
    saveYesterdaysSession();
    summary.mockRejectedValue(new Error("offline"));
    renderScreen();
    await screen.findByRole("textbox");
    expect(screen.getByTestId("goal")).toHaveTextContent("2/3");
  });

  it("waits for a stale cached dashboard to refresh before restoring progress", async () => {
    saveYesterdaysSession();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(
      ["dashboard"],
      { tracks: [{ category: "topik", level: 5, goal: { target: 3, current: 1, achieved: false } }] },
      { updatedAt: 0 },
    );
    summary.mockResolvedValue({
      tracks: [{ category: "topik", level: 5, goal: { target: 3, current: 2, achieved: false } }],
    });
    renderScreen(qc);
    await screen.findByRole("textbox");
    await waitFor(() => expect(screen.getByTestId("goal")).toHaveTextContent("2/3"));
  });
});

describe("SessionTopik — the question-type picker is premium-only (TAL-016)", () => {
  it("shows a premium member the picker", async () => {
    renderScreen();
    await screen.findByRole("textbox");
    expect(screen.getByRole("button", { name: /문제 유형을 선택해보세요/ })).toHaveAttribute(
      "aria-haspopup",
      "listbox",
    );
    expect(screen.queryByText("★ 프리미엄 전용")).not.toBeInTheDocument();
  });

  it("locks it for a regular member, and a tap only raises the premium tag", async () => {
    auth.premium = false;
    renderScreen();
    await screen.findByRole("textbox");
    expect(screen.queryByText("★ 프리미엄 전용")).not.toBeInTheDocument();
    const field = screen.getByRole("button", { name: /문제 유형을 선택해보세요/ });
    expect(field).not.toHaveAttribute("aria-haspopup");
    expect(field).toHaveTextContent("🔒 더 집중해서 풀어보고 싶은 문제 유형을 선택해보세요");
    await userEvent.click(field);
    expect(screen.getByText("★ 프리미엄 전용")).toBeInTheDocument();
    expect(toastShow).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(questions).toHaveBeenCalledTimes(1);
    expect(questions.mock.calls[0][0]).not.toHaveProperty("topik_question_type");
  });

  it("never scopes a restored set to a type for a regular member", async () => {
    auth.premium = false;
    sessionStorage.setItem(
      KEY,
      JSON.stringify({
        section: "writing",
        items: [WRITING],
        idx: 0,
        drafts: {},
        correct: [],
        attempted: [],
        typeCode: "writing_51_52",
      }),
    );
    renderScreen();
    await screen.findByRole("textbox");
    await waitFor(() => {
      const raw = sessionStorage.getItem(KEY);
      expect(raw && JSON.parse(raw).typeCode).toBeNull();
    });
  });
});

describe("SessionTopik — cp_G_01_modals around the session", () => {
  it("leaves at once when no question ever loaded: nothing is open to confirm quitting", async () => {
    questions.mockRejectedValue(new Error("offline"));
    renderScreen();
    await screen.findByRole("button", { name: /다시 시도/ });
    await userEvent.click(screen.getByRole("button", { name: "뒤로" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("asks before leaving with questions still open (1:5529), and 조금 더 해볼래요 stays", async () => {
    renderScreen();
    await screen.findByRole("textbox");
    await userEvent.click(screen.getByRole("button", { name: "뒤로" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("아직 조금 남아있지만, 학습을 종료하시겠어요?");
    expect(dialog).toHaveTextContent("끝까지 해내면 오늘이 더 뿌듯해질 거예요");
    expect(screen.getByRole("button", { name: "조금 더 해볼래요" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "지금 그만할래요" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "조금 더 해볼래요" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    expect(recordSession).not.toHaveBeenCalled();
  });

  it("shows 채점 중이에요 (2677:26028) while a writing answer is being graded, and nothing else", async () => {
    questions.mockResolvedValue({ items: [{ ...WRITING, answer: { ...WRITING.answer, min_length: 1 } }] });
    let settle!: (value: unknown) => void;
    attempt.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    renderScreen();
    await userEvent.type(await screen.findByRole("textbox"), "답안");
    await userEvent.click(screen.getByRole("button", { name: "제출" }));
    const wait = await screen.findByRole("dialog", { name: "채점 중이에요" });
    expect(wait).toHaveAttribute("aria-busy", "true");
    expect(wait).toHaveTextContent("AI가 답안을 꼼꼼히 채점하고 있어요 잠시만 기다려 주세요");
    expect(wait.querySelector("button")).toBeNull();
    settle({
      attempt_id: "att_1",
      quiz_id: "q_essay",
      correct: null,
      writing: { score: 70, max_score: 100, grammar_issues: [], suggestions: [] },
      completed_now: true,
      points_earned: 50,
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "채점 중이에요" })).not.toBeInTheDocument());
  });

  it("keeps the typed answer when the server cannot score writing, and goes on to the next question", async () => {
    const short = { ...WRITING, answer: { ...WRITING.answer, min_length: 1 } };
    questions.mockResolvedValue({ items: [short, { ...short, quiz_id: "q_2", prompt: "두 번째 문제" }] });
    attempt.mockRejectedValue(new ApiError(503, "llm.not_configured", ""));
    renderScreen();
    await userEvent.type(await screen.findByRole("textbox"), "답안");
    await userEvent.click(screen.getByRole("button", { name: "제출" }));

    const next = await screen.findByRole("button", { name: "다음" });
    expect(screen.getByRole("textbox")).toHaveValue("답안");
    expect(screen.getByText(/쓰기 채점은 아직/)).toBeInTheDocument();
    await userEvent.click(next);
    expect(await screen.findByText("두 번째 문제")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue("");
  });
});
