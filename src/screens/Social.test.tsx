import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ToastProvider } from "../hooks/ToastProvider";

vi.mock("../api/endpoints", () => ({
  gameApi: {},
  friendApi: {
    list: vi.fn(),
    received: vi.fn(),
    sent: vi.fn(),
    accept: vi.fn(),
    reject: vi.fn(),
    cancel: vi.fn(),
    remove: vi.fn(),
    request: vi.fn(),
    getRequest: vi.fn(),
    searchPhone: vi.fn(),
    recommendations: vi.fn(),
    createInvitation: vi.fn(),
    resolveInvitation: vi.fn(),
  },
}));
let mockLang: "ko" | "en" = "ko";
let mockUserId = "me1";
vi.mock("../hooks/auth", () => ({ useAuth: () => ({ me: { user_id: mockUserId, app_language: mockLang } }) }));

import { friendApi } from "../api/endpoints";
import { Social } from "./Social";
import { InLanguage } from "../test/InLanguage";
import { shownFriendRequests, subscribeFriendRequestPrompts } from "../lib/friendRequestPrompts";

const api = friendApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

const friend = (id: string, nickname: string) => ({ user_id: id, nickname, profile_image_type: "NONE" as const });
const request = (rid: string, uid: string, nickname: string) => ({
  request_id: rid,
  user_id: uid,
  nickname,
  profile_image_type: "NONE" as const,
  created_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
  relative_time: "2h ago",
});

function renderSocial(initial = "/social") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    // Mirrors <LanguageSync>: the provider adopts the profile language.
    <InLanguage language={mockLang}>
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <MemoryRouter initialEntries={["/league", initial]} initialIndex={1}>
            <Routes>
              <Route path="/league" element={<div>LEAGUE_SCREEN</div>} />
              <Route path="/social" element={<Social />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </InLanguage>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockLang = "ko";
  api.list.mockResolvedValue({ friends: [friend("f1", "Tara"), friend("f2", "Kai")], count: 2 });
  api.received.mockResolvedValue({ requests: [request("r1", "u1", "Hana")], count: 1 });
  api.sent.mockResolvedValue({ requests: [request("s1", "u2", "Yuki")], count: 1 });
  api.accept.mockResolvedValue({});
  api.reject.mockResolvedValue(undefined);
  api.cancel.mockResolvedValue(undefined);
  api.remove.mockResolvedValue(undefined);
  api.recommendations.mockResolvedValue({ recommendations: [] });
  api.createInvitation.mockResolvedValue({ token: "tok-1" });
  api.getRequest.mockResolvedValue({
    request_id: "r1",
    user_id: "u1",
    nickname: "Hana",
    profile_image_type: "NONE",
    created_at: new Date().toISOString(),
    relative_time: "2h ago",
  });
});

describe("Friend Management (Social)", () => {
  it("words a request's age in the app's language, as LEG-015 / LEG-016 do", async () => {
    // The server's `relative_time` is English prose; using it put
    // "Sent 1 day ago 요청" on the Korean list.
    api.received.mockResolvedValue({
      requests: [
        {
          ...request("r9", "u9", "Ravi"),
          created_at: new Date(Date.now() - 5 * 3600_000).toISOString(),
          relative_time: "Received 5 hours ago",
        },
      ],
      count: 1,
    });
    api.sent.mockResolvedValue({
      requests: [
        {
          ...request("s9", "u8", "Tom"),
          created_at: new Date(Date.now() - 30 * 60_000).toISOString(),
          relative_time: "Sent 30 minutes ago",
        },
      ],
      count: 1,
    });
    renderSocial();
    await userEvent.click(await screen.findByRole("tab", { name: "받은 요청 1" }));
    expect(await screen.findByText("5시간 전 요청")).toBeInTheDocument();
    expect(screen.queryByText(/Received|Sent/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "보낸 요청 1" }));
    expect(await screen.findByText("30분 전 요청")).toBeInTheDocument();
  });

  it("renders the header, add-friend button, and tabs with backend counts", async () => {
    renderSocial();
    expect(screen.getByRole("heading", { name: "친구 관리" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "뒤로 가기" })).toBeInTheDocument();
    // Tab counts come from each list's count field.
    expect(await screen.findByRole("tab", { name: "친구 2" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "받은 요청 1" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "보낸 요청 1" })).toBeInTheDocument();
    // Friends selected by default.
    expect(screen.getByRole("tab", { name: "친구 2" })).toHaveAttribute("aria-selected", "true");
  });

  it("returns to Friend League from the back button", async () => {
    renderSocial();
    await userEvent.click(screen.getByRole("button", { name: "뒤로 가기" }));
    expect(await screen.findByText("LEAGUE_SCREEN")).toBeInTheDocument();
  });

  it("renders friend rows with name + a delete pill", async () => {
    renderSocial();
    expect(await screen.findByText("Tara")).toBeInTheDocument();
    const row = screen.getByText("Tara").closest("li")!;
    expect(within(row).getByRole("button", { name: "삭제" })).toBeInTheDocument();
  });

  it("shows the friends empty state with an add-friend action", async () => {
    api.list.mockResolvedValue({ friends: [], count: 0 });
    renderSocial();
    expect(await screen.findByText("아직 친구가 없어요")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "친구 추가" }).length).toBeGreaterThanOrEqual(1);
  });

  it("opens the Add Friend bottom sheet from the add-friend button", async () => {
    renderSocial();
    await screen.findByText("Tara");
    await userEvent.click(screen.getByRole("button", { name: "친구 추가" }));
    // Modal sheet with header + info box + search field.
    expect(await screen.findByRole("dialog", { name: "친구 추가" })).toBeInTheDocument();
    expect(screen.getByText("친구가 신청을 수락하면 서로 친구가 됩니다.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "검색" })).toBeInTheDocument();
    expect(screen.getByLabelText("전화번호로 친구 찾기")).toBeInTheDocument();
  });

  it("opens the Add Friend sheet automatically from a ?add=1 deep link", async () => {
    renderSocial("/social?add=1");
    expect(await screen.findByRole("dialog", { name: "친구 추가" })).toBeInTheDocument();
  });

  it("opens the incoming-request sheet when a received row is tapped", async () => {
    renderSocial();
    await userEvent.click(await screen.findByRole("tab", { name: "받은 요청 1" }));
    const row = (await screen.findByText("Hana")).closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: /요청 열기/ }));
    expect(await screen.findByRole("dialog", { name: "친구 요청" })).toBeInTheDocument();
    expect(await screen.findByText("Hana님이 친구를 신청했어요")).toBeInTheDocument();
    await waitFor(() => expect(api.getRequest).toHaveBeenCalledWith("r1"));
  });

  it("a row-opened request counts as shown, so the gate will not raise it on its own", async () => {
    mockUserId = "me-row-opened"; // an account nothing was shown to yet
    renderSocial();
    await userEvent.click(await screen.findByRole("tab", { name: "받은 요청 1" }));
    const row = (await screen.findByText("Hana")).closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: /요청 열기/ }));
    await screen.findByRole("dialog", { name: "친구 요청" });
    expect(shownFriendRequests("me-row-opened").has("r1")).toBe(true);
    mockUserId = "me1";
  });

  it("hands a ?request=<id> deep link to the FriendRequestGate and clears it from the address", async () => {
    const asked = vi.fn();
    const unsubscribe = subscribeFriendRequestPrompts(asked);
    renderSocial("/social?tab=received&request=r1");
    await waitFor(() => expect(asked).toHaveBeenCalledWith("r1"));
    expect(asked).toHaveBeenCalledTimes(1);
    // The screen itself opens no sheet; the gate owns the one raised by a link.
    expect(screen.queryByRole("dialog", { name: "친구 요청" })).not.toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: "받은 요청 1" })).toHaveAttribute("aria-selected", "true");
    unsubscribe();
  });

  it("received tab: shows requester, relative time, and orange Accept + Reject", async () => {
    renderSocial();
    await userEvent.click(await screen.findByRole("tab", { name: "받은 요청 1" }));
    expect(await screen.findByText("Hana")).toBeInTheDocument();
    const row = screen.getByText("Hana").closest("li")!;
    expect(within(row).getByText(/요청/)).toBeInTheDocument(); // relative age label
    const accept = within(row).getByRole("button", { name: "수락" });
    expect(accept).toHaveClass("fm__pill--primary"); // orange, prominent
    within(row).getByRole("button", { name: "거절" });
  });

  it("accepting a request calls the accept API and shows a named success toast", async () => {
    renderSocial();
    await userEvent.click(await screen.findByRole("tab", { name: "받은 요청 1" }));
    await userEvent.click(await screen.findByRole("button", { name: "수락" }));
    await waitFor(() => expect(api.accept).toHaveBeenCalledWith("r1"));
    // Dynamic name from the request item (fixture nickname "Hana"), in the
    // bottom notice (cp_G_03_toast, Figma 1825:33388).
    const notice = await screen.findByText("Hana님과 친구가 되었어요!");
    expect(notice.closest(".hg-toast")).toHaveClass("hg-toast--notice", "hg-toast--line");
  });

  it("rejecting a request calls the reject API", async () => {
    renderSocial();
    await userEvent.click(await screen.findByRole("tab", { name: "받은 요청 1" }));
    await userEvent.click(await screen.findByRole("button", { name: "거절" }));
    await waitFor(() => expect(api.reject).toHaveBeenCalledWith("r1"));
    // The bottom notice (cp_G_03_toast), as after an accept — not the green success toast.
    const notice = await screen.findByText("요청을 거절했어요");
    expect(notice.closest(".hg-toast")).toHaveClass("hg-toast--notice", "hg-toast--line");
    expect(notice.closest(".hg-toast")).not.toHaveClass("hg-toast--success");
  });

  it("dates an older request with a short month so it stays on one line", async () => {
    api.received.mockResolvedValue({
      requests: [{ ...request("r8", "u8", "Old"), created_at: "2026-09-02T03:00:00Z" }],
      count: 1,
    });
    renderSocial();
    await userEvent.click(await screen.findByRole("tab", { name: "받은 요청 1" }));
    expect(await screen.findByText("9월 2일 요청")).toBeInTheDocument();
  });

  it("received empty state: centered heading + two-line desc, and no CTA", async () => {
    api.received.mockResolvedValue({ requests: [], count: 0 });
    renderSocial();
    await userEvent.click(await screen.findByRole("tab", { name: "받은 요청 0" }));
    const empty = (await screen.findByText("받은 친구 요청이 없어요")).closest(".fm__empty") as HTMLElement;
    expect(within(empty).getByText(/친구가 요청을 보내면/)).toBeInTheDocument();
    expect(within(empty).getByText(/이곳에 표시돼요/)).toBeInTheDocument();
    // Received empty state has no add-friend CTA.
    expect(within(empty).queryByRole("button")).not.toBeInTheDocument();
  });

  it("sent empty state: heading + desc + compact add button that opens the sheet", async () => {
    api.sent.mockResolvedValue({ requests: [], count: 0 });
    renderSocial();
    await userEvent.click(await screen.findByRole("tab", { name: "보낸 요청 0" }));
    const empty = (await screen.findByText("보낸 친구 요청이 없어요")).closest(".fm__empty") as HTMLElement;
    expect(within(empty).getByText(/함께 공부하고 싶은 친구에게/)).toBeInTheDocument();
    expect(within(empty).getByText(/요청을 보내보세요/)).toBeInTheDocument();
    // The CTA opens the Add Friend sheet in place (no navigation).
    await userEvent.click(within(empty).getByRole("button", { name: "친구 추가" }));
    expect(await screen.findByRole("dialog", { name: "친구 추가" })).toBeInTheDocument();
  });

  it("sent tab: cancelling asks first, and only 요청 취소 cancels (not reject/remove)", async () => {
    renderSocial();
    await userEvent.click(await screen.findByRole("tab", { name: "보낸 요청 1" }));
    await userEvent.click(await screen.findByRole("button", { name: "취소" }));
    // cp_G_01_modals 1827:24590: nothing is cancelled on the first tap.
    const dialog = await screen.findByRole("dialog", { name: "Yuki님에게 보낸 요청을 취소할까요?" });
    expect(within(dialog).getByText("상대방에게 보낸 신청이 사라져요.")).toBeInTheDocument();
    expect(api.cancel).not.toHaveBeenCalled();

    // 돌아가기 → nothing happens, the dialog closes.
    await userEvent.click(within(dialog).getByRole("button", { name: "돌아가기" }));
    expect(api.cancel).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    // 요청 취소 → cancelled, then the charcoal notice (cp_G_03_toast) says so.
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "요청 취소" }));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith("s1"));
    expect(api.cancel).toHaveBeenCalledTimes(1);
    const notice = await screen.findByText("요청을 취소했어요");
    // cp_G_03_toast, one-line variant (784:51628): icon-less.
    expect(notice.closest(".hg-toast")).toHaveClass("hg-toast--notice", "hg-toast--line", "hg-toast--plain");
    expect(notice.closest(".hg-toast")).not.toHaveClass("hg-toast--success");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.reject).not.toHaveBeenCalled();
    expect(api.remove).not.toHaveBeenCalled();
  });

  it("delete opens a confirmation modal; cancel calls nothing, confirm removes the friend", async () => {
    renderSocial();
    await screen.findByText("Tara");
    const row = screen.getByText("Tara").closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "삭제" }));
    // Dynamic nickname + no-notification note.
    expect(await screen.findByText("Tara님을 친구에서 삭제할까요?")).toBeInTheDocument();
    expect(screen.getByText("상대방에게 알림은 가지 않습니다.")).toBeInTheDocument();

    // Cancel → no backend call, modal closes.
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(api.remove).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText("Tara님을 친구에서 삭제할까요?")).not.toBeInTheDocument());

    // Reopen and confirm → removes exactly that friend (scope to the modal,
    // since the row also has a 삭제 pill).
    await userEvent.click(within(screen.getByText("Tara").closest("li")!).getByRole("button", { name: "삭제" }));
    const modal = (await screen.findByText("Tara님을 친구에서 삭제할까요?")).closest(".dialog") as HTMLElement;
    await userEvent.click(within(modal).getByRole("button", { name: "삭제" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith("f1"));
    // Then the bottom notice, in the same style as an accept's (cp_G_03_toast).
    const notice = await screen.findByText("친구를 삭제했어요");
    expect(notice.closest(".hg-toast")).toHaveClass("hg-toast--notice", "hg-toast--line");
    expect(notice.closest(".hg-toast")).not.toHaveClass("hg-toast--success");
  });

  it("blocks duplicate taps on an action (only one request)", async () => {
    let resolve!: () => void;
    api.reject.mockReturnValue(
      new Promise<void>((r) => {
        resolve = () => r();
      }),
    );
    renderSocial();
    await userEvent.click(await screen.findByRole("tab", { name: "받은 요청 1" }));
    const reject = await screen.findByRole("button", { name: "거절" });
    await userEvent.click(reject);
    await userEvent.click(reject); // ignored (busy)
    expect(api.reject).toHaveBeenCalledTimes(1);
    expect(reject).toBeDisabled();
    resolve();
  });

  it("does not flash an empty state while loading", async () => {
    let resolve!: (v: unknown) => void;
    api.list.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    renderSocial();
    expect(screen.queryByText("아직 친구가 없어요")).not.toBeInTheDocument();
    resolve({ friends: [friend("f1", "Tara")], count: 1 });
    expect(await screen.findByText("Tara")).toBeInTheDocument();
  });

  it("shows a retryable error when the friend list fails", async () => {
    api.list.mockRejectedValueOnce(new Error("boom"));
    renderSocial();
    const retry = await screen.findByRole("button", { name: "다시 시도" });
    api.list.mockResolvedValue({ friends: [friend("f1", "Tara")], count: 1 });
    await userEvent.click(retry);
    expect(await screen.findByText("Tara")).toBeInTheDocument();
  });

  it("renders English chrome for an English user", async () => {
    mockLang = "en";
    renderSocial();
    expect(screen.getByRole("heading", { name: "Manage Friends" })).toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: "Friends 2" })).toBeInTheDocument();
    await screen.findByText("Tara");
    await userEvent.click(within(screen.getByText("Tara").closest("li")!).getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Remove Tara as a friend?")).toBeInTheDocument();
    expect(screen.getByText("No notification will be sent")).toBeInTheDocument();
  });
});
