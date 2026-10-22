/**
 * Module-level view of the active language, for the few places that must format
 * a message outside the React tree — chiefly `errorMessage()`, which is called
 * from ~130 mutation handlers that have no access to a hook.
 *
 * `I18nProvider` keeps this in sync; it is never the source of truth. Anything
 * inside the tree should use `useTranslation()` instead so it re-renders when
 * the language changes.
 */
import { DEFAULT_LANGUAGE, type AppLanguage } from "../lib/language";
import { languagePack } from "./catalogs";
import { translate } from "./translate";
import type { CatalogNode, MessageVars } from "./types";

let current: AppLanguage = DEFAULT_LANGUAGE;

export function setCurrentLanguage(language: AppLanguage): void {
  current = language;
}

export function getCurrentLanguage(): AppLanguage {
  return current;
}

/**
 * Every leaf path of the catalog, for `isMessageKey` — built from whichever
 * language is loaded (the catalogs are typed against each other, so they
 * have the same keys), once one is.
 */
let keys: ReadonlySet<string> | null = null;
function messageKeys(): ReadonlySet<string> {
  if (keys) return keys;
  const catalog = languagePack("ko")?.catalog ?? languagePack("en")?.catalog;
  if (!catalog) return new Set();
  const out = new Set<string>();
  const walk = (node: CatalogNode, prefix: string) => {
    for (const [k, v] of Object.entries(node)) {
      if (typeof v === "string") out.add(prefix + k);
      else walk(v, `${prefix}${k}.`);
    }
  };
  walk(catalog as CatalogNode, "");
  keys = out;
  return out;
}

/**
 * True when a string is one of our message keys rather than display text.
 *
 * `resolveMessage()` receives a mix — the `message` of a thrown `Error`, which
 * the app's own code sets to a catalog key (`NetworkError`, the http layer's
 * status fallbacks) and third-party code to English text. This tells them
 * apart so a raw key never reaches the screen.
 */
export function isMessageKey(value: string): boolean {
  return messageKeys().has(value);
}

/** Format a message in the current language. Prefer `useTranslation()` in components. */
export function tCurrent(key: string, vars?: MessageVars): string {
  return translate(current, key, vars);
}

/** Pass display text through untouched; resolve anything that is a message key. */
export function resolveMessage(value: string): string {
  return isMessageKey(value) ? tCurrent(value) : value;
}
