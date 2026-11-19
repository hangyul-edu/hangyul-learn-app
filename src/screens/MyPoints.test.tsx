import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PointsHistoryResponse, PointTransaction } from "../lib/types";

vi.mock("../api/endpoints", () => ({
  gameApi: { points: vi.fn(), pointsHistory: vi.fn() },
}));
let mockLang: "ko" | "en" = "ko";
vi.mock("../hooks/auth", () => ({ useAuth: () => ({ me: { app_language: mockLang } }) }));

import { gameApi } from "../api/endpoints";
import { MyPoints } from "./MyPoints";
import { InLanguage } from "../test/InLanguage";

const api = gameApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

const tx = (
  id: string,
  reason: string,
  amount: number,
  occurred_at: string,
  detail: Record<string, unknown> | null = null,
): PointTransaction => ({ event_id: id, reason, amount, occurred_at, detail });

// Newest-first, spanning July and June.
const history: PointsHistoryResponse = {
  next_cursor: null,
  items: [
    tx("e1", "attendance_streak_bonus", 10, "2026-07-17T12:00:00Z", { streak_days: 7 }),
    tx("e2", "attendance", 5, "2026-07-17T11:00:00Z", { kind: "daily" }),
    tx("e3", "lecture_complete", 100, "2026-07-16T12:00:00Z", { track: "track_topik" }),
    tx("e4", "sentence_complete", 10, "2026-06-15T12:00:00Z", { item_type: "question" }),
    tx("e5", "saved_sentence_review", 5, "2026-06-14T12:00:00Z", { item_type: "sentence" }),
  ],
};

function renderPoints(uiLanguage: "ko" | "en" = mockLang) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    // Mirrors <LanguageSync>: the provider adopts the profile language unless
    // the viewer has made a local choice (`uiLanguage`).
    <InLanguage language={uiLanguage}>
      <QueryClientProvider client={qc}>
        <MyPoints />
      </QueryClientProvider>
    </InLanguage>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockLang = "ko";
  api.points.mockResolvedValue({ user_id: "u", season_points: 1000 });
  api.pointsHistory.mockResolvedValue(history);
});

describe("My Points screen", () => {
  it("shows the current-league label (not a season label) and the API total with separators + p", async () => {
    renderPoints();
    // LEG-022 (1526:23023) — "리그 포인트", not the "이번 리그 포인트" the app
    // had, and not a season label either.
    expect(await screen.findByText("리그 포인트")).toBeInTheDocument();
    expect(screen.queryByText("이번 리그 포인트")).not.toBeInTheDocument();
    expect(screen.queryByText("이번 시즌 포인트")).not.toBeInTheDocument();
    // Thousands-separated total from the API + soft 'p' suffix.
    expect(screen.getByText("1,000")).toBeInTheDocument();
    expect(screen.getByText("p")).toBeInTheDocument();
  });

  it("total comes from the API summary, not the sum of loaded transactions", async () => {
    // Items sum to 130, but the current-league total is the authoritative 1000.
    renderPoints();
    expect(await screen.findByText("1,000")).toBeInTheDocument();
    expect(screen.queryByText("130")).not.toBeInTheDocument();
  });

  it("groups transactions by local month, newest month first", async () => {
    renderPoints();
    await screen.findByText("리그 포인트");
    const headings = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(headings).toEqual(["2026년 7월", "2026년 6월"]);
    // Within July, newest first (streak bonus before daily).
    const julyList = screen.getAllByRole("list")[0];
    const rows = within(julyList).getAllByRole("listitem");
    expect(within(rows[0]).getByText("연속 7일 출석 보너스")).toBeInTheDocument();
    expect(within(rows[1]).getByText("일일 출석")).toBeInTheDocument();
  });

  it("maps each reason to a title + description from the persisted detail", async () => {
    renderPoints();
    await screen.findByText("리그 포인트");
    // Attendance streak
    expect(screen.getAllByText("출석 체크").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("연속 7일 출석 보너스")).toBeInTheDocument();
    // Course
    expect(screen.getByText("강의 시청")).toBeInTheDocument();
    expect(screen.getByText("강의 시청 완료")).toBeInTheDocument();
    // Customized learning (question)
    expect(screen.getByText("맞춤 학습")).toBeInTheDocument();
    expect(screen.getByText("문제 학습 완료")).toBeInTheDocument();
    // Review (sentence)
    expect(screen.getByText("복습")).toBeInTheDocument();
    expect(screen.getByText("문장 복습 완료")).toBeInTheDocument();
  });

  it("groups the total and amounts the app language's way, not the device's", async () => {
    // A device set to German formats a bare toLocaleString() as "1.234".
    const native = Number.prototype.toLocaleString;
    const spy = vi.spyOn(Number.prototype, "toLocaleString").mockImplementation(function (
      this: number,
      locales?: Intl.LocalesArgument,
      options?: Intl.NumberFormatOptions,
    ) {
      return native.call(this, locales ?? "de-DE", options);
    });
    try {
      api.points.mockResolvedValue({ user_id: "u", season_points: 12345 });
      api.pointsHistory.mockResolvedValue({
        next_cursor: null,
        items: [tx("e9", "level_up", 1500, "2026-07-17T12:00:00Z", { level: 3 })],
      });
      renderPoints();
      expect(await screen.findByText("12,345")).toBeInTheDocument();
      expect(await screen.findByText("+1,500 P")).toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
  });

  it("renders each transaction's persisted amount + date, and an a11y label", async () => {
    renderPoints();
    await screen.findByText("리그 포인트");
    expect(screen.getByText("+100 P")).toBeInTheDocument();
    expect(screen.getAllByText("+5 P")).toHaveLength(2); // daily attendance + review
    const streakRow = screen.getByText("연속 7일 출석 보너스").closest("li")!;
    expect(within(streakRow).getByText("+10 P")).toBeInTheDocument();
    const label = streakRow.getAttribute("aria-label") ?? "";
    expect(label).toContain("출석 체크");
    expect(label).toContain("10포인트");
  });

  it("shows 0 p for a new league while still listing prior-league history", async () => {
    api.points.mockResolvedValue({ user_id: "u", season_points: 0 });
    renderPoints();
    expect(await screen.findByText("0")).toBeInTheDocument();
    // History from previous weekly leagues is still visible.
    expect(screen.getByText("강의 시청")).toBeInTheDocument();
  });

  it("does not flash 0 p while the total is loading", async () => {
    let resolve!: (v: { user_id: string; season_points: number }) => void;
    api.points.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    renderPoints();
    expect(screen.queryByText("리그 포인트")).not.toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    resolve({ user_id: "u", season_points: 1000 });
    expect(await screen.findByText("1,000")).toBeInTheDocument();
  });

  it("renders the empty state after a successful empty response", async () => {
    api.pointsHistory.mockResolvedValue({ items: [], next_cursor: null });
    renderPoints();
    expect(await screen.findByText("아직 이번 리그에서 적립된 포인트가 없어요")).toBeInTheDocument();
  });

  it("shows a retryable error when the total fails", async () => {
    api.points.mockRejectedValueOnce(new Error("boom"));
    renderPoints();
    const retry = await screen.findByRole("button", { name: "다시 시도" });
    api.points.mockResolvedValue({ user_id: "u", season_points: 1000 });
    await userEvent.click(retry);
    expect(await screen.findByText("1,000")).toBeInTheDocument();
  });

  it("renders English chrome + copy for an English user", async () => {
    mockLang = "en";
    renderPoints();
    expect(await screen.findByText("League Points")).toBeInTheDocument();
    expect(screen.getByText("July 2026")).toBeInTheDocument();
    // A lecture is a "class" and 맞춤 학습 is "Practice", as in the League
    // guide; a "course" is a group of series, never what earned the points.
    expect(screen.getByText("Class completed")).toBeInTheDocument();
    expect(screen.queryByText("Course completed")).not.toBeInTheDocument();
    expect(screen.queryByText("Customized Learning")).not.toBeInTheDocument();
    expect(screen.getAllByText("Practice").length).toBeGreaterThan(0);
    expect(screen.getByText("7-day attendance streak bonus")).toBeInTheDocument();
  });

  it("dates follow the UI language, not the profile's app_language", async () => {
    // Regression: dates read me.app_language, so a viewer who switched the UI
    // to Korean locally got "July 2026" headers under Korean copy.
    mockLang = "en"; // profile
    renderPoints("ko"); // local choice
    expect(await screen.findByText("리그 포인트")).toBeInTheDocument();
    expect(screen.getByText("2026년 7월")).toBeInTheDocument();
    expect(screen.queryByText("July 2026")).not.toBeInTheDocument();
  });

  it("paginates on sentinel intersection, appending without duplicates", async () => {
    let trigger: () => void = () => {};
    (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = class {
      constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
        trigger = () => cb([{ isIntersecting: true }]);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    } as unknown as typeof IntersectionObserver;

    api.pointsHistory.mockReset();
    api.pointsHistory
      .mockResolvedValueOnce({ items: history.items.slice(0, 3), next_cursor: "C2" })
      .mockResolvedValue({ items: history.items.slice(3), next_cursor: null });

    renderPoints();
    await screen.findByText("강의 시청"); // page 1 present
    expect(screen.queryByText("문제 학습 완료")).not.toBeInTheDocument();
    trigger();
    expect(await screen.findByText("문제 학습 완료")).toBeInTheDocument();
    // No duplicate rows after append.
    expect(screen.getAllByText("강의 시청")).toHaveLength(1);
  });
});
