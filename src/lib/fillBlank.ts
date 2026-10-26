import type { Sentence } from "./types";

/** A conversation item is a fill-in-the-blank when it ships a `display_text`
 * with a blank and structured blank metadata. */
export function hasBlank(sentence: Sentence): boolean {
  return !!sentence.display_text && sentence.display_text.includes("___") && (sentence.blanks?.length ?? 0) > 0;
}
