import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { InLanguage } from "../test/InLanguage";

/* -------------------------------- mocks --------------------------------- */
const { summary, mine } = vi.hoisted(() => ({ summary: vi.fn(), mine: vi.fn() }));
vi.mock("../api/endpoints", () => ({
  dashboardApi: { summary },
  subApi: { mine },
  notifApi: { unread: vi.fn().mockResolvedValue({ has_unread: false }) },
}));
vi.mock("../hooks/auth", () => ({ useAuth: () => ({ me: { app_language: "ko" } }) }));

import { Home } from "./Home";

function Loc() {
  const l = useLocation();
  return (
    <div data-testid="loc">
      {l.pathname}
      {JSON.stringify((l.state as unknown) ?? null)}
    </div>
  );
}

const track = (category: "conversation" | "topik", name: string) => ({
  track_id: `t_${category}`,
  category,
  display_order: 1,
  name,
  level: 1,
  level_label: "Lv.1",
  next_lesson_id: null,
  goal: { key: "daily", label: "하루 목표", target: 5, current: 0, achieved: false },
});

function renderHome() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    // Assertions below are written against the Korean design frames.
    <InLanguage language="ko">
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/home"]}>
          <Routes>
            <Route
              path="/home"
              element={
                <>
                  <Home />
                  <Loc />
                </>
              }
            />
            <Route
              path="/session/topik"
              element={
                <>
                  <div>TOPIK SESSION</div>
                  <Loc />
                </>
              }
            />
            <Route
              path="/session/conversation"
              element={
                <>
                  <div>CONVERSATION SESSION</div>
                  <Loc />
                </>
              }
            />
            <Route path="/subscription/start" element={<div>SUBSCRIPTION</div>} />
            <Route path="/account/payment" element={<div>PAYMENT</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </InLanguage>,
  );
  return { ...view, qc };
}

beforeEach(() => {
  vi.clearAllMocks();
  mine.mockResolvedValue({ status: "expired" });
  summary.mockResolvedValue({
    user_id: "u1",
    streak_days: 2,
    last_study_date: null,
    today_minutes: 0,
    studied_today: false,
    paywall_required: false,
    tracks: [track("conversation", "회화"), track("topik", "TOPIK")],
  });
});

describe("Home — TOPIK part-selection gating", () => {
  it("conversation start navigates directly, with no part modal", async () => {
    renderHome();
    await userEvent.click(await screen.findByRole("button", { name: "바로 시작하기" }));
    await waitFor(() => expect(screen.getByText("CONVERSATION SESSION")).toBeInTheDocument());
    expect(screen.queryByText("학습할 파트를 선택하세요")).not.toBeInTheDocument();
  });

  it("TOPIK start opens the part modal, then navigates with the chosen section", async () => {
    renderHome();
    await screen.findByRole("button", { name: "바로 시작하기" });
    await userEvent.click(screen.getByRole("tab", { name: "TOPIK" }));
    await userEvent.click(screen.getByRole("button", { name: "바로 시작하기" }));
    expect(await screen.findByText("학습할 파트를 선택하세요")).toBeInTheDocument();
    expect(screen.getByTestId("loc")).toHaveTextContent("/home"); // no nav yet

    // The TOPIK track is at grade 1 (TOPIK I): no writing section to offer.
    expect(screen.queryByRole("radio", { name: "쓰기" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "읽기" }));
    await userEvent.click(screen.getByRole("button", { name: /시작할게요/ }));
    await waitFor(() => expect(screen.getByText("TOPIK SESSION")).toBeInTheDocument());
    expect(screen.getByTestId("loc")).toHaveTextContent('"section":"reading"');
  });
});

describe("Home — track tabs", () => {
  it("still marks the shown track's tab when a refetch drops the one chosen", async () => {
    const { qc } = renderHome();
    await userEvent.click(await screen.findByRole("tab", { name: "TOPIK" }));
    expect(screen.getByRole("tab", { name: "TOPIK" })).toHaveAttribute("aria-selected", "true");

    summary.mockResolvedValue({
      user_id: "u1",
      streak_days: 2,
      last_study_date: null,
      today_minutes: 0,
      studied_today: false,
      paywall_required: false,
      tracks: [track("conversation", "회화")],
    });
    await act(() => qc.invalidateQueries());
    await waitFor(() => expect(screen.queryByRole("tab", { name: "TOPIK" })).not.toBeInTheDocument());
    expect(screen.getByRole("tab", { name: "실전 회화" })).toHaveAttribute("aria-selected", "true");
  });
});

const doneTracks = () => ({
  user_id: "u1",
  streak_days: 2,
  last_study_date: null,
  today_minutes: 0,
  studied_today: false,
  paywall_required: false,
  tracks: [
    {
      ...track("conversation", "회화"),
      goal: { key: "daily", label: "하루 목표", target: 5, current: 5, achieved: true },
    },
    { ...track("topik", "TOPIK"), goal: { key: "daily", label: "하루 목표", target: 5, current: 5, achieved: true } },
  ],
});

describe("Home — additional learning after the daily goal is 100%", () => {
  it("Conversation: opens the count modal, then starts an additional session with the chosen count", async () => {
    summary.mockResolvedValue(doneTracks());
    renderHome();
    // The CTA keeps the in-progress wording once the goal is done —
    // 1825:26963 reads 이어서 학습하기 in the 100% frame. Tapping it still
    // opens the additional-learning flow, which is what this asserts.
    await userEvent.click(await screen.findByRole("button", { name: "이어서 학습하기" }));
    expect(await screen.findByText(/추가할 문장 수를 선택해 주세요/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "10개" }));
    await userEvent.click(screen.getByRole("button", { name: /시작할게요/ }));
    await waitFor(() => expect(screen.getByText("CONVERSATION SESSION")).toBeInTheDocument());
    expect(screen.getByTestId("loc")).toHaveTextContent('"additionalCount":10');
  });

  it("TOPIK: section modal first, THEN the count modal, then starts with both", async () => {
    summary.mockResolvedValue(doneTracks());
    renderHome();
    await screen.findByRole("button", { name: "이어서 학습하기" }); // wait for load
    await userEvent.click(screen.getByRole("tab", { name: "TOPIK" }));
    await userEvent.click(screen.getByRole("button", { name: "이어서 학습하기" }));

    // Section first — the count modal is NOT shown yet.
    expect(await screen.findByText("학습할 파트를 선택하세요")).toBeInTheDocument();
    expect(screen.queryByText(/추가할 문제 수를 선택해 주세요/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "읽기" }));
    await userEvent.click(screen.getByRole("button", { name: /시작할게요/ }));

    // Now the count modal.
    expect(await screen.findByText(/추가할 문제 수를 선택해 주세요/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "15개" }));
    await userEvent.click(screen.getByRole("button", { name: /시작할게요/ }));

    await waitFor(() => expect(screen.getByText("TOPIK SESSION")).toBeInTheDocument());
    expect(screen.getByTestId("loc")).toHaveTextContent('"section":"reading"');
    expect(screen.getByTestId("loc")).toHaveTextContent('"additionalCount":15');
  });

  it("a suspended member's band leads to the open payment, not to subscribing", async () => {
    mine.mockResolvedValue({ status: "suspended" });
    summary.mockResolvedValue({ ...doneTracks(), paywall_required: true });
    renderHome();
    await userEvent.click(await screen.findByRole("button", { name: /결제 완료하기/ }));
    expect(await screen.findByText("PAYMENT")).toBeInTheDocument();
  });

  it("unsubscribed: Start goes to the subscription screen and creates no session", async () => {
    summary.mockResolvedValue({ ...doneTracks(), paywall_required: true });
    renderHome();
    await userEvent.click(await screen.findByRole("button", { name: "이어서 학습하기" }));
    await screen.findByText(/추가할 문장 수를 선택해 주세요/);
    await userEvent.click(screen.getByRole("button", { name: /시작할게요/ }));
    await waitFor(() => expect(screen.getByText("SUBSCRIPTION")).toBeInTheDocument());
    expect(screen.queryByText("CONVERSATION SESSION")).not.toBeInTheDocument();
  });
});
