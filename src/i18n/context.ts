import { createContext, useContext } from "react";
import type { AppLanguage } from "../lib/language";
import type { TranslationKey } from "./translate";
import type { MessageVars } from "./types";

export interface I18nCtx {
  language: AppLanguage;
  /** Apply a language and store it on the device. */
  setLanguage: (language: AppLanguage) => void;
  /** Translate a key, substituting `{placeholder}` vars. Emphasis markers are stripped. */
  t: (key: TranslationKey, vars?: MessageVars) => string;
}

export const I18nContext = createContext<I18nCtx | null>(null);

export function useI18n(): I18nCtx {
  const c = useContext(I18nContext);
  if (!c) throw new Error("useI18n must be used within I18nProvider");
  return c;
}

/** The common case: `const { t } = useTranslation()`. */
export function useTranslation(): I18nCtx {
  return useI18n();
}
