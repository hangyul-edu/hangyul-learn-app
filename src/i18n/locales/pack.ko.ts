/** Korean: the UI catalog and the server-error wording, as one chunk (see i18n/catalogs). */
import type { LanguagePack } from "../catalogs";
import { apiErrorsKo } from "./apiErrors.ko";
import { ko } from "./ko";

export const pack: LanguagePack = { catalog: ko, apiErrors: apiErrorsKo };
