/**
 * The message catalogs, one file per language, loaded on demand.
 *
 * Each language's messages (the UI catalog and the server-error wording)
 * are a separate chunk, so the app ships only the language it shows:
 * main.tsx loads the launch language before the first render, and a switch
 * loads the new language before applying it (I18nProvider.setLanguage).
 * The Korean reference catalog is the fallback for a key another catalog
 * lacks — it is consulted only when it has been loaded.
 *
 * Tests register both packs up front (src/test/setup.ts), so a provider
 * renders synchronously in either language there.
 */
import type { AppLanguage } from "../lib/language";
import type { ApiErrorCatalog } from "./locales/apiErrors.ko";
import type { Catalog } from "./locales/ko";

export interface LanguagePack {
  catalog: Catalog;
  apiErrors: ApiErrorCatalog;
}

const LOADERS: Record<AppLanguage, () => Promise<{ pack: LanguagePack }>> = {
  ko: () => import("./locales/pack.ko"),
  en: () => import("./locales/pack.en"),
};

const packs: Partial<Record<AppLanguage, LanguagePack>> = {};
const loading: Partial<Record<AppLanguage, Promise<LanguagePack>>> = {};

export function registerLanguagePack(language: AppLanguage, pack: LanguagePack): void {
  packs[language] = pack;
}

/** The loaded pack, or undefined until `loadLanguagePack` has resolved. */
export function languagePack(language: AppLanguage): LanguagePack | undefined {
  return packs[language];
}

export function hasLanguagePack(language: AppLanguage): boolean {
  return packs[language] !== undefined;
}

/** Load (once) and register a language's messages. Concurrent calls share the fetch. */
export function loadLanguagePack(language: AppLanguage): Promise<LanguagePack> {
  const have = packs[language];
  if (have) return Promise.resolve(have);
  const pending = loading[language];
  if (pending) return pending;
  const request = LOADERS[language]()
    .then((m) => {
      registerLanguagePack(language, m.pack);
      return m.pack;
    })
    .finally(() => {
      if (loading[language] === request) delete loading[language];
    });
  loading[language] = request;
  return request;
}
