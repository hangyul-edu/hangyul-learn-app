/**
 * The member app's Content-Security-Policy. Build-time only: vite.config.ts
 * and the tests import this, the app never does.
 *
 * Two policies are enforced together, and a request must pass both:
 *
 * - HEADER_POLICY, sent by Vercel (vercel.json, which must repeat it word for
 *   word: csp.test.ts) and by the API when it hosts the build (apps/api/spa.py).
 *   It cannot vary per deployment, so it is the upper bound: exact script,
 *   style, font and frame hosts, no inline script, no eval, no plugins, no
 *   framing; fetches only over https/wss.
 * - documentPolicy(), written into index.html as a <meta> at build time
 *   (cspMetaPlugin). It knows the build's own environment, so it pins
 *   connect-src to this deployment's API and LiveKit server and leaves out
 *   ChannelTalk when no plugin key is set. A <meta> policy cannot carry
 *   frame-ancestors, which is why the header exists at all.
 *
 * Where each source comes from:
 * - script: the bundle; the Toss Payments SDKs (src/lib/tossPayments.ts);
 *   ChannelTalk's loader and the messenger it starts (src/lib/channelTalk.ts).
 *   No inline script: the language-pack preload is an external file
 *   (vite.config.ts) and the build fails if an inline one appears.
 * - style: the bundle's CSS and Pretendard's stylesheet (index.html). React's
 *   `style` props go through the CSSOM, which CSP does not govern. ChannelTalk
 *   needs 'unsafe-inline': its loader writes markup with style attributes and
 *   its messenger (styled-components) injects <style> elements into an
 *   about:blank frame that inherits this policy. Without a plugin key the
 *   document policy drops it.
 * - img / media: the API's /media redirects to presigned storage URLs, TTS
 *   audio is a presigned URL, lecture video is Cloudflare Stream HLS. The
 *   storage bucket, CDN and Stream account are admin-editable settings on the
 *   API, so a host list fixed at build time would break the first time an
 *   operator changes them; these two stay at any https host (plus data: for
 *   the unlock silence in lib/unlockedAudio.ts and blob: for hls.js's
 *   MediaSource). A development build against a local API on plain http
 *   (only native development allows one: scripts/native-build.mjs) also
 *   takes media from that API under both loopback names — the dev API's mock
 *   video host and its /media links name it by api_base_url (127.0.0.1),
 *   which need not be how the app reaches it (localhost via adb reverse).
 *   An https API adds nothing: deployed builds stay https-only.
 * - connect: the API (REST, the /events/stream SSE), LiveKit's signalling
 *   (wss) and its https validate call, hls.js fetching Stream playlists and
 *   segments, Toss's SDK calls and ChannelTalk's API and websocket.
 * - frame: Toss's payment windows and ChannelTalk's messenger.
 * - worker: hls.js runs its transmuxer in a worker built from a blob: URL.
 * - form-action: every form submits through script; Toss's return is a
 *   redirect (src/lib/paymentReturn.ts), not a form post.
 */

import type { Plugin } from "vite";

type Policy = Readonly<Record<string, readonly string[]>>;

const TOSS_SCRIPTS = "https://js.tosspayments.com";
// The SDKs' payment windows, API and logging hosts are all under this domain
// (payment-widget., payment-gateway., api., event., log.…).
const TOSS_HOSTS = "https://*.tosspayments.com";
const PRETENDARD = "https://cdn.jsdelivr.net";
// Cloudflare Stream playback: customer-<code>.cloudflarestream.com, where the
// code is an admin-editable API setting.
const STREAM_PLAYBACK = "https://*.cloudflarestream.com";
// ChannelTalk's published allow-list (developers.channel.io/docs/content-security-policy),
// less its Sentry hosts: those only report the SDK's own errors.
const CHANNEL = "https://*.channel.io";
const CHANNEL_CONNECT = [CHANNEL, "https://*.channel.app", "wss://*.channel.io"];

const ANY_HTTPS_MEDIA = ["'self'", "data:", "blob:", "https:"];
// Directives that do not depend on the build: the end of both policies.
const TAIL: Policy = {
  "worker-src": ["'self'", "blob:"],
  "manifest-src": ["'self'"],
  "object-src": ["'none'"],
  "base-uri": ["'self'"],
  "form-action": ["'self'"],
};

export const HEADER_POLICY: Policy = {
  "default-src": ["'self'"],
  "script-src": ["'self'", TOSS_SCRIPTS, CHANNEL],
  "style-src": ["'self'", "'unsafe-inline'", PRETENDARD],
  "font-src": ["'self'", "data:", PRETENDARD, CHANNEL],
  "img-src": ANY_HTTPS_MEDIA,
  "media-src": ANY_HTTPS_MEDIA,
  "connect-src": ["'self'", "https:", "wss:"],
  "frame-src": [TOSS_HOSTS, CHANNEL],
  ...TAIL,
  "frame-ancestors": ["'none'"],
};

type BuildEnv = {
  /** VITE_API_BASE_URL — empty means the same origin ("/api"). */
  apiBaseUrl?: string;
  /** CSP_LIVEKIT_URL — the LiveKit URL the API hands out (its LIVEKIT_URL). */
  livekitUrl?: string;
  /** Whether VITE_CHANNEL_TALK_PLUGIN_KEY is set. */
  channelTalk?: boolean;
};

export function documentPolicy(env: BuildEnv): Policy {
  const channel = Boolean(env.channelTalk);
  return {
    "default-src": ["'self'"],
    "script-src": ["'self'", TOSS_SCRIPTS, ...(channel ? [CHANNEL] : [])],
    "style-src": ["'self'", ...(channel ? ["'unsafe-inline'"] : []), PRETENDARD],
    "font-src": ["'self'", "data:", PRETENDARD, ...(channel ? [CHANNEL] : [])],
    "img-src": unique([...ANY_HTTPS_MEDIA, ...localApiMedia(env.apiBaseUrl)]),
    "media-src": unique([...ANY_HTTPS_MEDIA, ...localApiMedia(env.apiBaseUrl)]),
    "connect-src": unique([
      "'self'",
      ...apiOrigins(env.apiBaseUrl),
      ...livekitOrigins(env.livekitUrl),
      STREAM_PLAYBACK,
      TOSS_HOSTS,
      ...(channel ? CHANNEL_CONNECT : []),
    ]),
    "frame-src": [TOSS_HOSTS, ...(channel ? [CHANNEL] : [])],
    ...TAIL,
  };
}

export function serializePolicy(policy: Policy): string {
  return Object.entries(policy)
    .map(([name, sources]) => [name, ...sources].join(" "))
    .join("; ");
}

function apiOrigins(url: string | undefined): string[] {
  const value = (url ?? "").trim();
  // Relative ("/api") or empty: the app's own origin, already 'self'.
  if (!value || value.startsWith("/")) return [];
  return [origin(value, "VITE_API_BASE_URL")];
}

const LOOPBACK_NAMES = ["localhost", "127.0.0.1"];

/** A local http API's origin under each loopback name, for its media; nothing
 * for an https or non-loopback API. */
function localApiMedia(url: string | undefined): string[] {
  const value = (url ?? "").trim();
  if (!value || value.startsWith("/")) return [];
  const parsed = new URL(origin(value, "VITE_API_BASE_URL"));
  if (parsed.protocol !== "http:" || !LOOPBACK_NAMES.includes(parsed.hostname)) return [];
  const port = parsed.port ? `:${parsed.port}` : "";
  return LOOPBACK_NAMES.map((name) => `http://${name}${port}`);
}

/** livekit-client signals over ws(s) and calls the same host over http(s)
 * (`/rtc/validate`) when a connection fails. */
function livekitOrigins(url: string | undefined): string[] {
  const value = (url ?? "").trim();
  if (!value) return [];
  const parsed = new URL(origin(value, "CSP_LIVEKIT_URL"));
  const secure = parsed.protocol === "wss:" || parsed.protocol === "https:";
  return [`${secure ? "wss" : "ws"}://${parsed.host}`, `${secure ? "https" : "http"}://${parsed.host}`];
}

function origin(value: string, name: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} must be an absolute URL for the Content-Security-Policy; got ${JSON.stringify(value)}.`);
  }
  if (!["https:", "http:", "wss:", "ws:"].includes(parsed.protocol)) {
    throw new Error(`${name} must be an http(s) or ws(s) URL; got ${JSON.stringify(value)}.`);
  }
  return `${parsed.protocol}//${parsed.host}`;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

/** Matches a <script> element that has no src: an inline script. */
const INLINE_SCRIPT = /<script\b(?![^>]*\bsrc\s*=)[^>]*>/i;

/**
 * Writes documentPolicy() into the built index.html, right after <meta
 * charset> so it is in force before anything loads, and fails the build if
 * the page carries an inline script the policy would block. Build only: the
 * dev server's HMR client is inline and nothing deployed runs it.
 */
export function cspMetaPlugin(env: BuildEnv): Plugin {
  const content = serializePolicy(documentPolicy(env));
  return {
    name: "hangyul:csp-meta",
    apply: "build",
    enforce: "post",
    transformIndexHtml: {
      order: "post",
      handler: (html) => insertCspMeta(html, content),
    },
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type === "asset" && file.fileName.endsWith(".html") && typeof file.source === "string") {
          assertNoInlineScript(file.source, file.fileName);
        }
      }
    },
  };
}

export function insertCspMeta(html: string, content: string): string {
  const charset = /<meta\s+charset=[^>]*>/i.exec(html);
  if (!charset) throw new Error("index.html has no <meta charset> to put the Content-Security-Policy after.");
  const at = charset.index + charset[0].length;
  return `${html.slice(0, at)}\n    <meta http-equiv="Content-Security-Policy" content="${content}" />${html.slice(at)}`;
}

export function assertNoInlineScript(html: string, fileName: string): void {
  const match = INLINE_SCRIPT.exec(html);
  if (match) {
    throw new Error(
      `${fileName} has an inline script (${match[0]}), which the Content-Security-Policy blocks. ` +
        `Load it from a file instead (src/csp.ts).`,
    );
  }
}
