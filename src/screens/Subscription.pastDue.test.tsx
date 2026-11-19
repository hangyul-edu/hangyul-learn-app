import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const { mine, invoices, recovery } = vi.hoisted(() => ({ mine: vi.fn(), invoices: vi.fn(), recovery: vi.fn() }));
vi.mock("../api/endpoints", () => ({
  subApi: { mine, redeemCoupon: vi.fn(), cancel: vi.fn() },
  billingApi: { invoices, recovery },
}));
vi.mock("../hooks/toast", () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn(), show: vi.fn() }) }));
vi.mock("../hooks/auth", () => ({ useAuth: () => ({ bootstrapMe: vi.fn(async () => ({})) }) }));

import { Subscription } from "./Subscription";
import { InLanguage } from "../test/InLanguage";

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <InLanguage language="ko">
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/subscription"]}>
          <Routes>
            <Route path="/subscription" element={<Subscription />} />
            <Route path="/account/payment" element={<div>PAYMENT SCREEN</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </InLanguage>,
  );
}

/** A renewal that failed: the period ended on 10 Oct, access holds through the retries. */
const pastDue = (status: string) => ({
  subscription_id: "s1",
  plan_id: "p_month",
  plan_name: "Monthly",
  status,
  current_period_end: "2026-10-10T00:00:00Z",
  cancel_at_period_end: false,
  coupon_backed: false,
});
const owed = {
  recovery_required: true,
  can_retry_immediately: true,
  outstanding_invoice_id: "inv1",
  failure_class: "declined_generic",
};

beforeEach(() => {
  vi.clearAllMocks();
  invoices.mockResolvedValue({ invoices: [], next_cursor: null });
});

describe("Subscription — a renewal left unpaid", () => {
  it.each(["payment_failed", "grace_period"])(
    "%s with an open invoice: no past 'next billing' date, and 결제 완료하기 opens the payment screen",
    async (status) => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-04T00:00:00Z") });
      mine.mockResolvedValue(pastDue(status));
      recovery.mockResolvedValue(owed);
      renderPage();
      expect(await screen.findByText("결제 미완료")).toBeInTheDocument();
      expect(screen.queryByText("다음 결제일")).not.toBeInTheDocument();
      expect(screen.getByText(/자동 결제가 되지 않았어요/)).toBeInTheDocument();
      vi.useRealTimers();
      await userEvent.click(screen.getByRole("button", { name: "결제 완료하기" }));
      expect(await screen.findByText("PAYMENT SCREEN")).toBeInTheDocument();
    },
  );

  it("leaves a charge that is only in flight alone: the API never reports it as owed, so it is not asked", async () => {
    mine.mockResolvedValue(pastDue("payment_pending"));
    recovery.mockResolvedValue({ recovery_required: false, can_retry_immediately: false });
    renderPage();
    expect(await screen.findByText("다음 결제일")).toBeInTheDocument();
    expect(recovery).not.toHaveBeenCalled();
    expect(screen.queryByText("결제 미완료")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "결제 완료하기" })).not.toBeInTheDocument();
  });

  it("with a cancellation scheduled offers 해지 취소, not a payment the API refuses until it is resumed", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-04T00:00:00Z") });
    mine.mockResolvedValue({ ...pastDue("payment_failed"), cancel_at_period_end: true });
    recovery.mockResolvedValue({ ...owed, can_retry_immediately: false, retry_blocked_reason: "cancelled" });
    renderPage();
    expect(await screen.findByRole("button", { name: "해지 취소" })).toBeInTheDocument();
    // Once the recovery answer is in, the ended period's date goes as it does
    // without the cancellation; the payment band still stays away.
    await vi.waitFor(() => expect(screen.queryByText("다음 결제일")).not.toBeInTheDocument());
    vi.useRealTimers();
    expect(screen.queryByRole("button", { name: "결제 완료하기" })).not.toBeInTheDocument();
    expect(screen.queryByText(/자동 결제가 되지 않았어요/)).not.toBeInTheDocument();
  });

  it("cancelled in grace: the band names when access really ends (expires_at), and no past 다음 결제일", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-04T00:00:00Z") });
    mine.mockResolvedValue({
      ...pastDue("grace_period"),
      cancel_at_period_end: true,
      expires_at: "2026-11-12T00:00:00Z",
    });
    recovery.mockResolvedValue({ recovery_required: false, can_retry_immediately: false });
    renderPage();
    expect(await screen.findByText(/11월 12일까지 이용 가능해요/)).toBeInTheDocument();
    expect(screen.queryByText(/10월 10일/)).not.toBeInTheDocument();
    expect(screen.queryByText("다음 결제일")).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it("cancelled in good standing keeps 다음 결제일 and the period's own end", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-01T00:00:00Z") });
    mine.mockResolvedValue({ ...pastDue("active"), cancel_at_period_end: true, expires_at: "2026-10-10T00:00:00Z" });
    renderPage();
    expect(await screen.findByText(/10월 10일까지 이용 가능해요/)).toBeInTheDocument();
    expect(screen.getByText("다음 결제일")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("does not ask the payment service about a subscription in good standing", async () => {
    mine.mockResolvedValue(pastDue("active"));
    renderPage();
    expect(await screen.findByText("다음 결제일")).toBeInTheDocument();
    expect(recovery).not.toHaveBeenCalled();
  });
});
