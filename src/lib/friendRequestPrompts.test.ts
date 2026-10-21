import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_REMEMBERED_REQUESTS,
  friendRequestIdFromLink,
  isSocialLink,
  openFriendRequestPrompt,
  promptEligiblePath,
  promptOrder,
  rememberShownFriendRequest,
  resetShownFriendRequests,
  shownFriendRequests,
  subscribeFriendRequestPrompts,
} from "./friendRequestPrompts";

afterEach(() => resetShownFriendRequests());

describe("promptEligiblePath", () => {
  it("allows the main screens and every other ordinary screen", () => {
    for (const p of ["/home", "/courses", "/recommend", "/league", "/social", "/profile", "/notifications", "/settings", "/series/s1"]) {
      expect(promptEligiblePath(p), p).toBe(true);
    }
  });
  it("defers inside a lecture, a learning session, a review and the invite landing", () => {
    for (const p of ["/lectures/l1", "/lectures/l1/practice", "/lectures/l1/speak", "/session/conversation", "/session/topik", "/review/question/q1", "/review/sentence/s1", "/friend/invite/tok"]) {
      expect(promptEligiblePath(p), p).toBe(false);
    }
  });
});

describe("promptOrder", () => {
  it("raises the request that has waited longest first, ids breaking ties, undated last", () => {
    const r = (request_id: string, created_at?: string) => ({ request_id, user_id: "u", nickname: null, created_at });
    const ordered = promptOrder([
      r("b", "2026-10-21T09:00:00Z"),
      r("undated"),
      r("c", "2026-10-21T08:00:00Z"),
      r("a", "2026-10-21T09:00:00Z"),
    ]);
    expect(ordered.map((x) => x.request_id)).toEqual(["c", "a", "b", "undated"]);
  });
});

describe("shown-once memory", () => {
  it("remembers per account, survives a reload (storage) and never a different account", () => {
    expect(shownFriendRequests("u1").has("r1")).toBe(false);
    rememberShownFriendRequest("u1", "r1");
    expect(shownFriendRequests("u1").has("r1")).toBe(true);
    expect(shownFriendRequests("u2").has("r1")).toBe(false);
    // A fresh process reads it back from storage.
    expect(JSON.parse(localStorage.getItem("hangyul.friendRequestPrompts.v1.u1") as string)).toEqual(["r1"]);
  });
  it("keeps only the newest ids past the cap", () => {
    for (let i = 0; i < MAX_REMEMBERED_REQUESTS + 5; i++) rememberShownFriendRequest("u1", `r${i}`);
    const set = shownFriendRequests("u1");
    expect(set.size).toBe(MAX_REMEMBERED_REQUESTS);
    expect(set.has("r0")).toBe(false);
    expect(set.has(`r${MAX_REMEMBERED_REQUESTS + 4}`)).toBe(true);
  });
  it("is empty without an account", () => {
    expect(shownFriendRequests(null).size).toBe(0);
  });
});

describe("explicit opens", () => {
  it("delivers to the subscriber, and holds asks made before one exists", () => {
    const unsub0 = subscribeFriendRequestPrompts(() => {});
    unsub0();
    openFriendRequestPrompt("early");
    const fn = vi.fn();
    const unsub = subscribeFriendRequestPrompts(fn);
    expect(fn).toHaveBeenCalledWith("early");
    openFriendRequestPrompt("late");
    expect(fn).toHaveBeenLastCalledWith("late");
    unsub();
  });
});

describe("deep links", () => {
  it("reads the request a friend-request notification names", () => {
    expect(friendRequestIdFromLink("/social?tab=received&request=freq_1")).toBe("freq_1");
    expect(friendRequestIdFromLink("/social")).toBeNull();
    expect(friendRequestIdFromLink("/points?request=x")).toBeNull();
    expect(friendRequestIdFromLink(null)).toBeNull();
  });
  it("tells a friend-screen link from the rest", () => {
    expect(isSocialLink("/social")).toBe(true);
    expect(isSocialLink("/social?tab=received")).toBe(true);
    expect(isSocialLink("/socialx")).toBe(false);
    expect(isSocialLink("/points")).toBe(false);
    expect(isSocialLink(undefined)).toBe(false);
  });
});
