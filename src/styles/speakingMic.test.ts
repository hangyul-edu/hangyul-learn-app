/**
 * The speaking mic's states as global.css draws them (jsdom computes no
 * layout, so the rules themselves are the contract):
 *
 * - the loading ring is a sized box wherever it is put — it used to be left
 *   inline, and inside the session's block-level mic disc its width and height
 *   did not apply: the ring collapsed into a thin vertical sliver;
 * - the session mic keeps one 79px disc through recording and checking — its
 *   contents are stacked and cross-fade, and the status line under it is laid
 *   over the space below, so nothing moves when the state changes.
 */
// @ts-expect-error - @types/node is not a dependency; the runner is Node.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const CSS: string = readFileSync("src/styles/global.css", "utf8");

/** Declarations of the first rule whose whole selector list is exactly `selector`. */
function rule(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Anchored after a rule or a comment, so a list's tail is not taken for it.
  const match = new RegExp(`(?:\\}|\\*/)\\s*\\n${escaped}\\s*\\{([^}]*)\\}`).exec(CSS);
  if (!match) throw new Error(`no rule for ${selector}`);
  const body = match[1].replace(/\/\*[\s\S]*?\*\//g, "");
  return Object.fromEntries(
    body
      .split(";")
      .map((d: string) => d.trim())
      .filter(Boolean)
      .map((d: string) => {
        const i = d.indexOf(":");
        return [d.slice(0, i).trim(), d.slice(i + 1).trim()];
      }),
  );
}

describe("the loading ring", () => {
  it("is a box of its own size in any parent, not an inline span", () => {
    const spinner = rule(".spinner");
    expect(spinner.display).toBe("inline-block");
    expect(spinner.width).toBe(spinner.height);
    expect(spinner.flex).toBe("none");
  });
});

describe("the session mic (Group 33277)", () => {
  it("keeps its 79px disc in every state", () => {
    const mic = rule(".sess__mic");
    expect([mic.width, mic.height]).toEqual(["79px", "79px"]);
    // No state rule resizes or re-pads the disc.
    for (const state of [".sess__mic.is-rec", ".sess__mic:disabled"]) {
      const r = rule(state);
      expect(Object.keys(r).filter((k) => /^(width|height|padding|font-size)$/.test(k))).toEqual([]);
    }
  });

  it("stacks the stop square and the dots in the disc's centre", () => {
    const stacked = rule(".sess__mic-stop,\n.sess__mic-dots");
    expect(stacked.position).toBe("absolute");
    expect([stacked.left, stacked.top]).toEqual(["50%", "50%"]);
    expect(rule(".sess__mic.is-busy .sess__mic-dots").opacity).toBe("1");
    expect(rule(".sess__mic.is-rec .sess__mic-stop").opacity).toBe("1");
  });

  it("lays the status line over the space below, so it never moves the mic", () => {
    expect(rule(".sess__mic-wrap").position).toBe("relative");
    const status = rule(".sess__mic-status");
    expect(status.position).toBe("absolute");
    expect(status.top).toMatch(/^calc\(100% \+ \d+px\)$/);
  });
});
