import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nProvider } from "../i18n";
import { QUERY_KEYS } from "../api/queries";
import type { LearningPreferences } from "../lib/types";

vi.mock("../hooks/toast", () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn() }) }));

const { learning, updateLearningOrder } = vi.hoisted(() => ({
  learning: vi.fn(),
  updateLearningOrder: vi.fn(),
}));
vi.mock("../api/endpoints", () => ({ settingsApi: { learning, updateLearningOrder } }));

import { PersonalizedSettings } from "./PersonalizedSettings";

// A free member: Track Settings caps the daily goal at daily_goal_limit.
const PREFS: LearningPreferences = {
  categories: [
    { category: "conversation", level: 2, daily_goal: 5, max_level: 10, display_order: 1 },
    { category: "topik", level: 1, daily_goal: 5, max_level: 6, display_order: 2 },
  ] as LearningPreferences["categories"],
  daily_goal_limit: 5,
};

beforeEach(() => {
  vi.clearAllMocks();
  learning.mockResolvedValue(PREFS);
});

describe("PersonalizedSettings reorder", () => {
  // Regression: the optimistic entry was just { categories }, so until the
  // save answered the cached daily_goal_limit was gone and Track Settings let
  // a free member pick any goal (the save then failed with a raw 422).
  it("keeps the rest of the cached preferences while a reorder is saving", async () => {
    updateLearningOrder.mockReturnValue(new Promise(() => {}));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <I18nProvider language="ko">
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <PersonalizedSettings />
          </MemoryRouter>
        </QueryClientProvider>
      </I18nProvider>,
    );
    const handles = await screen.findAllByRole("button", { name: /순서/ });
    handles[0].focus();
    await userEvent.keyboard("{ArrowDown}");

    await waitFor(() => expect(updateLearningOrder).toHaveBeenCalledWith(["topik", "conversation"]));
    const cached = qc.getQueryData<LearningPreferences>(QUERY_KEYS.learningPrefs);
    expect(cached?.categories.map((c) => c.category)).toEqual(["topik", "conversation"]);
    expect(cached?.daily_goal_limit).toBe(5);
  });
});
