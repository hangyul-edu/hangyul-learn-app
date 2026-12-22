/**
 * ChannelTalk web SDK loader and identity owner.
 *
 * Boots the ChannelTalk JS SDK once at app startup **only** when a plugin key
 * is configured via `VITE_CHANNEL_TALK_PLUGIN_KEY` (web and native builds
 * alike). When it's absent (local dev) this is a no-op, and
 * `openCustomerSupportChat` reports that no messenger is available.
 *
 * We install `window.ChannelIO` synchronously as a command queue (the SDK's
 * standard bootstrap), so calls made before the remote script finishes loading
 * — e.g. `showMessenger` from the FAQ support button — are queued and replayed.
 * The default in-page launcher is hidden because the app renders its own
 * floating "채팅 상담하기" button.
 *
 * Identity: `memberId` / `memberHash` are **boot** options (the SDK's
 * `updateUser` cannot change who the user is), so identifying a member means
 * re-booting. This module remembers which member the SDK is booted as, so it
 * re-boots only when that changes, and `resetChannelTalkUser` shuts the
 * member session down on sign-out — otherwise the next person on a shared
 * device would open the previous member's conversations.
 *
 * The member-hash secret never reaches the browser: the hash comes from
 * `GET /support/channel-talk/identity`, signed on the server.
 */

export const CHANNEL_TALK_PLUGIN_KEY = (import.meta.env.VITE_CHANNEL_TALK_PLUGIN_KEY ?? "").trim();

declare global {
  interface Window {
    // Set by the SDK bootstrap to guarantee the remote script loads once.
    ChannelIOInitialized?: boolean;
  }
}

export function isChannelTalkConfigured(): boolean {
  return CHANNEL_TALK_PLUGIN_KEY.length > 0;
}

/** Command-queue shape the bootstrap installs before the real SDK loads. */
type ChannelIOQueue = ((...args: unknown[]) => void) & {
  q?: unknown[][];
  c?: (args: unknown[]) => void;
};

/** `boot` callback: `error` is set when ChannelTalk refused the boot (e.g. a
 * member hash that does not match the member id). */
type BootCallback = (error: unknown, user?: unknown) => void;

/** Whom the SDK is currently booted as: `undefined` = not booted by us yet,
 * `null` = anonymous, otherwise the member id. */
let bootedAs: string | null | undefined;

/** Install the `window.ChannelIO` queue and inject the remote script once. */
function loadSdk(): void {
  const w = window;
  if (typeof w.ChannelIO !== "function") {
    // ChannelTalk's install snippet: calls made before the SDK loads are
    // queued, each as its argument list, and replayed by the SDK.
    const ch: ChannelIOQueue = (...args: unknown[]) => ch.c?.(args);
    ch.q = [];
    ch.c = (args) => {
      ch.q?.push(args);
    };
    w.ChannelIO = ch;
  }
  if (w.ChannelIOInitialized) return;
  w.ChannelIOInitialized = true;
  const script = document.createElement("script");
  script.async = true;
  script.src = "https://cdn.channel.io/plugin/ch-plugin-web.js";
  const first = document.getElementsByTagName("script")[0];
  if (first?.parentNode) first.parentNode.insertBefore(script, first);
  else document.head.appendChild(script);
}

function anonymousBootOptions(): Record<string, unknown> {
  return {
    pluginKey: CHANNEL_TALK_PLUGIN_KEY,
    // The app has its own floating support button — hide the SDK's launcher.
    hideChannelButtonOnBoot: true,
  };
}

/**
 * Query parameters that carry a one-time credential or a payment window's
 * result: Toss's `authKey` and the member's `customerKey` (and a failed
 * window's `code` / `message`) on the return from a registration window, the
 * sign-in returns' `login_code` / `reauth_code`. The page that receives them
 * is the page the app boots on, and ChannelTalk records the page it is booted
 * on (its page view, the page a chat is opened from) on its own servers.
 */
const PRIVATE_QUERY_PARAMS = ["authKey", "customerKey", "code", "message", "login_code", "reauth_code", "state"];

/** The current page without its private query parameters, or null when it has none. */
export function channelTalkSafePage(href: string = window.location.href): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const found = PRIVATE_QUERY_PARAMS.filter((name) => url.searchParams.has(name));
  if (found.length === 0) return null;
  for (const name of found) url.searchParams.delete(name);
  return url.toString();
}

/** Whether a stripped page was given to the SDK (`setPage`) and still stands. */
let pagePinned = false;

/**
 * Boot with the page ChannelTalk may know: the current one stripped of its
 * private parameters (`setPage`), queued before `boot` so it applies to the
 * page view the boot records. On an ordinary page the SDK reads the page
 * itself — after `resetPage` when an earlier boot pinned a stripped one.
 */
function bootOn(
  channel: (command: string, ...args: unknown[]) => void,
  options: Record<string, unknown>,
  cb?: BootCallback | (() => void),
) {
  const safePage = channelTalkSafePage();
  if (safePage) {
    channel("setPage", safePage);
    pagePinned = true;
  } else if (pagePinned) {
    channel("resetPage");
    pagePinned = false;
  }
  if (cb) channel("boot", options, cb);
  else channel("boot", options);
}

/**
 * Boot ChannelTalk anonymously if a plugin key is configured. Safe to call
 * once at startup; a no-op when unconfigured or outside the browser.
 */
export function bootChannelTalk(): void {
  if (typeof window === "undefined" || !isChannelTalkConfigured()) return;
  loadSdk();
  if (channelTalkSafePage() === null) {
    bootAnonymously();
    return;
  }
  // The app was opened on a page carrying a one-time credential (a payment
  // window's return, a sign-in return). `setPage` is queued before `boot`, but
  // the SDK documents no guarantee that its boot never reads the real URL, so
  // the boot waits until the app has consumed the return and dropped the query
  // (it does at once). Only if that never happens does it boot with the
  // stripped page after BOOT_DEFER_LIMIT_MS.
  const deferredSince = Date.now();
  const timer = window.setInterval(() => {
    if (channelTalkSafePage() !== null && Date.now() - deferredSince < BOOT_DEFER_LIMIT_MS) return;
    window.clearInterval(timer);
    // A sign-in may have identified the member meanwhile; an anonymous boot
    // now would replace that identity.
    if (bootedAs === undefined) bootAnonymously();
  }, BOOT_DEFER_POLL_MS);
}

/** How often a deferred startup boot checks the address, and how long it waits at most. */
const BOOT_DEFER_POLL_MS = 200;
const BOOT_DEFER_LIMIT_MS = 60_000;

function bootAnonymously(): void {
  if (typeof window.ChannelIO === "function") bootOn(window.ChannelIO, anonymousBootOptions());
  bootedAs = null;
}

/**
 * Identify the signed-in member with the ChannelTalk SDK, then call `onReady`.
 *
 * Re-boots with `memberId` (+ the server-signed `memberHash` when there is
 * one) only when the SDK is not already booted as this member. If ChannelTalk
 * refuses the identity (wrong hash, or verification enforced and no hash) it
 * falls back to an anonymous boot so support stays reachable; `onReady`
 * receives whether the member was identified. A no-op returning `false` when
 * unconfigured or the SDK isn't installed — the caller decides what to do.
 */
export function identifyChannelTalkUser(
  params: {
    memberId: string;
    memberHash?: string | null;
    name?: string | null;
  },
  onReady?: (identified: boolean) => void,
): boolean {
  if (typeof window === "undefined" || !isChannelTalkConfigured()) return false;
  const channel = window.ChannelIO;
  if (typeof channel !== "function") return false;
  if (bootedAs === params.memberId) {
    if (params.name) channel("updateUser", { profile: { name: params.name } });
    onReady?.(true);
    return true;
  }
  const options = {
    ...anonymousBootOptions(),
    memberId: params.memberId,
    ...(params.memberHash ? { memberHash: params.memberHash } : {}),
    ...(params.name ? { profile: { name: params.name } } : {}),
  };
  bootedAs = params.memberId;
  const onBoot: BootCallback = (error) => {
    if (!error) {
      onReady?.(true);
      return;
    }
    // Identity refused: keep support reachable as an anonymous visitor rather
    // than leaving the messenger un-booted.
    bootedAs = null;
    bootOn(channel, anonymousBootOptions(), () => onReady?.(false));
  };
  bootOn(channel, options, onBoot);
  return true;
}

/**
 * End the member's ChannelTalk session (call on sign-out): shut the SDK down
 * and boot it again anonymously, so the next person using this browser can't
 * read the previous member's chats. A no-op when the SDK was never booted as a
 * member.
 */
export function resetChannelTalkUser(onReady?: () => void): void {
  if (typeof window === "undefined" || !isChannelTalkConfigured()) return;
  const channel = window.ChannelIO;
  if (typeof channel !== "function" || !bootedAs) {
    onReady?.();
    return;
  }
  channel("shutdown");
  bootedAs = null;
  bootOn(channel, anonymousBootOptions(), () => onReady?.());
}

/** The member id the SDK is booted as (`null` anonymous, `undefined` never
 * booted here). Exposed for the support entry point and tests. */
export function channelTalkBootedAs(): string | null | undefined {
  return bootedAs;
}
