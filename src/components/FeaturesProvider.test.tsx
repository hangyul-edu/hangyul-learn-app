import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";

const { availability, auth } = vi.hoisted(() => ({ availability: vi.fn(), auth: { status: "signed-in" } }));
vi.mock("../hooks/auth", () => ({ useAuth: () => ({ status: auth.status, me: null }) }));
vi.mock("../api/endpoints", () => ({ speechApi: { availability } }));

import { useFeatures } from "../hooks/features";
import { apiFetch } from "../lib/http";
import { FeaturesProvider } from "./FeaturesProvider";

const OFF = { ai_chat: false, writing_grading: false, speech: false, tts: false };

function Shown() {
  const features = useFeatures();
  const on = Object.entries(features).filter(([, v]) => v);
  return <p>{on.map(([k]) => k).join(" ") || "none"}</p>;
}
const ALL = "ai_chat writing_grading speech tts";

function renderProvider() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FeaturesProvider>
        <Shown />
      </FeaturesProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.status = "signed-in";
});

describe("FeaturesProvider", () => {
  it("turns off what the server says it does not offer", async () => {
    availability.mockResolvedValue({ realtime_available: false, features: { ...OFF, speech: true } });
    renderProvider();
    expect(await screen.findByText("speech")).toBeInTheDocument();
    expect(availability).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an API without the field", () => Promise.resolve({ realtime_available: false })],
    ["a failed request", () => Promise.reject(new Error("offline"))],
  ])("takes everything as available from %s", async (_, answer) => {
    availability.mockImplementation(answer);
    renderProvider();
    await waitFor(() => expect(availability).toHaveBeenCalled());
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(screen.getByText(ALL)).toBeInTheDocument();
  });

  it("asks nothing while signed out", () => {
    auth.status = "signed-out";
    renderProvider();
    expect(availability).not.toHaveBeenCalled();
    expect(screen.getByText(ALL)).toBeInTheDocument();
  });

  it("asks again when the app comes back to the front", async () => {
    availability.mockResolvedValue({ realtime_available: false, features: OFF });
    renderProvider();
    await screen.findByText("none");
    availability.mockResolvedValue({ realtime_available: false, features: { ...OFF, tts: true } });
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    expect(await screen.findByText("tts")).toBeInTheDocument();
    focusManager.setFocused(undefined);
  });

  it("asks again when an endpoint refuses because its feature is off, not on any other error", async () => {
    availability.mockResolvedValue({ realtime_available: false });
    renderProvider();
    await waitFor(() => expect(availability).toHaveBeenCalledTimes(1));
    const refuse = (code: string) =>
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ code }), {
          status: 503,
          headers: { "content-type": "application/problem+json" },
        }),
      );
    refuse("internal_error");
    await act(() => apiFetch("/x", { auth: false }).catch(() => undefined));
    expect(availability).toHaveBeenCalledTimes(1);
    availability.mockResolvedValue({ realtime_available: false, features: OFF });
    refuse("llm.not_configured");
    await act(() => apiFetch("/x", { auth: false }).catch(() => undefined));
    expect(await screen.findByText("none")).toBeInTheDocument();
    vi.restoreAllMocks();
  });
});
