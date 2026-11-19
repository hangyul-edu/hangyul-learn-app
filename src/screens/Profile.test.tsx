import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const { mine, streak, unread } = vi.hoisted(() => ({
  mine: vi.fn(),
  streak: vi.fn(),
  unread: vi.fn(),
}));
vi.mock("../api/endpoints", () => ({
  subApi: { mine },
  dashboardApi: { streak },
  notifApi: { unread },
  authApi: { deleteAccount: vi.fn() },
}));
vi.mock("../hooks/auth", () => ({
  useAuth: () => ({
    me: { nickname: "귤이", profile_image_type: "DEFAULT", avatar_key: null, profile_image_url: null },
    revokeSession: vi.fn(),
    hardSignOut: vi.fn(),
  }),
}));

import { Profile } from "./Profile";
import { InLanguage } from "../test/InLanguage";

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <InLanguage language="ko">
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <Profile />
        </MemoryRouter>
      </QueryClientProvider>
    </InLanguage>,
  );
}

/** GET /subscriptions/me as the server sends it — no premium flag. */
const sub = (status: string, over: Record<string, unknown> = {}) => ({
  subscription_id: "s1",
  plan_id: "p_year",
  plan_name: "Annual",
  status,
  current_period_end: null,
  cancel_at_period_end: false,
  coupon_backed: false,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  streak.mockResolvedValue({ current: 1, best: 2, total_days: 3 });
  unread.mockResolvedValue({ has_unread: false });
});

describe("More — plan card", () => {
  it.each(["trial", "trial_ending"])("shows the free-trial ribbon for a %s subscription", async (status) => {
    // Regression: a trial in its last 72h (`trial_ending`) was drawn as a paid
    // plan, dropping the 무료체험중 ribbon.
    mine.mockResolvedValue(sub(status));
    renderPage();
    expect(await screen.findByText("무료체험중")).toBeInTheDocument();
  });

  it("shows a paid plan, by the name the subscription carries, without the ribbon", async () => {
    // Regression: the card read `is_premium` / `plan_name`, which the server
    // never sends, so a paying member saw the no-subscription CTA.
    mine.mockResolvedValue(sub("active"));
    renderPage();
    expect(await screen.findByText("Annual")).toBeInTheDocument();
    expect(screen.queryByText("무료체험중")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /구독하기/ })).not.toBeInTheDocument();
  });

  it("sends a suspended member to the open payment, not to a subscribe the server refuses", async () => {
    mine.mockResolvedValue(sub("suspended"));
    renderPage();
    expect(await screen.findByRole("button", { name: "결제 완료하기" })).toBeInTheDocument();
    expect(screen.getByText("프리미엄 이용이 일시 중단됐어요")).toBeInTheDocument();
    expect(screen.queryByText("구독하기")).not.toBeInTheDocument();
  });

  it("offers to subscribe when there is no subscription", async () => {
    mine.mockResolvedValue(sub("expired", { subscription_id: null, plan_id: null }));
    renderPage();
    expect(await screen.findByText("구독하기")).toBeInTheDocument();
  });
});
