import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// CHANNEL_TALK_PLUGIN_KEY is read from import.meta.env at module load, so each
// test stubs the env and re-imports the module fresh via resetModules.

describe("bootChannelTalk", () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    delete (window as unknown as { ChannelIO?: unknown }).ChannelIO;
    delete (window as unknown as { ChannelIOInitialized?: unknown }).ChannelIOInitialized;
    document.querySelectorAll('script[src*="ch-plugin-web.js"]').forEach((s) => s.remove());
  });

  it("is a no-op when no plugin key is configured", async () => {
    vi.stubEnv("VITE_CHANNEL_TALK_PLUGIN_KEY", "");
    const { bootChannelTalk, isChannelTalkConfigured } = await import("./channelTalk");

    expect(isChannelTalkConfigured()).toBe(false);
    bootChannelTalk();

    expect((window as unknown as { ChannelIO?: unknown }).ChannelIO).toBeUndefined();
    expect(document.querySelector('script[src*="ch-plugin-web.js"]')).toBeNull();
  });

  it("installs the queue, injects the SDK, and boots with the launcher hidden", async () => {
    vi.stubEnv("VITE_CHANNEL_TALK_PLUGIN_KEY", "test-plugin-key");
    const { bootChannelTalk, isChannelTalkConfigured } = await import("./channelTalk");

    expect(isChannelTalkConfigured()).toBe(true);
    bootChannelTalk();

    const ch = (window as unknown as { ChannelIO?: { q?: unknown[][] } }).ChannelIO;
    expect(typeof ch).toBe("function");
    // The boot command is queued (replayed once the remote script loads).
    expect(ch?.q).toContainEqual(["boot", { pluginKey: "test-plugin-key", hideChannelButtonOnBoot: true }]);
    expect(document.querySelector('script[src*="ch-plugin-web.js"]')).not.toBeNull();
  });

  it("injects the remote SDK script only once across boots", async () => {
    vi.stubEnv("VITE_CHANNEL_TALK_PLUGIN_KEY", "test-plugin-key");
    const { bootChannelTalk } = await import("./channelTalk");

    bootChannelTalk();
    bootChannelTalk();

    expect(document.querySelectorAll('script[src*="ch-plugin-web.js"]')).toHaveLength(1);
  });
});

describe("the page ChannelTalk is booted on", () => {
  const start = window.location.href;
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    window.history.replaceState(null, "", start);
    vi.unstubAllEnvs();
    delete (window as unknown as { ChannelIO?: unknown }).ChannelIO;
    delete (window as unknown as { ChannelIOInitialized?: unknown }).ChannelIOInitialized;
    document.querySelectorAll('script[src*="ch-plugin-web.js"]').forEach((s) => s.remove());
  });

  // Toss returns from a billing-auth window to the app's payment page with the
  // one-time authKey and the member's customerKey in the query; the app boots
  // on that very page (a reload, or the native shell loading the return).
  it("never boots on a payment window's authKey / customerKey: it waits until the app drops them", async () => {
    vi.useFakeTimers();
    try {
      window.history.replaceState(null, "", "/account/payment?customerKey=ck_fake_member&authKey=bln_fake_auth&tab=x");
      vi.stubEnv("VITE_CHANNEL_TALK_PLUGIN_KEY", "test-plugin-key");
      const { bootChannelTalk } = await import("./channelTalk");

      bootChannelTalk();
      const queue = (window as unknown as { ChannelIO?: { q?: unknown[][] } }).ChannelIO?.q ?? [];
      vi.advanceTimersByTime(1_000);
      // Nothing reaches the SDK while the credential is in the address.
      expect(queue.map((c) => c[0])).not.toContain("boot");

      // The app consumes the return and strips the query.
      window.history.replaceState(null, "", "/account/payment?tab=x");
      vi.advanceTimersByTime(500);
      expect(queue.map((c) => c[0])).toEqual(["boot"]);
      expect(JSON.stringify(queue)).not.toContain("bln_fake_auth");
      expect(JSON.stringify(queue)).not.toContain("ck_fake_member");
    } finally {
      vi.useRealTimers();
    }
  });

  it("boots with the stripped page if the parameters never go away", async () => {
    vi.useFakeTimers();
    try {
      window.history.replaceState(null, "", "/account/payment?customerKey=ck_fake_member&authKey=bln_fake_auth&tab=x");
      vi.stubEnv("VITE_CHANNEL_TALK_PLUGIN_KEY", "test-plugin-key");
      const { bootChannelTalk } = await import("./channelTalk");

      bootChannelTalk();
      vi.advanceTimersByTime(61_000);

      const queue = (window as unknown as { ChannelIO?: { q?: unknown[][] } }).ChannelIO?.q ?? [];
      const setPage = queue.findIndex((c) => c[0] === "setPage");
      const boot = queue.findIndex((c) => c[0] === "boot");
      expect(setPage).toBeGreaterThanOrEqual(0);
      expect(setPage).toBeLessThan(boot);
      const page = String(queue[setPage][1]);
      expect(page).toContain("/account/payment");
      expect(page).toContain("tab=x");
      expect(page).not.toContain("bln_fake_auth");
      expect(page).not.toContain("ck_fake_member");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not replace a member identified while the startup boot waited", async () => {
    vi.useFakeTimers();
    try {
      window.history.replaceState(null, "", "/login?login_code=fake-one-time");
      vi.stubEnv("VITE_CHANNEL_TALK_PLUGIN_KEY", "test-plugin-key");
      const { bootChannelTalk, identifyChannelTalkUser, channelTalkBootedAs } = await import("./channelTalk");

      bootChannelTalk();
      window.history.replaceState(null, "", "/");
      identifyChannelTalkUser({ memberId: "u1" });
      vi.advanceTimersByTime(1_000);

      const queue = (window as unknown as { ChannelIO?: { q?: unknown[][] } }).ChannelIO?.q ?? [];
      expect(queue.filter((c) => c[0] === "boot")).toHaveLength(1);
      expect(channelTalkBootedAs()).toBe("u1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("strips a failed window's code/message and the sign-in returns' codes", async () => {
    const { channelTalkSafePage } = await import("./channelTalk");
    expect(
      channelTalkSafePage("https://app.example/account/payment?code=REJECT_CARD_COMPANY&message=%EA%B1%B0%EC%A0%88"),
    ).toBe("https://app.example/account/payment");
    expect(channelTalkSafePage("https://app.example/login?login_code=fake-one-time")).toBe("https://app.example/login");
    expect(channelTalkSafePage("https://app.example/faq?q=refund")).toBeNull();
  });

  it("lets the SDK read the page itself again once the private parameters are gone", async () => {
    window.history.replaceState(null, "", "/account/payment?customerKey=ck_fake_member&authKey=bln_fake_auth");
    vi.stubEnv("VITE_CHANNEL_TALK_PLUGIN_KEY", "test-plugin-key");
    const { bootChannelTalk, identifyChannelTalkUser } = await import("./channelTalk");
    // A sign-in that happens while the return is still in the address boots
    // the member with the stripped page.
    bootChannelTalk();
    identifyChannelTalkUser({ memberId: "u0" });

    // The app has consumed the return and dropped the parameters.
    window.history.replaceState(null, "", "/account/payment");
    const queue = (window as unknown as { ChannelIO?: { q?: unknown[][] } }).ChannelIO?.q ?? [];
    const before = queue.length;
    identifyChannelTalkUser({ memberId: "u1" });

    const later = queue.slice(before).map((c) => c[0]);
    expect(later).toEqual(["resetPage", "boot"]);
    expect(JSON.stringify(queue)).not.toContain("bln_fake_auth");
  });
});
