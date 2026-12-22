import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

// The Add friend sheet inside the Android / iOS app: the address book is read
// only after the member asks for it, never on opening the sheet.
const native = vi.hoisted(() => ({ state: "prompt", ensure: vi.fn(), numbers: ["010-1234-5678"] }));
vi.mock("../../native/shell", () => ({
  isNativeApp: () => true,
  HangyulShell: { readContactPhoneNumbers: vi.fn(async () => ({ numbers: native.numbers })) },
}));
vi.mock("../../native/permissions", () => ({
  nativePermissionState: vi.fn(async () => native.state),
  hasNativePermission: vi.fn(async () => native.state === "granted"),
  ensureNativePermission: native.ensure,
}));
vi.mock("../../api/endpoints", () => ({
  friendApi: { recommendations: vi.fn(async () => ({ recommendations: [] })), createInvitation: vi.fn() },
}));
vi.mock("../../hooks/auth", () => ({ useAuth: () => ({ me: { app_language: "en", phone: "+821099998888" } }) }));

import { friendApi } from "../../api/endpoints";
import { HangyulShell } from "../../native/shell";
import { ApiError } from "../../lib/http";
import { AddFriendSheet } from "./AddFriendSheet";
import { InLanguage } from "../../test/InLanguage";
import { ToastProvider } from "../../hooks/ToastProvider";

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <InLanguage language="en">
        <ToastProvider>{ui}</ToastProvider>
      </InLanguage>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  native.state = "prompt";
});

it("asks nothing on opening, then reads and hashes the contacts once allowed", async () => {
  native.ensure.mockImplementation(async () => {
    native.state = "granted";
    return true;
  });
  render(wrap(<AddFriendSheet open onClose={() => {}} />));
  const button = await screen.findByRole("button", { name: "Find friends from contacts" });
  expect(friendApi.recommendations).toHaveBeenCalledWith([]);
  expect(HangyulShell.readContactPhoneNumbers).not.toHaveBeenCalled();

  await userEvent.click(button);
  expect(native.ensure).toHaveBeenCalledWith("contacts");
  await waitFor(() =>
    expect(friendApi.recommendations).toHaveBeenLastCalledWith([
      "2efdd01fdf56e3f07de56acd9d40beb256d5983aec5f6d597c2c48354f35f9e0",
    ]),
  );
  await waitFor(() => expect(screen.queryByRole("button", { name: "Find friends from contacts" })).toBeNull());
});

it("offers nothing more once access is held", async () => {
  native.state = "granted";
  render(wrap(<AddFriendSheet open onClose={() => {}} />));
  await waitFor(() => expect(HangyulShell.readContactPhoneNumbers).toHaveBeenCalled());
  expect(screen.queryByRole("button", { name: "Find friends from contacts" })).toBeNull();
});

it("keeps who the earlier batches found when the budget runs out, and explains it", async () => {
  native.state = "granted";
  // Two batches' worth of numbers (the API takes 500 a call).
  native.numbers = Array.from({ length: 501 }, (_, i) => `010-5555-${String(i).padStart(4, "0")}`);
  const recommendations = vi.mocked(friendApi.recommendations);
  recommendations.mockResolvedValueOnce({
    recommendations: [{ user_id: "a", nickname: "Ann", profile_image_type: "NONE", relationship: "none" }],
  });
  recommendations.mockRejectedValueOnce(
    new ApiError(429, "rate_limited", "busy", { reason: "contact_lookup_daily_limit", retry_after_seconds: 3600 }),
  );
  try {
    render(wrap(<AddFriendSheet open onClose={() => {}} />));
    expect(await screen.findByText("Ann")).toBeInTheDocument();
    expect(
      await screen.findByText("You've looked up a lot of phone numbers today. Please try again tomorrow."),
    ).toBeInTheDocument();
    expect(recommendations).toHaveBeenCalledTimes(2);
    expect(recommendations.mock.calls.map(([batch]) => batch.length)).toEqual([500, 1]);
  } finally {
    native.numbers = ["010-1234-5678"];
  }
});
