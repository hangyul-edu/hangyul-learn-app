/**
 * The cascade decisions that a passing render cannot show: safe-area insets on
 * screens that draw under the status bar, the sheet below every popup, states
 * a later rule used to hide. jsdom does no layout, so these read the rules.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const CSS = readFileSync("src/styles/global.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|[}\\s,])${escaped}\\s*(?:,[^{]*)?\\{([^}]*)\\}`, "m").exec(CSS);
  if (!match) throw new Error(`no rule for ${selector}`);
  return match[1];
}

const zIndex = (selector: string) => Number(/z-index:\s*(-?\d+)/.exec(rule(selector))?.[1]);

describe("safe-area insets", () => {
  it("keeps the profile editor's back button clear of the status bar", () => {
    expect(rule(".setupp--edit .setupp__inner")).toMatch(/padding:\s*var\(--safe-top\)/);
  });

  it("moves the whole onboarding question canvas under the status bar", () => {
    expect(rule(".onbq")).toMatch(/border-top:\s*var\(--safe-top\)/);
  });

  it("keeps header controls that are absolute against the header clear of the status bar", () => {
    expect(rule(".fm__add")).toMatch(/top:\s*calc\(var\(--safe-top\)/);
    expect(rule(".rev__back")).toMatch(/top:\s*calc\(50% \+ var\(--safe-top\) \/ 2\)/);
  });

  it("counts the home indicator once in the ask-AI sheet", () => {
    expect(rule(".askai__sheet")).toMatch(/padding-bottom:\s*var\(--safe-bottom\)/);
    expect(rule(".askai__composer")).not.toMatch(/--safe-bottom/);
  });
});

describe("narrow screens and long labels", () => {
  it("keeps a long lecture title in its series row instead of running over the next row", () => {
    expect(rule(".cdet__row")).toMatch(/min-height:\s*77px/);
    expect(rule(".cdet__row")).not.toMatch(/(^|[\s;])height:\s*77px/);
    expect(rule(".cdet__title")).toMatch(/-webkit-line-clamp:\s*2/);
    expect(rule(".cdet__title")).toMatch(/overflow:\s*hidden/);
  });

  it("wraps a history row's in-progress pill under the date instead of pushing the points off a 320 screen", () => {
    expect(rule(".lh__row-when")).toMatch(/flex-wrap:\s*wrap/);
    expect(rule(".lh__row-when")).toMatch(/min-width:\s*0/);
    expect(rule(".lh__row-when")).toMatch(/margin-left:\s*22px/);
    expect(rule(".lh__row-date")).not.toMatch(/margin-left/);
    expect(rule(".lh__ongoing")).not.toMatch(/margin-left/);
  });

  it("keeps a blank and the punctuation after it on one line", () => {
    expect(rule(".sess__blank-group")).toMatch(/white-space:\s*nowrap/);
  });

  it("wraps the solved sentence at whole words, like the blank form", () => {
    expect(rule(".sess__sentence--correct")).toMatch(/word-break:\s*keep-all/);
    expect(rule(".sess__sentence--correct")).toMatch(/overflow-wrap:\s*break-word/);
  });

  it("leaves room under the session card for the answer sheet while it is up", () => {
    // 29 + 111 + 42 = 182 (.casheet), plus the home indicator.
    expect(rule(".casheet")).toMatch(/padding:\s*29px 0 calc\(42px \+ var\(--safe-bottom\)\)/);
    expect(rule(":root:has(.casheet) .sess__inner")).toMatch(
      /padding-bottom:\s*calc\(182px \+ 16px \+ var\(--safe-bottom\)\)/,
    );
    expect(rule(":root:has(.casheet) .sess__scroll")).toMatch(/scroll-padding-bottom:\s*calc\(182px/);
  });

  it("keeps a typing blank's input inside its 32px blank, so blanks on two lines do not overlap", () => {
    // The input inherited the sentence's 32.107 line-height plus 4px padding
    // (40 tall, 4px past the blank each side): with two blanks on adjacent
    // lines the upper input lay over the lower one's top 8px.
    expect(rule(".sess__sentence--fill")).toMatch(/line-height:\s*32\.107px/);
    expect(rule(".sess__blank")).toMatch(/height:\s*32\.107px/);
    expect(rule(".sess__blank-input")).toMatch(/height:\s*100%/);
    expect(rule(".sess__blank-input")).toMatch(/padding:\s*0 2px/);
    expect(rule(".sess__blank-input")).toMatch(/line-height:\s*normal/);
  });

  it("wraps the plan bands' copy beside the button instead of running under it", () => {
    expect(rule(".subm__nosub")).toMatch(/display:\s*flex/);
    expect(rule(".subm__nosub")).toMatch(/min-height:\s*60px/);
    expect(rule(".subm__nosub-1")).not.toMatch(/white-space:\s*nowrap/);
    expect(rule(".subm__cnotice")).toMatch(/padding:[^;]*135px/);
    expect(rule(".subm__cnotice-text")).not.toMatch(/white-space:\s*nowrap/);
  });

  it("lets the plan button grow past 111 for a longer label", () => {
    expect(rule(".subm__subscribe")).toMatch(/min-width:\s*111px/);
    expect(rule(".subm__subscribe")).not.toMatch(/(^|\s)width:\s*111px/);
  });

  it("keeps the pay button inside the failed-payment card", () => {
    expect(rule(".pm__pay-now")).toMatch(/max-width:\s*100%/);
  });

  it("drops a card's tag to its own line instead of squeezing the issuer", () => {
    expect(rule(".pm__row-main")).toMatch(/flex-wrap:\s*wrap/);
    expect(rule(".pm__row")).toMatch(/min-height:\s*70px/);
  });

  it("tightens the totals row, whose counts left the card under 375", () => {
    const narrow = CSS.split("@media (max-width: 374px)").slice(1).join("\n");
    expect(narrow).toMatch(/\.lmgmt__totals,\s*\.lmgmt__totals-col\s*\{\s*gap: 8px;/);
  });

  it("lets an English totals label wrap under 375, in a rule that outranks the base one", () => {
    // Measured at 320 (en): "Questions learned" started under the first count
    // and its "2" ended 13px past the card. The unscoped 13px override sat
    // above the base `.lmgmt__totals-label` rule and lost to it.
    const narrow = CSS.split("@media (max-width: 374px)").slice(1).join("\n");
    expect(narrow).toMatch(/\.lmgmt__totals \.lmgmt__totals-label\s*\{[^}]*white-space:\s*normal/);
    expect(narrow).toMatch(
      /\.lmgmt__totals \.lmgmt__totals-label,\s*\.lmgmt__totals \.lmgmt__totals-value\s*\{[^}]*font-size:\s*13px/,
    );
  });

  it("keeps each onboarding mascot below its answer rows on a short screen", () => {
    // Measured at 320x568 / 375x667: on the 660 floor the mascot covered
    // "Fluent", "40 Conqueror" and TOPIK Lv.5/Lv.6.
    expect(CSS).toMatch(
      /\.onbq:has\(\.onbq__art--wave\),\s*\.onbq:has\(\.onbq__art--steps\)\s*\{\s*min-height:\s*760px/,
    );
    expect(CSS).toMatch(
      /\.onbq:has\(\.onbq__art--wave\):has\(\.onbq__answer:nth-child\(6\)\)\s*\{\s*min-height:\s*800px/,
    );
    const narrow = CSS.split("@media (max-width: 374px)").slice(1).join("\n");
    expect(narrow).toMatch(/\.onbq:has\(\.onbq__art--steps\)\s*\{\s*min-height:\s*790px/);
  });

  it("lets the onboarding goal notice grow to a third line", () => {
    const notice = CSS.match(/\.onbg__notice\s*\{([^}]*)\}/)![1];
    expect(notice).toMatch(/min-height:\s*54px/);
    expect(notice).not.toMatch(/(^|[^-])height:\s*54px/);
  });

  it("keeps the dashboard's goal row on one line under 360", () => {
    // Measured at 320 (en, 30/30): "Daily Target" wrapped onto two lines with
    // the count beside its first.
    const narrow = CSS.split("@media (max-width: 359px)").slice(1).join("\n");
    expect(narrow).toMatch(/\.home__hero \.home__hero-goal-label\s*\{[^}]*white-space:\s*nowrap/);
    expect(narrow).toMatch(/\.home__hero \.home__hero-goal\s*\{[^}]*gap:\s*8px/);
  });

  it("wraps the saved sentences toolbar when the chips and sort do not fit", () => {
    expect(rule(".rev__row1")).toMatch(/flex-wrap:\s*wrap/);
  });
});

describe("stacking", () => {
  it("keeps the answer sheet under the session's popups", () => {
    expect(zIndex(".casheet")).toBeLessThan(zIndex(".overlay"));
    expect(zIndex(".casheet")).toBeLessThan(zIndex(".askai"));
    expect(zIndex(".casheet__scrim")).toBeLessThan(zIndex(".casheet"));
  });
});

describe("states", () => {
  it("keeps the phone field's error border while it has focus", () => {
    expect(CSS).toMatch(
      /\.pchg__phone\.is-error,\s*\.pchg__phone\.is-error:focus\s*\{\s*border-color: var\(--danger\)/,
    );
  });

  it("styles the overseas card's currency chips, selected one included", () => {
    expect(rule(".chiprow")).toMatch(/display:\s*flex/);
    expect(rule(".chip.is-active")).toMatch(/border-color:\s*var\(--brand-500\)/);
  });

  it("fades popups in place for reduced motion, and leaves spinners running", () => {
    const blocks = CSS.split("@media (prefers-reduced-motion: reduce)").slice(1).join("\n");
    expect(blocks).toMatch(/\.sheet,[\s\S]*?\.qcount\s*\{\s*animation: fade 0\.15s ease-out;/);
    expect(blocks).not.toMatch(/\.spinner/);
  });
});
