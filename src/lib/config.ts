/**
 * Resolve the API base URL.
 * - Production: set VITE_API_BASE_URL to the backend origin.
 * - Development: leave it empty → "/api", which the Vite dev server proxies to
 *   the backend (vite.config.ts), so the browser never makes a cross-origin call.
 */
const raw = (import.meta.env.VITE_API_BASE_URL ?? "").trim();
export const API_BASE_URL = raw ? raw.replace(/\/+$/, "") : "/api";

/**
 * The web app's public origin — what a link meant for someone else, or a
 * payment window's return address, is built on. On the web that is the page's
 * own origin. In the native apps the page is served from the WebView's
 * private origin (capacitor://localhost, https://localhost), which means
 * nothing to anyone else, so the build supplies the website's address
 * (VITE_WEB_APP_URL; scripts/native-build.mjs requires it).
 */
export function publicWebOrigin(): string {
  const configured = (import.meta.env.VITE_WEB_APP_URL ?? "").trim().replace(/\/+$/, "");
  return configured || window.location.origin;
}

/** The native app's URL scheme, through which the system sign-in returns. Empty on the web. */
export const NATIVE_URL_SCHEME = (import.meta.env.VITE_NATIVE_URL_SCHEME ?? "").trim();
