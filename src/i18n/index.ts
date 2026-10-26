/**
 * Public surface of the i18n layer.
 *
 * Screens should import from here (`import { useTranslation } from "../i18n"`)
 * rather than reaching into the individual modules.
 */
export { I18nProvider, T } from "./I18nProvider";
export { useI18n, useTranslation } from "./context";
export { translate } from "./translate";
export { loadLanguagePack } from "./catalogs";
export type { TranslationKey, Translate } from "./translate";
