import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/* -------------------------------- mocks --------------------------------- */
const { checkIn, syncTimezone, calls } = vi.hoisted(() => {
  const calls: string[] = [];
  return {
    calls,
    checkIn: vi.fn(async () => {
      calls.push("checkIn");
      return {};
    }),
    syncTimezone: vi.fn(async () => {
      calls.push("syncTimezone");
      return { changed: true };
    }),
  };
});
vi.mock("../api/endpoints", () => ({ gameApi: { checkIn }, userApi: { syncTimezone } }));

let authState: {
  status: string;
  me: { app_language: string; onboarding_completed?: boolean } | null;
} = {
  status: "signed-in",
  me: { app_language: "ko", onboarding_completed: true },
};
vi.mock("../hooks/auth", () => ({ useAuth: () => authState }));

// The device's local day, moved by the day-rollover test.
const clock = vi.hoisted(() => ({ today: "2026-07-22" }));
vi.mock("../lib/timezone", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/timezone")>()),
  localDay: () => clock.today,
}));

import { AttendanceGate } from "./AttendanceGate";
import { InLanguage } from "../test/InLanguage";
import { resetTimezoneSync } from "../lib/timezoneSync";

const FRESH = {
  checked_in_today: false,
  consecutive_days: 3,
  last_checkin_date: "2026-07-22",
  points_awarded: 5,
  streak_bonus_awarded: false,
};
const ALREADY = { ...FRESH, checked_in_today: true, points_awarded: 0 };

function gateTree(qc: QueryClient) {
  return (
    <InLanguage language="ko">
      <QueryClientProvider client={qc}>
        <AttendanceGate />
      </QueryClientProvider>
    </InLanguage>
  );
}

function renderGate() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { ...render(gateTree(qc)), qc };
}

const dialog = () => screen.queryByRole("dialog");

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  resetTimezoneSync();
  clock.today = "2026-07-22";
  authState = { status: "signed-in", me: { app_language: "ko", onboarding_completed: true } };
  checkIn.mockImplementation(async () => {
    calls.push("checkIn");
    return FRESH;
  });
});
afterEach(() => {
  document.body.style.overflow = "";
});

describe("AttendanceGate", () => {
  it("syncs the device timezone before checking in, so the server dates it on the local day", async () => {
    renderGate();
    await waitFor(() => expect(checkIn).toHaveBeenCalledTimes(1));
    expect(syncTimezone).toHaveBeenCalledWith(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(calls).toEqual(["syncTimezone", "checkIn"]);
  });

  it("still checks in when the timezone sync fails", async () => {
    syncTimezone.mockRejectedValueOnce(new Error("offline"));
    renderGate();
    await waitFor(() => expect(checkIn).toHaveBeenCalledTimes(1));
  });

  it("shows the completion modal for a fresh, points-awarding check-in", async () => {
    renderGate();
    await waitFor(() => expect(checkIn).toHaveBeenCalledTimes(1));
    const d = await screen.findByRole("dialog");
    expect(d).toHaveTextContent("오늘 출석 완료!");
    expect(d).toHaveTextContent("+5P");
    expect(d).toHaveTextContent("연속 3일 달성");
  });

  it("shows the next account's check-in on the same day and device, without a reload", async () => {
    const view = renderGate();
    expect(await screen.findByRole("dialog")).toHaveTextContent("+5P");
    await userEvent.click(screen.getByRole("button", { name: "출석 완료 확인" }));
    await waitFor(() => expect(dialog()).toBeNull());

    authState = { status: "signed-out", me: null };
    view.rerender(gateTree(view.qc));
    authState = { status: "signed-in", me: { app_language: "ko", onboarding_completed: true } };
    view.rerender(gateTree(view.qc));

    await waitFor(() => expect(checkIn).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("dialog")).toHaveTextContent("+5P");
  });

  it("does NOT show the modal for a duplicate same-day check (already checked)", async () => {
    checkIn.mockResolvedValue(ALREADY);
    renderGate();
    await waitFor(() => expect(checkIn).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(dialog()).toBeNull();
  });

  it("does NOT show the modal when no points were awarded", async () => {
    checkIn.mockResolvedValue({ ...FRESH, points_awarded: 0 });
    renderGate();
    await waitFor(() => expect(checkIn).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(dialog()).toBeNull();
  });

  it("does NOT show the modal when the request fails", async () => {
    checkIn.mockRejectedValue(new Error("offline"));
    renderGate();
    await waitFor(() => expect(checkIn).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(dialog()).toBeNull();
  });

  it("does NOT show the modal for a malformed response", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    checkIn.mockResolvedValue({ points_awarded: 5 }); // missing required fields
    renderGate();
    await waitFor(() => expect(checkIn).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(dialog()).toBeNull();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("does NOT check in or show the modal when signed out", async () => {
    authState = { status: "signed-out", me: null };
    renderGate();
    await new Promise((r) => setTimeout(r, 0));
    expect(checkIn).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it("does NOT check in while the user is still going through onboarding", async () => {
    authState = { status: "signed-in", me: { app_language: "ko", onboarding_completed: false } };
    renderGate();
    await new Promise((r) => setTimeout(r, 0));
    expect(checkIn).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it("checks in once onboarding is complete", async () => {
    authState = { status: "signed-in", me: { app_language: "ko", onboarding_completed: true } };
    renderGate();
    await waitFor(() => expect(checkIn).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("checks in only once and does not re-show after a re-render", async () => {
    const { rerender } = renderGate();
    await screen.findByRole("dialog");
    // Must keep the same wrapper shape, or React remounts the gate and the
    // check-in fires a second time for reasons unrelated to the gate's guard.
    rerender(
      <InLanguage language="ko">
        <QueryClientProvider client={new QueryClient()}>
          <AttendanceGate />
        </QueryClientProvider>
      </InLanguage>,
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(checkIn).toHaveBeenCalledTimes(1);
  });

  it("checks in again when an open tab comes back on a new local day", async () => {
    checkIn.mockResolvedValue(ALREADY);
    renderGate();
    await waitFor(() => expect(checkIn).toHaveBeenCalledTimes(1));

    // Same day: coming back to the tab sends nothing.
    window.dispatchEvent(new Event("focus"));
    await new Promise((r) => setTimeout(r, 0));
    expect(checkIn).toHaveBeenCalledTimes(1);

    // Past local midnight: the new day is checked in without a reload.
    clock.today = "2026-07-23";
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(checkIn).toHaveBeenCalledTimes(2));
  });

  it("does not re-show the modal after it is dismissed (same session)", async () => {
    renderGate();
    const d = await screen.findByRole("dialog");
    await userEvent.click(within(d).getByRole("button", { name: "출석 완료 확인" }));
    await waitFor(() => expect(dialog()).toBeNull());
    // Still only one check-in; no re-show.
    expect(checkIn).toHaveBeenCalledTimes(1);
  });
});
