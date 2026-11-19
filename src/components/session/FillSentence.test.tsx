import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { InLanguage } from "../../test/InLanguage";
import { FillSentence } from "./FillSentence";
import type { Sentence } from "../../lib/types";

const sentence = (display_text: string, blanks = 1) =>
  ({
    sentence_id: "s1",
    korean: null,
    display_text,
    translation: "",
    blanks: Array.from({ length: blanks }, (_, index) => ({ index, display_width_em: 8 })),
  }) as unknown as Sentence;

const view = (s: Sentence, keyboard = false) =>
  render(
    <InLanguage language="ko">
      <FillSentence
        sentence={s}
        keyboard={keyboard}
        typed=""
        onTyped={() => {}}
        revealed=""
        onSubmit={() => {}}
        submitting={false}
        composingRef={{ current: false }}
      />
    </InLanguage>,
  ).container;

describe("FillSentence", () => {
  // At 320 the 8em blank took a line of its own and the "." after it wrapped
  // onto the next line alone.
  it("keeps the punctuation after a blank in one unbreakable run with it", () => {
    const root = view(sentence("늦어서 정말 ___."));
    const groups = root.querySelectorAll(".sess__blank-group");
    expect(groups).toHaveLength(1);
    expect(groups[0].querySelector(".sess__blank")).not.toBeNull();
    expect(groups[0].textContent?.endsWith(".")).toBe(true);
    // The sentence still reads the same, the "." once.
    expect(root.querySelector(".sess__sentence")?.textContent?.replace(/\s+/g, " ")).toBe("늦어서 정말 .");
  });

  it("does the same for every blank, typing mode included, and leaves words outside the run", () => {
    const root = view(sentence("주말에 ___ 만나서 영화를 ___?!", 2), true);
    const groups = [...root.querySelectorAll(".sess__blank-group")];
    expect(groups).toHaveLength(2);
    expect(groups[0].textContent).toBe("");
    expect(groups[1].textContent).toBe("?!");
    expect(groups.every((g) => g.querySelector("input.sess__blank-input"))).toBe(true);
    expect(root.querySelector(".sess__sentence")?.textContent).toBe("주말에  만나서 영화를 ?!");
  });
});
