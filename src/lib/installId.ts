/**
 * This install's id, sent to the API as `X-Install-Id` (lib/http).
 *
 * A random UUID made on first use and kept in local storage — in the native
 * apps that is the WebView's storage, so it lasts as long as the app is
 * installed. It is not a device fingerprint: nothing about the device goes
 * into it, and clearing the app's data starts a new one. The API uses it
 * only to give the phone-number friend lookups a per-install budget on top
 * of the account and network ones (enumeration protection).
 *
 * With storage unavailable it lives in memory for this page load.
 */
import { randomUuid } from "./uuid";

const KEY = "hangyul.install-id.v1";
const WELL_FORMED = /^[A-Za-z0-9-]{8,64}$/;

let cached: string | null = null;

export function installId(): string {
  if (cached) return cached;
  try {
    const stored = localStorage.getItem(KEY);
    if (stored && WELL_FORMED.test(stored)) {
      cached = stored;
      return stored;
    }
  } catch {
    /* storage unavailable */
  }
  cached = randomUuid();
  try {
    localStorage.setItem(KEY, cached);
  } catch {
    /* storage unavailable: this page load keeps it in memory */
  }
  return cached;
}

/** Test helper: forget the in-memory copy. */
export function resetInstallIdForTests(): void {
  cached = null;
}
