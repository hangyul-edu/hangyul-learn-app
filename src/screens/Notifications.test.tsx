import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { ToastProvider } from "../hooks/ToastProvider";
import type { NotificationItem } from "../lib/types";

vi.mock("../api/endpoints", () => ({
  notifApi: {
    list: vi.fn(),
    readAll: vi.fn(),
  },
}));

import { notifApi } from "../api/endpoints";
import { Notifications } from "./Notifications";
import { emitUserEvent } from "../lib/userEvents";
import { InLanguage } from "../test/InLanguage";

const api = notifApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

/* Controllable IntersectionObserver so tests can drive the scroll-triggered
   infinite-scroll path (jsdom has none). fireScroll() simulates the sentinel
   entering the viewport. */
let ioInstances: { cb: IntersectionObserverCallback; els: Element[]; self: IntersectionObserver }[] = [];
class ControllableIO {
  cb: IntersectionObserverCallback;
  els: Element[] = [];
  constructor(cb: IntersectionObserverCallback) {
    this.cb = cb;
    ioInstances.push({ cb, els: this.els, self: this as unknown as IntersectionObserver });
  }
  observe(el: Element) {
    this.els.push(el);
  }
  unobserve(el: Element) {
    this.els = this.els.filter((e) => e !== el);
  }
  disconnect() {
    ioInstances = ioInstances.filter((i) => i.self !== (this as unknown));
    this.els.length = 0;
  }
  takeRecords() {
    return [];
  }
}
globalThis.IntersectionObserver = ControllableIO as unknown as typeof IntersectionObserver;
function fireScroll() {
  for (const io of [...ioInstances]) {
    for (const el of [...io.els]) {
      io.cb([{ isIntersecting: true, target: el } as IntersectionObserverEntry], io.self);
    }
  }
}

/* ------------------------------- factories ------------------------------ */
const iso = (d: Date) => d.toISOString();
const now = () => new Date();
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

let seq = 0;
function notif(over: Partial<NotificationItem> = {}): NotificationItem {
  seq += 1;
  return {
    notification_id: over.notification_id ?? `ntf_${seq}`,
    category: "learning_reminder",
    group: "learning",
    title: "제목",
    body: "본문",
    read: false,
    created_at: iso(now()),
    deep_link: null,
    ...over,
  };
}

/** Server returns a `sections` envelope; group items into one section for tests. */
function page(items: NotificationItem[], next: string | null = null) {
  return {
    sections: [{ key: "today", label: "Today", items }],
    unread_count: items.filter((i) => !i.read).length,
    next_cursor: next,
  };
}

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="route">{loc.pathname + loc.search}</div>;
}

function renderScreen() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <InLanguage language="ko">
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/notifications"]}>
          <ToastProvider>
            <Routes>
              <Route path="/notifications" element={<Notifications />} />
              <Route path="*" element={<LocationProbe />} />
            </Routes>
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>
    </InLanguage>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  ioInstances = [];
  api.list.mockResolvedValue(page([notif()]));
  api.readAll.mockResolvedValue(undefined);
});

/* -------------------------------- tests --------------------------------- */
describe("Notifications screen", () => {
  it("renders the header and 전체 filters, with 전체 selected by default", async () => {
    renderScreen();
    expect(await screen.findByRole("heading", { name: "알림" })).toBeInTheDocument();
    for (const label of ["전체 알림 보기", "학습 알림 보기", "공지 알림 보기", "소셜 알림 보기"]) {
      expect(screen.getByRole("tab", { name: label })).toBeInTheDocument();
    }
    expect(screen.getByRole("tab", { name: "전체 알림 보기" })).toHaveAttribute("aria-selected", "true");
  });

  it("selecting a filter fetches that category (server-side group)", async () => {
    renderScreen();
    await screen.findByText("제목");
    await userEvent.click(screen.getByRole("tab", { name: "학습 알림 보기" }));
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ group: "learning" })));
    // 전체 sends no group filter.
    await userEvent.click(screen.getByRole("tab", { name: "전체 알림 보기" }));
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ group: undefined })));
  });

  it("groups notifications by local date (오늘 / 어제)", async () => {
    api.list.mockResolvedValue(
      page([
        notif({ notification_id: "t1", title: "오늘 것", created_at: iso(now()) }),
        notif({ notification_id: "y1", title: "어제 것", created_at: iso(daysAgo(1)) }),
      ]),
    );
    renderScreen();
    expect(await screen.findByRole("heading", { name: "오늘" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "어제" })).toBeInTheDocument();
    const today = screen.getByRole("region", { name: "오늘" });
    expect(within(today).getByText("오늘 것")).toBeInTheDocument();
  });

  it("styles unread vs read cards and renders category badges", async () => {
    api.list.mockResolvedValue(
      page([
        notif({ notification_id: "u", title: "미읽음", read: false, group: "learning" }),
        notif({ notification_id: "r", title: "읽음", read: true, group: "social" }),
      ]),
    );
    renderScreen();
    const unread = (await screen.findByText("미읽음")).closest(".ntf__card") as HTMLElement;
    const read = screen.getByText("읽음").closest(".ntf__card") as HTMLElement;
    expect(unread.className).toContain("is-unread");
    expect(read.className).toContain("is-read");
    expect(within(unread).getByText("학습")).toBeInTheDocument();
    expect(within(read).getByText("소셜")).toBeInTheDocument();
  });

  it("keeps unread highlight + new marker on the visit; marks read only on LEAVE", async () => {
    api.list.mockResolvedValue(page([notif({ notification_id: "u", title: "새 소식", read: false })]));
    const { unmount } = renderScreen();
    const card = (await screen.findByText("새 소식")).closest(".ntf__card") as HTMLElement;
    // While the page is open, the unread notification stays highlighted (warm
    // background, no red dot) and announces "새 알림"; it is NOT marked read yet.
    expect(card.className).toContain("is-unread");
    expect(screen.getByRole("article", { name: /새 알림/ })).toBeInTheDocument();
    expect(api.readAll).not.toHaveBeenCalled();
    // Leaving the page marks everything read (clears the bell badge).
    unmount();
    await waitFor(() => expect(api.readAll).toHaveBeenCalledTimes(1));
  });

  it("under StrictMode, the highlight survives the double-mount and read-all is NOT fired early", async () => {
    api.list.mockResolvedValue(page([notif({ notification_id: "s", title: "긴급 소식", read: false })]));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <InLanguage language="ko">
        <StrictMode>
          <QueryClientProvider client={qc}>
            <MemoryRouter initialEntries={["/notifications"]}>
              <ToastProvider>
                <Routes>
                  <Route path="/notifications" element={<Notifications />} />
                </Routes>
              </ToastProvider>
            </MemoryRouter>
          </QueryClientProvider>
        </StrictMode>
      </InLanguage>,
    );
    const card = (await screen.findByText("긴급 소식")).closest(".ntf__card") as HTMLElement;
    expect(card.className).toContain("is-unread"); // still highlighted after mount→unmount→mount
    // Give the (cancelled) fake-unmount timer a tick; it must have been cleared.
    await new Promise((r) => setTimeout(r, 5));
    expect(api.readAll).not.toHaveBeenCalled();
  });

  it("notification cards are informational only — no navigation on tap", async () => {
    api.list.mockResolvedValue(page([notif({ notification_id: "n1", title: "출석 알림", deep_link: "/points" })]));
    renderScreen();
    const card = (await screen.findByText("출석 알림")).closest(".ntf__card") as HTMLElement;
    // Not a button/link, and clicking it does not navigate away.
    expect(card.tagName).not.toBe("BUTTON");
    expect(card.tagName).not.toBe("A");
    await userEvent.click(card);
    expect(screen.queryByTestId("route")).not.toBeInTheDocument(); // still on /notifications
  });

  it("a friend-request notification opens the Received Requests tab, naming its request", async () => {
    api.list.mockResolvedValue(
      page([
        notif({
          notification_id: "f1",
          group: "social",
          title: "Hana님이 친구 요청을 보냈어요",
          deep_link: "/social?tab=received&request=freq_9",
        }),
      ]),
    );
    renderScreen();
    const card = (await screen.findByText("Hana님이 친구 요청을 보냈어요")).closest(".ntf__card") as HTMLElement;
    expect(card.tagName).toBe("BUTTON"); // the one tappable card
    await userEvent.click(card);
    // The Social screen hands the request to the FriendRequestGate from here.
    expect(await screen.findByTestId("route")).toHaveTextContent("/social?tab=received&request=freq_9");
  });

  it("a friend-accepted notification opens the friend screens", async () => {
    api.list.mockResolvedValue(
      page([
        notif({
          notification_id: "f2",
          group: "social",
          title: "Hana님이 친구 요청을 수락했어요",
          deep_link: "/social",
        }),
      ]),
    );
    renderScreen();
    await userEvent.click(
      (await screen.findByText("Hana님이 친구 요청을 수락했어요")).closest(".ntf__card") as HTMLElement,
    );
    expect(await screen.findByTestId("route")).toHaveTextContent("/social");
  });

  it("shows the all-notifications empty state", async () => {
    api.list.mockResolvedValue(page([]));
    renderScreen();
    expect(await screen.findByText("아직 새로운 알림이 없어요")).toBeInTheDocument();
  });

  it("shows the filtered empty state", async () => {
    api.list.mockImplementation((p: { group?: string }) =>
      Promise.resolve(p.group === "social" ? page([]) : page([notif()])),
    );
    renderScreen();
    await screen.findByText("제목");
    await userEvent.click(screen.getByRole("tab", { name: "소셜 알림 보기" }));
    expect(await screen.findByText("해당 알림이 없어요")).toBeInTheDocument();
  });

  it("does not flash the empty state before the first fetch resolves", async () => {
    let resolve!: (v: unknown) => void;
    api.list.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    renderScreen();
    expect(screen.queryByText("아직 새로운 알림이 없어요")).not.toBeInTheDocument();
    resolve(page([]));
    expect(await screen.findByText("아직 새로운 알림이 없어요")).toBeInTheDocument();
  });

  it("stale filter responses never replace the current filter's results", async () => {
    let resolveLearning!: (v: unknown) => void;
    api.list.mockImplementation((p: { group?: string }) => {
      if (p.group === "learning")
        return new Promise((r) => {
          resolveLearning = r;
        });
      if (p.group === "announcement") return Promise.resolve(page([notif({ title: "공지 항목" })]));
      return Promise.resolve(page([notif({ title: "전체 항목" })]));
    });
    renderScreen();
    await screen.findByText("전체 항목");
    await userEvent.click(screen.getByRole("tab", { name: "학습 알림 보기" })); // slow, pending
    await userEvent.click(screen.getByRole("tab", { name: "공지 알림 보기" })); // fast, wins
    await screen.findByText("공지 항목");
    // The late learning response must be ignored (seq guard).
    resolveLearning(page([notif({ title: "학습 항목" })]));
    await waitFor(() => expect(screen.queryByText("학습 항목")).not.toBeInTheDocument());
    expect(screen.getByText("공지 항목")).toBeInTheDocument();
  });

  it("scroll near the bottom loads the next page, appending + deduping by id", async () => {
    api.list
      .mockResolvedValueOnce(
        page(
          [notif({ notification_id: "A", title: "카드 A" }), notif({ notification_id: "B", title: "카드 B" })],
          "cur1",
        ),
      )
      .mockResolvedValueOnce(
        page(
          [notif({ notification_id: "B", title: "카드 B" }), notif({ notification_id: "C", title: "카드 C" })],
          null,
        ),
      );
    renderScreen();
    await screen.findByText("카드 A");
    expect(api.list).toHaveBeenCalledTimes(1);

    fireScroll(); // sentinel enters viewport → loadMore(cur1)
    await screen.findByText("카드 C");
    expect(api.list).toHaveBeenNthCalledWith(2, expect.objectContaining({ cursor: "cur1" }));
    // Overlapping "B" appears exactly once (dedupe).
    expect(screen.getAllByText("카드 B")).toHaveLength(1);
    expect(screen.getByText("카드 A")).toBeInTheDocument();
  });

  // Regression: a realtime notification reset the inbox like a filter change
  // — skeleton, every older page dropped, scrolled back to the top.
  it("a notification arriving while open is merged on top, keeping loaded pages and the scroll", async () => {
    api.list
      .mockResolvedValueOnce(page([notif({ notification_id: "A", title: "카드 A" })], "cur1"))
      .mockResolvedValueOnce(page([notif({ notification_id: "B", title: "카드 B" })], null))
      .mockResolvedValueOnce(
        page(
          [notif({ notification_id: "N", title: "새 카드" }), notif({ notification_id: "A", title: "카드 A" })],
          "cur2",
        ),
      );
    const { container } = renderScreen();
    await screen.findByText("카드 A");
    fireScroll();
    await screen.findByText("카드 B");
    const scroller = container.querySelector<HTMLElement>(".ntf__scroll")!;
    scroller.scrollTop = 400;

    act(() => emitUserEvent({ id: "1-0", type: "notification.created", data: {} }));

    await screen.findByText("새 카드");
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: undefined }));
    expect(screen.getAllByText("카드 A")).toHaveLength(1);
    expect(screen.getByText("카드 B")).toBeInTheDocument();
    expect(scroller.scrollTop).toBe(400);
    const titles = screen.getAllByText(/카드/).map((el) => el.textContent);
    expect(titles.indexOf("새 카드")).toBeLessThan(titles.indexOf("카드 A"));
  });

  it("repeated scroll triggers do not double-load or duplicate items", async () => {
    api.list
      .mockResolvedValueOnce(page([notif({ notification_id: "A", title: "카드 A" })], "cur1"))
      .mockResolvedValueOnce(page([notif({ notification_id: "Z", title: "카드 Z" })], null));
    renderScreen();
    await screen.findByText("카드 A");
    fireScroll();
    fireScroll(); // second trigger while the first is in-flight must be ignored
    await screen.findByText("카드 Z");
    fireScroll(); // cursor exhausted (done) → no further calls
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    expect(screen.getAllByText("카드 Z")).toHaveLength(1);
  });

  it("failed pagination keeps existing items and offers retry", async () => {
    api.list
      .mockResolvedValueOnce(page([notif({ notification_id: "A", title: "카드 A" })], "cur1"))
      .mockRejectedValueOnce(new Error("net"))
      .mockResolvedValueOnce(page([notif({ notification_id: "B", title: "카드 B" })], null));
    renderScreen();
    await screen.findByText("카드 A");
    fireScroll();
    // Page-2 failure: existing items stay, a retry control appears.
    const retry = await screen.findByRole("button", { name: "더 불러오기" });
    expect(screen.getByText("카드 A")).toBeInTheDocument();
    await userEvent.click(retry);
    await screen.findByText("카드 B");
    expect(screen.getByText("카드 A")).toBeInTheDocument();
  });
});
