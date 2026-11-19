/**
 * React binding for the translation layer.
 *
 * Where the active language comes from:
 *   - signed in: the account's `app_language`, always — it is what Language
 *     Settings shows as selected, so the screen and the app can never
 *     disagree (see hooks/useAccountLanguage);
 *   - signed out: the device's choice (first-run picker, or the last
 *     account's language) from localStorage, else the browser's preferred
 *     language, else `DEFAULT_LANGUAGE`.
 *
 * Every applied language is also stored on the device, so a reload or the
 * signed-out screens open in it straight away.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { detectLanguage, loadStoredLanguage, saveStoredLanguage, type AppLanguage } from "../lib/language";
import { parts, plain, translate, type TranslationKey } from "./translate";
import { hasLanguagePack, loadLanguagePack } from "./catalogs";
import { setCurrentLanguage } from "./current";
import { I18nContext, useI18n, type I18nCtx } from "./context";
import type { MessageVars } from "./types";

function initialLanguage(): AppLanguage {
  return loadStoredLanguage() ?? detectLanguage();
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<AppLanguage>(initialLanguage);

  // A language's messages are a separate file (i18n/catalogs): one already
  // loaded applies at once, another is fetched first so nothing renders in
  // it before its messages are in. A fetch that fails leaves the current
  // language; the next attempt fetches again.
  const setLanguage = useCallback((next: AppLanguage) => {
    const apply = () => {
      saveStoredLanguage(next);
      setLanguageState(next);
    };
    if (hasLanguagePack(next)) apply();
    else void loadLanguagePack(next).then(apply, () => undefined);
  }, []);

  // The module-level register serves the few callers that format messages
  // outside the tree (errorMessage, see i18n/current.ts). Set while rendering,
  // before the children render: set in an effect, it changed only after they
  // had, so a screen showing an error at the moment the account's language
  // replaced the device's kept the old language's sentence (a Korean network
  // error beside an English "Try again") until something else re-rendered it.
  setCurrentLanguage(language);

  // Keep the document in sync: `lang` drives font fallback, hyphenation and
  // screen-reader pronunciation, and the language-specific type sizes in CSS.
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const t = useCallback((key: TranslationKey, vars?: MessageVars) => plain(translate(language, key, vars)), [language]);

  const value = useMemo<I18nCtx>(() => ({ language, setLanguage, t }), [language, setLanguage, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/**
 * Render a message that carries an emphasised `<s>…</s>` segment.
 *
 * Home's greeting is "<s>{name}님,</s> 반가워요!" in Korean and
 * "Welcome, <s>{name}!</s>" in English — same component, same key, emphasis in
 * the position each design puts it.
 */
export function T({ k, vars, strongClass }: { k: TranslationKey; vars?: MessageVars; strongClass?: string }) {
  const { language } = useI18n();
  const segments = parts(translate(language, k, vars));
  return (
    <>
      {segments.map((p, i) =>
        !p.strong ? (
          <span key={i}>{p.text}</span>
        ) : strongClass ? (
          // A design-specific emphasis (a colour, not bold).
          <span className={strongClass} key={i}>
            {p.text}
          </span>
        ) : (
          <b key={i}>{p.text}</b>
        ),
      )}
    </>
  );
}
