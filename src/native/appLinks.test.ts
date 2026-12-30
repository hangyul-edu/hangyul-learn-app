import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/config", () => ({
  NATIVE_URL_SCHEME: "com.talkhangyul.hangyul",
  publicWebOrigin: () => "https://app.talkhangyul.com",
}));

import { authReturnPath, openAppLink, websiteInvitePath } from "./appLinks";

let assign: ReturnType<typeof vi.fn>;
let here = "/home";
beforeEach(() => {
  sessionStorage.clear();
  here = "/home";
  assign = vi.fn((path: string) => {
    here = path;
  });
  vi.stubGlobal("location", {
    assign,
    get pathname() {
      return here.split("?")[0];
    },
    get search() {
      const q = here.indexOf("?");
      return q < 0 ? "" : here.slice(q);
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("authReturnPath", () => {
  it("maps the API's native completion URL to the app's /auth/complete", () => {
    expect(authReturnPath("com.talkhangyul.hangyul://auth/complete?login_code=abc&return_to=%2F")).toBe(
      "/auth/complete?login_code=abc&return_to=%2F",
    );
  });

  it("refuses another scheme, another page, and garbage", () => {
    expect(authReturnPath("evil://auth/complete?login_code=x")).toBeNull();
    expect(authReturnPath("com.talkhangyul.hangyul://profile?x=1")).toBeNull();
    expect(authReturnPath("https://app.talkhangyul.com/auth/complete?login_code=x")).toBeNull();
    expect(authReturnPath("not a url")).toBeNull();
  });
});

describe("websiteInvitePath", () => {
  const site = "https://app.talkhangyul.com";
  it("opens a friend invitation from the website", () => {
    expect(websiteInvitePath("https://app.talkhangyul.com/friend/invite/abc_123", site)).toBe("/friend/invite/abc_123");
  });

  it("ignores other pages, other sites and plain http", () => {
    expect(websiteInvitePath("https://app.talkhangyul.com/account/payment", site)).toBeNull();
    // The marketing site, which has no invitation page.
    expect(websiteInvitePath("https://talkhangyul.com/friend/invite/abc", site)).toBeNull();
    expect(websiteInvitePath("https://www.talkhangyul.com/friend/invite/abc", site)).toBeNull();
    expect(websiteInvitePath("https://evil.example/friend/invite/abc", site)).toBeNull();
    expect(websiteInvitePath("http://talkhangyul.com/friend/invite/abc", site)).toBeNull();
    expect(websiteInvitePath("https://app.talkhangyul.com/friend/invite/../x", site)).toBeNull();
  });
});

describe("openAppLink", () => {
  const signIn = "com.talkhangyul.hangyul://auth/complete?login_code=c";
  const invite = "https://app.talkhangyul.com/friend/invite/tok";

  it("opens the launch URL once, however many page loads replay it", () => {
    expect(openAppLink(signIn, "launch")).toBe(true);
    expect(openAppLink(signIn, "launch")).toBe(true);
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith("/auth/complete?login_code=c");
  });

  it("does not open the launch link again on the loads that follow it", () => {
    // Cold start from an invitation, then a sign-in and its return.
    openAppLink(invite, "launch");
    expect(assign).toHaveBeenLastCalledWith("/friend/invite/tok");
    here = "/auth/complete?login_code=next";
    // The next page load is handed the same launch URL again.
    expect(openAppLink(invite, "launch")).toBe(true);
    expect(assign).toHaveBeenCalledTimes(1);
    expect(here).toBe("/auth/complete?login_code=next");
  });

  it("opens the same link tapped again later, but not twice for one arrival", () => {
    vi.useFakeTimers();
    try {
      // iOS cold start: the launching link arrives both as appUrlOpen and as
      // the launch URL.
      openAppLink(invite, "live");
      openAppLink(invite, "launch");
      openAppLink(invite, "live");
      expect(assign).toHaveBeenCalledTimes(1);
      // Later: the member is elsewhere and taps the same invitation again.
      here = "/home";
      vi.advanceTimersByTime(60_000);
      expect(openAppLink(invite, "live")).toBe(true);
      expect(assign).toHaveBeenCalledTimes(2);
      // ...and the launch URL replayed on that load still stays put.
      here = "/courses";
      openAppLink(invite, "launch");
      expect(assign).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves other URLs alone", () => {
    expect(openAppLink("https://example.com/x", "live")).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });
});
