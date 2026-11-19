/**
 * Small-screen, touch-target and focus decisions that a jsdom render cannot
 * show (no layout): these read the rules. Each was measured in a real browser
 * at 320x568 / 375x812 / 414 before it was written down here.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const CSS = strip(readFileSync("src/styles/global.css", "utf8"));
const THEME = strip(readFileSync("src/styles/theme.css", "utf8"));

/** Every declaration block whose selector list contains `selector` (inside media blocks too). */
function rules(selector: string, css = CSS): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|[}{;\\s,])${escaped}\\s*(?:,[^{}]*)?\\{([^{}]*)\\}`, "gm");
  return [...css.matchAll(re)].map((m) => m[1]);
}
const rule = (selector: string, css = CSS) => rules(selector, css).join("\n");
/** The body of the first `@media (<query>)` block that holds `containing`. */
function media(query: string, containing: string): string {
  for (const at of CSS.split(`@media (${query})`).slice(1)) {
    let depth = 0;
    for (let i = 0; i < at.length; i++) {
      if (at[i] === "{") depth++;
      else if (at[i] === "}" && --depth === 0) {
        if (at.slice(0, i).includes(containing)) return at.slice(0, i);
        break;
      }
    }
  }
  throw new Error(`no @media (${query}) holding ${containing}`);
}

describe("Practice: the chatbot button never sits on the review buttons", () => {
  it("rides a rail that starts under the review card, sticking to TAL-001's spot only below it", () => {
    expect(rule(".plearn__fab-rail")).toMatch(/position:\s*absolute/);
    expect(rule(".plearn__fab-rail")).toMatch(/top:\s*16px/);
    expect(rule(".plearn__fab-rail .plearn__fab")).toMatch(/position:\s*sticky/);
    expect(rule(".plearn__fab-rail .plearn__fab")).toMatch(/bottom:\s*12px/);
  });

  it("keeps the band's old tucks on the wrapper that holds band and rail", () => {
    expect(rule(".plearn__tail")).toMatch(/margin:\s*-4px -20px -7px/);
    expect(rule(".plearn__scene")).not.toMatch(/margin:/);
  });
});

describe("series rows under 360", () => {
  it("moves the status chip under the duration so the title gets the row", () => {
    const narrow = media("max-width: 359px", ".cdet__row");
    expect(narrow).toMatch(/grid-template-areas:\s*"thumb main act"\s*"thumb status act"/);
    expect(narrow).toMatch(/\.cdet__status\s*\{[^}]*grid-area:\s*status/);
  });
});

describe("answer sheet on a short screen", () => {
  it("is compact (116, not 182) and the scroller reserves only that", () => {
    const short = media("max-height: 640px", ".casheet");
    expect(short).toMatch(/\.casheet\s*\{[^}]*padding:\s*16px 0 calc\(16px \+ var\(--safe-bottom\)\)/);
    expect(short).toMatch(/\.casheet__btn\s*\{[^}]*height:\s*84px/);
    expect(short).toMatch(/padding-bottom:\s*calc\(116px \+ 16px \+ var\(--safe-bottom\)\)/);
    expect(short).toMatch(/scroll-padding-bottom:\s*calc\(116px/);
  });
});

describe("notices", () => {
  it("never swallow a tap meant for what they cover", () => {
    expect(rule(".hg-toast")).toMatch(/pointer-events:\s*none/);
    expect(rule(".hg-toast")).not.toMatch(/pointer-events:\s*auto/);
  });

  it("drop in under the session's top bar, off the card's mode chip", () => {
    expect(rule(":root:has(.sess) .hg-toast-wrap")).toMatch(/top:\s*calc\(var\(--safe-top\) \+ 58px\)/);
    expect(rule(":root:has(.sess) .hg-toast-wrap")).toMatch(/bottom:\s*auto/);
  });
});

describe("touch targets (WCAG 2.5.8)", () => {
  it("does not lay 탈퇴하기 over the last menu row any more", () => {
    expect(rule(".more__account-actions")).toMatch(/margin-top:\s*0/);
    expect(rule(".more__account-actions")).not.toMatch(/margin-top:\s*-/);
    // …and keeps both labels on their lines by lifting them inside their own boxes.
    expect(rule(".more__account-actions .more__muted-action")).toMatch(/padding-bottom:\s*9\.56px/);
  });

  it("grows the small glyph buttons to at least 24 without moving them", () => {
    expect(rule(".rev__speaker::after")).toMatch(/inset:\s*-10px -1px -10px -10px/);
    expect(rule(".rev__row .rev__play::after")).toMatch(/inset:\s*-8px -6px -8px 0/);
    expect(rule(".rev__row .rev__action::after")).toMatch(/inset:\s*-8px 0 -8px -6px/);
    expect(rule(".cdet__mic::after")).toMatch(/inset:\s*-8px/);
    expect(rule(".subp__refund::after")).toMatch(/inset:\s*-12px 0/);
    for (const s of [".rev__speaker", ".cdet__mic", ".subp__refund", ".lechome__filter", ".ntf__chip"])
      expect(rule(s)).toMatch(/position:\s*relative/);
  });

  it("lets Manage Friends' last row scroll clear of the tab bar", () => {
    expect(rule(":root:has(.bottomnav) .fm__body")).toMatch(/padding-bottom:\s*calc\(var\(--nav-total\) \+ 24px\)/);
  });

  it("lets the whole FAQ search box take the tap", () => {
    expect(rule(".faq__search-input")).toMatch(/align-self:\s*stretch/);
    expect(rule(".faq__search-input")).toMatch(/padding:\s*12px 0/);
    expect(rule(".faq__search-input")).toMatch(/margin:\s*-12px 0/);
  });
});

describe("paywall", () => {
  it("keeps the close button out of the status bar and a landscape notch", () => {
    expect(rule(".subp__close")).toMatch(/top:\s*var\(--safe-top\);/);
    expect(rule(".subp__close")).toMatch(/right:\s*calc\(15px \+ var\(--safe-right/);
  });

  it("balances each headline line on its own and breaks Korean between words", () => {
    expect(rule(".subp__headline-line")).toMatch(/display:\s*block/);
    expect(rule(".subp__headline-line")).toMatch(/text-wrap:\s*balance/);
    expect(rule(".subp__body")).toMatch(/word-break:\s*keep-all/);
  });
});

describe("profile edit with the iOS keyboard up", () => {
  it("lets the content grow by the covered height so Save can scroll above it", () => {
    expect(rule(".setupp--edit .setupp__scroll")).toMatch(/--kb-overlap:\s*0px/);
    expect(rule(".setupp--edit .setupp__inner")).toMatch(
      /padding-bottom:\s*calc\(max\(39px, calc\(5px \+ var\(--safe-bottom\)\)\) \+ var\(--kb-overlap\)\)/,
    );
  });
});

describe("profile setup with the iOS keyboard up", () => {
  it("lets the content grow by the covered height so 시작하기 can scroll above it", () => {
    expect(rule(".setupp:not(.setupp--edit) .setupp__scroll")).toMatch(/--kb-overlap:\s*0px/);
    expect(rule(".setupp:not(.setupp--edit) .setupp__inner")).toMatch(
      /padding-bottom:\s*calc\(20px \+ var\(--safe-bottom\) \+ var\(--kb-overlap\)\)/,
    );
  });
});

describe("unpaid renewal band", () => {
  it("sizes its button to the label and wraps the copy beside it", () => {
    expect(rule(".subm__cnotice--due")).toMatch(/display:\s*flex/);
    expect(rule(".subm__cnotice--due .subm__cnotice-btn")).toMatch(/position:\s*static/);
    expect(rule(".subm__cnotice--due .subm__cnotice-btn")).toMatch(/white-space:\s*nowrap/);
  });
});

describe("Figma: More tab subscribe button (Comp_subs_box Variant2, 187:6822)", () => {
  it("is cp_C_01_primaryBtn: Brand color 1, 45 tall, r12, Body 4, dy4 shadow", () => {
    const cta = rule(".more__sub-cta");
    expect(cta).toMatch(/background:\s*var\(--brand-500\)/);
    expect(cta).toMatch(/height:\s*45px/);
    expect(cta).toMatch(/border-radius:\s*12px/);
    expect(cta).toMatch(/font:\s*var\(--t-body-4\)/);
    expect(cta).toMatch(/box-shadow:\s*0 4px 4px rgba\(0, 0, 0, 0\.1\)/);
  });

  it("brand tokens are Figma's own values (style guide_color 40:8110)", () => {
    expect(THEME).toMatch(/--brand-500:\s*#ff6700/);
    expect(THEME).toMatch(/--brand-50:\s*#fff7e0/);
    expect(THEME).toMatch(/--brand-100:\s*#ffeab1/);
    expect(THEME).toMatch(/--brand-300:\s*#ffd04a/);
    expect(THEME).toMatch(/--brand-400:\s*#ffba00/);
  });
});

describe("keyboard focus", () => {
  it("draws a ring only for :focus-visible, so taps and clicks show none", () => {
    expect(rule("button:focus-visible", THEME)).toMatch(/outline:\s*2px solid var\(--brand-600\)/);
    expect(rule("button:focus-visible", THEME)).toMatch(/outline-offset:\s*2px/);
    expect(rule("button:focus", THEME)).toMatch(/outline:\s*none/);
  });

  it("does not ring text fields, which have their own focus borders", () => {
    const sel = THEME.slice(0, THEME.indexOf("outline: 2px solid var(--brand-600)"));
    const list = sel.slice(sel.lastIndexOf("}") + 1);
    expect(list).not.toMatch(/(^|,)\s*input\s*:focus-visible|textarea:focus-visible|input\[type="text"\]/);
    expect(list).toMatch(/\[tabindex\]:not\(\[tabindex="-1"\]\):not\(input\):not\(textarea\):focus-visible/);
  });

  it("rings only after a key press, and never a tabindex=-1 box, so a modal opening at launch shows none", () => {
    // Before any interaction both engines count script focus as visible: the
    // friend request sheet opening at launch drew the ring round the sheet.
    const sel = THEME.slice(0, THEME.indexOf("outline: 2px solid var(--brand-600)"));
    const list = sel.slice(sel.lastIndexOf("}") + 1).replace(/\{\s*$/, "");
    const selectors = list.split(",").map((s) => s.replace(/\/\*[\s\S]*?\*\//g, "").trim());
    expect(selectors.length).toBeGreaterThan(10);
    for (const s of selectors) expect(s).toMatch(/^:root\[data-keyboard-focus\] /);
    expect(selectors.filter((s) => s.includes("[tabindex]"))).toEqual([
      ':root[data-keyboard-focus] [tabindex]:not([tabindex="-1"]):not(input):not(textarea):focus-visible',
    ]);
  });
});

describe("offline screen (SYS-001) under 375", () => {
  it("wraps the title between words, in balanced lines, never leaving 요 alone", () => {
    // "인터넷 연결을 확인해주세요" is one line in the 375 frame; at 360 it broke
    // inside the last word.
    const title = rule(".sysoff__title");
    expect(title).toMatch(/word-break:\s*keep-all/);
    expect(title).toMatch(/text-wrap:\s*balance/);
  });
});
