import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const { summary } = vi.hoisted(() => ({ summary: vi.fn() }));
vi.mock("../api/endpoints", () => ({ dashboardApi: { summary } }));

import { Personalized } from "./Personalized";
import { InLanguage } from "../test/InLanguage";
import { ko } from "../i18n/locales/ko";

describe("Practice — the chatbot button's place", () => {
  it("is on the rail after the review card, not over the page, so a short screen cannot put it on the review buttons", async () => {
    summary.mockResolvedValue({
      user_id: "u1",
      streak_days: 0,
      last_study_date: null,
      today_minutes: 0,
      studied_today: false,
      paywall_required: false,
      tracks: [],
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <InLanguage language="ko">
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={["/recommend"]}>
            <Personalized />
          </MemoryRouter>
        </QueryClientProvider>
      </InLanguage>,
    );
    const fab = await screen.findByRole("button", { name: ko.personalized.chatbotA11y });
    const rail = fab.parentElement!;
    expect(rail).toHaveClass("plearn__fab-rail");
    // The rail is in the scrolling body, after the band — it follows the
    // review card in the flow instead of being pinned over it.
    expect(rail.closest(".plearn__body")).not.toBeNull();
    expect(rail.previousElementSibling).toHaveClass("plearn__scene");
  });
});
