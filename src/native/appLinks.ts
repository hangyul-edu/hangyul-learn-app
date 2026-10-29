/**
 * Links that open the native apps, and the in-app page each one stands for:
 *
 * - **Sign-in returns** — `<scheme>://auth/complete?…`, where the API ends a
 *   native sign-in (native/authSession.ts). They arrive as the system sign-in
 *   session's result, or as an app link when Android ended the app while the
 *   sign-in tab was open.
 * - **Friend invitations shared as website links** —
 *   `https://<website>/friend/invite/<token>` (Android App Links, iOS
 *   Universal Links).
 *
 * Two ways in, opened differently:
 *
 * - **The launch URL** (`"launch"`) is opened **once per app process**. The
 *   platform keeps the link that launched the app for the life of the process
 *   (Android's launch intent, iOS's last opened URL) and `App.getLaunchUrl()`
 *   answers it again on every page load — including the loads these links
 *   themselves cause. Without a memory that survives those loads, a reload
 *   would navigate back to the link every time: a sign-in completion opening
 *   itself forever, or an invitation swallowing the sign-in or payment return
 *   that came after it.
 * - **A link tapped while the app runs** (`"live"`, `appUrlOpen`) always
 *   opens: tapping the same invitation again later must work. Only a repeat
 *   within a few seconds is dropped — iOS can hand the launching link over
 *   both ways at once.
 *
 * The memory is `sessionStorage`, which lasts exactly as long as the
 * WebView's page session (the process), unlike module state, which every
 * load resets.
 */
import { NATIVE_URL_SCHEME, publicWebOrigin } from "../lib/config";

const OPENED_KEY = "hangyul.app-links-opened.v2";

/** The one in-app page a sign-in may return to. */
const COMPLETE_PATH = "/auth/complete";

/** A live link arriving again within this long is the same arrival. */
const REPEAT_WINDOW_MS = 3000;

/** How a link reached the app (see the module comment). */
export type AppLinkSource = "launch" | "live";

/**
 * Open the in-app page `raw` stands for. Returns true when `raw` is one of
 * the app's links (opened now, or already opened as described above), false
 * for anything else.
 */
export function openAppLink(raw: string, source: AppLinkSource): boolean {
  const path = authReturnPath(raw) ?? websiteInvitePath(raw, publicWebOrigin());
  if (!path) return false;
  const last = lastOpened(raw);
  if (last !== undefined && (source === "launch" || Date.now() - last < REPEAT_WINDOW_MS)) return true;
  remember(raw);
  // A full load, as the web flow arrives at these pages: /auth/complete
  // starts from the stored verifier exactly as it does on the web.
  if (window.location.pathname + window.location.search !== path) window.location.assign(path);
  return true;
}

/** `/auth/complete?…` for this app's scheme, else null. */
export function authReturnPath(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!NATIVE_URL_SCHEME || url.protocol !== `${NATIVE_URL_SCHEME.toLowerCase()}:`) return null;
  // `scheme://auth/complete` parses with "auth" as the host.
  const path = `/${url.host}${url.pathname}`.replace(/\/{2,}/g, "/");
  return path === COMPLETE_PATH ? path + url.search : null;
}

/** The in-app path of a friend invitation on the website (also www.), else null. */
export function websiteInvitePath(raw: string, website: string): string | null {
  let url: URL;
  let site: URL;
  try {
    url = new URL(raw);
    site = new URL(website);
  } catch {
    return null;
  }
  const bare = (host: string) => host.replace(/^www\./, "");
  if (url.protocol !== "https:" || bare(url.host) !== bare(site.host)) return null;
  return /^\/friend\/invite\/[A-Za-z0-9_-]+$/.test(url.pathname) ? url.pathname : null;
}

type Opened = [url: string, at: number];

function opened(): Opened[] {
  try {
    const list = JSON.parse(sessionStorage.getItem(OPENED_KEY) ?? "[]") as unknown;
    return Array.isArray(list)
      ? list.filter((v): v is Opened => Array.isArray(v) && typeof v[0] === "string" && typeof v[1] === "number")
      : [];
  } catch {
    return [];
  }
}

/** When `raw` was last opened in this process, if it was. */
function lastOpened(raw: string): number | undefined {
  return opened().find(([url]) => url === raw)?.[1];
}

function remember(raw: string): void {
  try {
    // Bounded: a process sees a handful of links.
    const others = opened().filter(([url]) => url !== raw);
    sessionStorage.setItem(OPENED_KEY, JSON.stringify([...others, [raw, Date.now()]].slice(-20)));
  } catch {
    /* storage unavailable: the link may open again after a reload */
  }
}
