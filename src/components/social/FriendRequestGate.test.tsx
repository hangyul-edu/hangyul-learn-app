import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Link, MemoryRouter, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { ToastProvider } from "../../hooks/ToastProvider";
import { ApiError } from "../../lib/http";
import { SOCIAL_KEYS } from "../../api/queries";
import { openFriendRequestPrompt, shownFriendRequests } from "../../lib/friendRequestPrompts";
import { emitUserEvent, setRealtimeStatus } from "../../lib/userEvents";

vi.mock("../../api/endpoints", () => ({
  friendApi: {
    received: vi.fn(),
    getRequest: vi.fn(),
    accept: vi.fn(),
    reject: vi.fn(),
  },
}));
type Auth = { status: string; me: Record<string, unknown> | null };
let mockAuth: Auth;
vi.mock("../../hooks/auth", () => ({ useAuth: () => mockAuth }));

import { friendApi } from "../../api/endpoints";
import { FriendRequestGate } from "./FriendRequestGate";
import { InLanguage } from "../../test/InLanguage";

const api = friendApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

// A new account each test: what one test's sheets were remembered as shown
// (per account, for the page's life) never decides another's.
let me = "";
let accounts = 0;
const member = (over: Record<string, unknown> = {}) => ({
  user_id: me,
  nickname: "나",
  onboarding_completed: true,
  app_language: "ko",
  ...over,
});
const request = (request_id: string, nickname: string, created_at: string) => ({
  request_id,
  user_id: `u_${request_id}`,
  nickname,
  profile_image_type: "NONE" as const,
  created_at,
  relative_time: "1h ago",
});
const R1 = request("r1", "Hana", "2026-10-21T08:00:00Z");
const R2 = request("r2", "Jun", "2026-10-21T09:00:00Z");

/** A screen that can show a competing popup (any `.overlay`, or the league's own `.llc`). */
function PopupScreen({ scrim = "overlay" }: { scrim?: string }) {
  const [open, setOpen] = useState(true);
  return (
    <div>
      POPUP_SCREEN
      {open && (
        <div className={scrim}>
          <div role="dialog" aria-label="다른 팝업">
            <button onClick={() => setOpen(false)}>팝업 닫기</button>
          </div>
        </div>
      )}
    </div>
  );
}
function Probe() {
  const loc = useLocation();
  return <div data-testid="route">{loc.pathname + loc.search}</div>;
}
function Frame() {
  return (
    <div className="app-frame">
      <Outlet />
      <FriendRequestGate />
    </div>
  );
}

let qc: QueryClient;
function renderAt(path: string) {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <InLanguage language="ko">
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route element={<Frame />}>
                <Route
                  path="/home"
                  element={
                    <div>
                      HOME<Link to="/lectures/l1">강의</Link>
                    </div>
                  }
                />
                <Route path="/courses" element={<div>COURSES</div>} />
                <Route
                  path="/lectures/:id"
                  element={
                    <div>
                      LECTURE<Link to="/courses">나가기</Link>
                    </div>
                  }
                />
                <Route path="/popup" element={<PopupScreen />} />
                <Route path="/league-popup" element={<PopupScreen scrim="llc" />} />
                <Route path="*" element={<Probe />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </InLanguage>,
  );
}

const sheet = () => screen.queryByRole("dialog", { name: "친구 요청" });
const closeSheet = async () => userEvent.click(screen.getByRole("button", { name: "친구 요청 닫기" }));
const noSheetFor = async (ms = 150) => {
  await act(() => new Promise((r) => setTimeout(r, ms)));
  expect(sheet()).not.toBeInTheDocument();
};

beforeEach(() => {
  vi.clearAllMocks();
  me = `me${++accounts}`;
  mockAuth = { status: "signed-in", me: member() };
  api.received.mockResolvedValue({ requests: [], count: 0 });
  api.getRequest.mockImplementation((id: string) =>
    Promise.resolve(
      [R1, R2].find((r) => r.request_id === id) ?? Promise.reject(new ApiError(404, "not_found", "gone")),
    ),
  );
  api.accept.mockResolvedValue({});
  api.reject.mockResolvedValue(undefined);
});
afterEach(() => {
  qc.clear();
  setRealtimeStatus("disconnected");
});

describe("FriendRequestGate", () => {
  it("cold start: raises a pending request over the home screen once the session is ready, and remembers it", async () => {
    api.received.mockResolvedValue({ requests: [R1], count: 1 });
    renderAt("/home");
    expect(await screen.findByRole("dialog", { name: "친구 요청" })).toBeInTheDocument();
    expect(screen.getByText("Hana님이 친구를 신청했어요")).toBeInTheDocument();
    expect(screen.getByText("HOME")).toBeInTheDocument(); // still on the same screen
    // Re-read from the server right before it opened.
    expect(api.getRequest).toHaveBeenCalledWith("r1");
    // Remembered once on screen — for this account, in storage.
    expect(shownFriendRequests(me).has("r1")).toBe(true);
    expect(localStorage.getItem(`hangyul.friendRequestPrompts.v1.${me}`)).toContain("r1");
  });

  it("does nothing before onboarding is complete, and never for a signed-out session", async () => {
    api.received.mockResolvedValue({ requests: [R1], count: 1 });
    mockAuth = { status: "signed-in", me: member({ onboarding_completed: false }) };
    renderAt("/home");
    await noSheetFor();
    expect(api.received).not.toHaveBeenCalled();
    mockAuth = { status: "signed-out", me: null };
    renderAt("/home");
    await noSheetFor();
    expect(api.received).not.toHaveBeenCalled();
  });

  it("foreground arrival: a request that appears on a later poll is raised where the learner is", async () => {
    renderAt("/home");
    await waitFor(() => expect(api.received).toHaveBeenCalled());
    await noSheetFor();
    api.received.mockResolvedValue({ requests: [R1], count: 1 });
    // The poll / a visibility change refetches the shared received list.
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await screen.findByRole("dialog", { name: "친구 요청" })).toBeInTheDocument();
    expect(screen.getByText("HOME")).toBeInTheDocument();
  });

  it("dismissing leaves the request pending and it is not raised again — not on a refetch, not on a remount", async () => {
    api.received.mockResolvedValue({ requests: [R1], count: 1 });
    const view = renderAt("/home");
    await screen.findByRole("dialog", { name: "친구 요청" });
    await closeSheet();
    expect(sheet()).not.toBeInTheDocument();
    expect(api.accept).not.toHaveBeenCalled();
    expect(api.reject).not.toHaveBeenCalled();
    await act(async () => {
      await qc.invalidateQueries({ queryKey: SOCIAL_KEYS.received });
    });
    await noSheetFor(500);
    view.unmount();
    renderAt("/home"); // a restart: storage still remembers r1
    await waitFor(() => expect(api.received).toHaveBeenCalledTimes(3));
    await noSheetFor();
  });

  it("defers inside a lecture until the learner is back on the lecture main screen", async () => {
    api.received.mockResolvedValue({ requests: [R1], count: 1 });
    renderAt("/lectures/l1");
    await waitFor(() => expect(api.received).toHaveBeenCalled());
    await noSheetFor();
    expect(api.getRequest).not.toHaveBeenCalled();
    expect(shownFriendRequests(me).has("r1")).toBe(false); // queued ≠ shown
    await userEvent.click(screen.getByRole("link", { name: "나가기" }));
    expect(await screen.findByRole("dialog", { name: "친구 요청" })).toBeInTheDocument();
    expect(screen.getByText("COURSES")).toBeInTheDocument();
  });

  it("waits for another popup to close before raising a request, and never stacks on it", async () => {
    api.received.mockResolvedValue({ requests: [R1], count: 1 });
    renderAt("/popup");
    await waitFor(() => expect(api.received).toHaveBeenCalled());
    await noSheetFor();
    await userEvent.click(screen.getByRole("button", { name: "팝업 닫기" }));
    expect(await screen.findByRole("dialog", { name: "친구 요청" })).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("waits for the league lifecycle modal too, whose scrim would cover the sheet", async () => {
    api.received.mockResolvedValue({ requests: [R1], count: 1 });
    renderAt("/league-popup");
    await waitFor(() => expect(api.received).toHaveBeenCalled());
    await noSheetFor();
    await userEvent.click(screen.getByRole("button", { name: "팝업 닫기" }));
    expect(await screen.findByRole("dialog", { name: "친구 요청" })).toBeInTheDocument();
  });

  it("raises several requests one at a time, oldest first, the next only after the current one closed", async () => {
    api.received.mockResolvedValue({ requests: [R2, R1], count: 2 }); // server lists newest first
    renderAt("/home");
    const first = await screen.findByRole("dialog", { name: "친구 요청" });
    expect(within(first).getByText("Hana님이 친구를 신청했어요")).toBeInTheDocument();
    // r2 waits: still one sheet after the next poll could have fired.
    await act(() => new Promise((r) => setTimeout(r, 150)));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await closeSheet();
    expect(sheet()).not.toBeInTheDocument();
    const second = await screen.findByRole("dialog", { name: "친구 요청" });
    expect(within(second).getByText("Jun님이 친구를 신청했어요")).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    // Confirmed in that order (the sheet's own re-read of the open request aside).
    const confirmed = api.getRequest.mock.calls.map((c) => c[0] as string);
    expect(confirmed.filter((id, i) => confirmed.indexOf(id) === i)).toEqual(["r1", "r2"]);
  });

  it("skips a request cancelled before it could be shown", async () => {
    api.received.mockResolvedValue({ requests: [R1, R2], count: 2 });
    api.getRequest.mockImplementation((id: string) =>
      id === "r1" ? Promise.reject(new ApiError(404, "not_found", "gone")) : Promise.resolve(R2),
    );
    renderAt("/home");
    const dialog = await screen.findByRole("dialog", { name: "친구 요청" });
    expect(within(dialog).getByText("Jun님이 친구를 신청했어요")).toBeInTheDocument();
    expect(shownFriendRequests(me).has("r1")).toBe(false);
    // The list is re-read so the stale row disappears from the Received tab.
    await waitFor(() => expect(api.received.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it("a notification tap reopens a request already shown, without a second sheet", async () => {
    api.received.mockResolvedValue({ requests: [R1], count: 1 });
    renderAt("/home");
    await screen.findByRole("dialog", { name: "친구 요청" });
    await closeSheet();
    await noSheetFor(500);
    act(() => {
      openFriendRequestPrompt("r1");
      openFriendRequestPrompt("r1"); // a double tap
    });
    expect(await screen.findByRole("dialog", { name: "친구 요청" })).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await closeSheet();
    await noSheetFor(500); // the duplicate ask did not queue a second showing
  });

  it("a notification tap inside a lecture waits for the main screen", async () => {
    renderAt("/lectures/l1");
    await waitFor(() => expect(api.received).toHaveBeenCalled());
    act(() => openFriendRequestPrompt("r1"));
    await noSheetFor();
    await userEvent.click(screen.getByRole("link", { name: "나가기" }));
    expect(await screen.findByRole("dialog", { name: "친구 요청" })).toBeInTheDocument();
  });

  it("a notification tap for a request no longer pending lands on the Received tab with a notice", async () => {
    renderAt("/home");
    await waitFor(() => expect(api.received).toHaveBeenCalled());
    act(() => openFriendRequestPrompt("gone"));
    expect(await screen.findByTestId("route")).toHaveTextContent("/social?tab=received");
    expect(screen.getByText("이미 처리된 친구 요청이에요")).toBeInTheDocument();
    expect(sheet()).not.toBeInTheDocument();
  });

  it("a request withdrawn while its sheet is open closes it with a notice and is not raised again", async () => {
    api.received.mockResolvedValue({ requests: [R1, R2], count: 2 });
    renderAt("/home");
    const first = await screen.findByRole("dialog", { name: "친구 요청" });
    expect(within(first).getByText("Hana님이 친구를 신청했어요")).toBeInTheDocument();
    act(() => emitUserEvent({ id: "9-0", type: "friend.request.cancelled", data: { request_id: "r1" } }));
    await waitFor(() => expect(screen.queryByText("Hana님이 친구를 신청했어요")).not.toBeInTheDocument());
    expect(screen.getByText("이미 처리된 친구 요청이에요")).toBeInTheDocument();
    // The next one follows; r1 (still in the stale list) is skipped.
    const second = await screen.findByRole("dialog", { name: "친구 요청" });
    expect(within(second).getByText("Jun님이 친구를 신청했어요")).toBeInTheDocument();
    expect(api.accept).not.toHaveBeenCalled();
    expect(api.reject).not.toHaveBeenCalled();
  });

  it("polls the received list only while the realtime stream is down", async () => {
    renderAt("/home");
    await waitFor(() => expect(api.received).toHaveBeenCalledTimes(1));
    const query = () => qc.getQueryCache().find({ queryKey: SOCIAL_KEYS.received })!;
    // Disconnected (the default): the observer asks for an interval.
    expect(query().observers.some((o) => o.options.refetchInterval === 20_000)).toBe(true);
    act(() => setRealtimeStatus("connected"));
    await waitFor(() => expect(query().observers.every((o) => !o.options.refetchInterval)).toBe(true));
  });

  it("accepting from the sheet uses the shared action and closes it", async () => {
    api.received.mockResolvedValue({ requests: [R1], count: 1 });
    renderAt("/home");
    await screen.findByRole("dialog", { name: "친구 요청" });
    await userEvent.click(screen.getByRole("button", { name: "수락" }));
    await waitFor(() => expect(api.accept).toHaveBeenCalledWith("r1"));
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(await screen.findByText("Hana님과 친구가 되었어요!")).toBeInTheDocument();
  });
});
