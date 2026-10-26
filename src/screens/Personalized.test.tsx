import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

/* -------------------------------- mocks --------------------------------- */
const { summary } = vi.hoisted(() => ({ summary: vi.fn() }));
vi.mock("../api/endpoints", () => ({ dashboardApi: { summary } }));

import { Personalized } from "./Personalized";
import { InLanguage } from "../test/InLanguage";

function Loc() {
  const l = useLocation();
  return (
    <div data-testid="loc">
      {l.pathname}
      {l.search}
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

function renderPage(entry = "/recommend") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <InLanguage language="ko">
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route
              path="/recommend"
              element={
                <>
                  <Personalized />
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
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </InLanguage>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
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

describe("Personalized — opening on a track", () => {
  it("opens on the first track by default", async () => {
    renderPage();
    expect(await screen.findByRole("tab", { name: /회화/ })).toHaveAttribute("aria-selected", "true");
  });

  it("opens on the track named in ?track= (links from notifications and the retired Learn screens)", async () => {
    renderPage("/recommend?track=topik");
    expect(await screen.findByRole("tab", { name: "TOPIK" })).toHaveAttribute("aria-selected", "true");
    // The member's own choice wins after that.
    await userEvent.click(screen.getByRole("tab", { name: /회화/ }));
    expect(screen.getByRole("tab", { name: /회화/ })).toHaveAttribute("aria-selected", "true");
  });

  it("falls back to the first track for a track the member does not have", async () => {
    renderPage("/recommend?track=writing");
    expect(await screen.findByRole("tab", { name: /회화/ })).toHaveAttribute("aria-selected", "true");
  });
});

describe("Personalized — no proficiency entry", () => {
  it("offers no 내 실력 보기 menu", async () => {
    renderPage();
    await screen.findByRole("button", { name: "바로 시작하기" });
    expect(screen.queryByText("내 실력 보기")).not.toBeInTheDocument();
  });
});

describe("Personalized — TOPIK part-selection gating", () => {
  it("conversation start navigates directly, with no part modal", async () => {
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "바로 시작하기" }));
    await waitFor(() => expect(screen.getByText("CONVERSATION SESSION")).toBeInTheDocument());
    expect(screen.queryByText("학습할 파트를 선택하세요")).not.toBeInTheDocument();
  });

  it("TOPIK start opens the part modal instead of navigating", async () => {
    renderPage();
    await screen.findByRole("button", { name: "바로 시작하기" });
    await userEvent.click(screen.getByRole("tab", { name: "TOPIK" })); // switch to TOPIK tab
    await userEvent.click(screen.getByRole("button", { name: "바로 시작하기" }));
    expect(await screen.findByText("학습할 파트를 선택하세요")).toBeInTheDocument();
    // Did NOT navigate.
    expect(screen.getByTestId("loc")).toHaveTextContent("/recommend");
    expect(screen.queryByText("TOPIK SESSION")).not.toBeInTheDocument();
  });

  it("navigates to the TOPIK session with the chosen section after 시작할게요", async () => {
    renderPage();
    await screen.findByRole("button", { name: "바로 시작하기" });
    await userEvent.click(screen.getByRole("tab", { name: "TOPIK" }));
    await userEvent.click(screen.getByRole("button", { name: "바로 시작하기" }));
    await screen.findByText("학습할 파트를 선택하세요");
    await userEvent.click(screen.getByRole("radio", { name: "읽기" }));
    await userEvent.click(screen.getByRole("button", { name: /시작할게요/ }));
    await waitFor(() => expect(screen.getByText("TOPIK SESSION")).toBeInTheDocument());
    expect(screen.getByTestId("loc")).toHaveTextContent('"section":"reading"');
  });

  it("closing the modal starts no session and stays on the page", async () => {
    renderPage();
    await screen.findByRole("button", { name: "바로 시작하기" });
    await userEvent.click(screen.getByRole("tab", { name: "TOPIK" }));
    await userEvent.click(screen.getByRole("button", { name: "바로 시작하기" }));
    await screen.findByText("학습할 파트를 선택하세요");
    await userEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(screen.queryByText("학습할 파트를 선택하세요")).not.toBeInTheDocument();
    expect(screen.getByTestId("loc")).toHaveTextContent("/recommend");
    expect(screen.queryByText("TOPIK SESSION")).not.toBeInTheDocument();
  });
});
