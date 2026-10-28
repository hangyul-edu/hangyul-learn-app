import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

// Notification settings inside the Android / iOS app: a switch can only
// deliver while the phone lets the app notify.
const device = vi.hoisted(() => ({ state: "denied", ensure: vi.fn(async () => true) }));
vi.mock("../native/push", () => ({
  deviceNotificationState: vi.fn(async () => device.state),
  registerAfterGrant: vi.fn(),
}));
vi.mock("../native/permissions", () => ({ ensureNativePermission: device.ensure }));
const openAppSettings = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../native/shell", () => ({ HangyulShell: { openAppSettings } }));
const api = vi.hoisted(() => ({
  settings: vi.fn(async () => ({ service_notifications: true, marketing: false })),
  updateSettings: vi.fn(async (body: Record<string, unknown>) => body),
}));
vi.mock("../api/endpoints", () => ({ notifApi: api }));

import { Settings } from "./Settings";
import { InLanguage } from "../test/InLanguage";
import { ToastProvider } from "../hooks/ToastProvider";

function renderSettings() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <InLanguage language="en">
          <ToastProvider>
            <Settings />
          </ToastProvider>
        </InLanguage>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  device.state = "denied";
});

it("says when the phone has the app's notifications off, and opens its settings", async () => {
  renderSettings();
  await screen.findByText(/Notifications for Hangyul are off in your phone's settings/);
  await userEvent.click(screen.getByRole("button", { name: "Open Settings" }));
  expect(openAppSettings).toHaveBeenCalled();
});

it("asks for the phone's permission when a switch is turned on", async () => {
  device.state = "prompt";
  renderSettings();
  const marketing = await screen.findByRole("switch", { name: "Promotional Alerts" });
  await waitFor(() => expect(screen.queryByText(/Notifications for Hangyul are off/)).toBeNull());
  await userEvent.click(marketing);
  expect(device.ensure).toHaveBeenCalledWith("notifications");
  expect(api.updateSettings).toHaveBeenCalledWith({ service_notifications: true, marketing: true });
});

it("asks nothing when a switch is turned off", async () => {
  device.state = "granted";
  renderSettings();
  await userEvent.click(await screen.findByRole("switch", { name: "Service Alerts" }));
  expect(device.ensure).not.toHaveBeenCalled();
});
