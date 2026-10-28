/**
 * Contact-hash provider for contact-based friend recommendations.
 *
 * The recommendation API matches SHA-256 hashes of the user's contact phone
 * numbers (POST /friends/recommendations/contacts: ≤ 1000 hashes per call,
 * each call answers ≤ 2 people, nothing is stored). Reading the address book
 * is a native capability:
 *
 * - **The Android and iOS apps** read it through the shell
 *   (native/shell.ts `readContactPhoneNumbers`), only once the member has
 *   allowed it from the Add friend sheet (`ensureNativePermission`); this
 *   never asks by itself. Each number is normalised to E.164 by the same code
 *   a phone search uses (lib/phone.ts), against the country of the member's
 *   own number — which is how numbers saved without a country code are
 *   dialled — and hashed here; only the hashes leave the device.
 * - **Another native wrapper** may expose
 *   `window.hangyulContacts.getPhoneHashes()` returning already-hashed digests.
 * - **The plain web** has no reliable Contacts API, so this returns an empty
 *   list and the sheet shows the "no recommendations" state with the
 *   invitation-link CTA. Phone search works without any contact access.
 */
import { hasNativePermission } from "../native/permissions";
import { HangyulShell, isNativeApp } from "../native/shell";
import { DEFAULT_PHONE_COUNTRY, checkPhone, hashPhone } from "./phone";

interface ContactBridge {
  getPhoneHashes?: () => Promise<string[]> | string[];
}

declare global {
  interface Window {
    hangyulContacts?: ContactBridge;
  }
}

/** The API's per-request limit on hashes. */
export const CONTACT_HASH_BATCH = 1000;

export async function getContactPhoneHashes(country: string = DEFAULT_PHONE_COUNTRY): Promise<string[]> {
  if (isNativeApp()) return nativeContactHashes(country);
  const bridge = typeof window !== "undefined" ? window.hangyulContacts : undefined;
  if (!bridge?.getPhoneHashes) return [];
  try {
    const hashes = await bridge.getPhoneHashes();
    return Array.isArray(hashes) ? hashes.filter((h) => typeof h === "string") : [];
  } catch {
    return [];
  }
}

async function nativeContactHashes(country: string): Promise<string[]> {
  if (!(await hasNativePermission("contacts"))) return [];
  let numbers: string[];
  try {
    ({ numbers } = await HangyulShell.readContactPhoneNumbers());
  } catch {
    // Revoked between the check and the read, or the address book is
    // unavailable: no suggestions, as on the web.
    return [];
  }
  const hashes = new Set<string>();
  for (const raw of numbers) {
    // Only numbers that are valid (mobile) numbers: an account's number
    // always is, so anything else could never match.
    if (!checkPhone(country, raw).ok) continue;
    hashes.add(await hashPhone(country, raw));
  }
  return [...hashes];
}

/** `items` in runs of at most `size` (the API's per-request limit). */
export function inBatches<T>(items: T[], size: number = CONTACT_HASH_BATCH): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
}
