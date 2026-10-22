/** English: the UI catalog and the server-error wording, as one chunk (see i18n/catalogs). */
import type { LanguagePack } from "../catalogs";
import { apiErrorsEn } from "./apiErrors.en";
import { en } from "./en";

export const pack: LanguagePack = { catalog: en, apiErrors: apiErrorsEn };
