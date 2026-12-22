import type { TranslationKey } from "../i18n";
/**
 * Shared client-side validation that mirrors the backend contracts, so screens
 * don't each reimplement (and drift from) the rules.
 */

/**
 * Password policy — 8–64 characters plus a letter, a digit and at least one
 * special character (`src/modules/auth/application/password_policy.py`).
 * Returns the catalog key of the problem, or `null` when it is acceptable.
 *
 * Like the server, length counts code points (Python `len`), and "special"
 * means neither a letter nor a number in ANY script (`not str.isalnum()`), so
 * Hangul never stands in for the symbol. The letter/digit checks stay ASCII,
 * matching the copy ("영문·숫자"); that is stricter than the server, never looser.
 */
export function passwordProblem(p: string): TranslationKey | null {
  const length = [...p].length;
  if (length < 8 || length > 64) return "validation.passwordLength";
  if (!/[a-zA-Z]/.test(p) || !/[0-9]/.test(p) || !/[^\p{L}\p{N}]/u.test(p)) return "validation.passwordComposition";
  return null;
}

/** A plausible email address: something@domain.tld, no spaces. The server
 * decides deliverability; this only catches typos before a request. */
export function isEmailLike(email: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
}

/** An address to look an existing account up by (password reset), as the
 * server takes it: an older account may hold an address the stricter
 * {@link isEmailLike} rejects (`user@localhost`), and refusing it would lock
 * that member out of resetting their password. One token with an `@`, no
 * whitespace or control characters, at most 254 characters. New and changed
 * addresses still go through {@link isEmailLike}. */
export function isRegisteredEmailLike(email: string): boolean {
  // eslint-disable-next-line no-control-regex
  return email.length <= 254 && email.includes("@") && !/[\s\u0000-\u001f\u007f]/.test(email);
}
