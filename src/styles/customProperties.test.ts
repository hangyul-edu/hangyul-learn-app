/**
 * Every `var(--x)` the stylesheets read is declared somewhere in them. A
 * `var()` with a fallback hides a typo or a missing declaration — the FAB's
 * `var(--safe-right, 0px)` silently ignored the right safe-area inset because
 * theme.css only defined --safe-top / --safe-bottom.
 *
 * And every token theme.css declares is read somewhere — by the stylesheets
 * or by a component's inline style — so the token file says what the app
 * actually draws with.
 */
// @ts-expect-error - @types/node is not a dependency; the runner is Node.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const CSS: string = ["src/styles/theme.css", "src/styles/global.css"]
  .map((f) => readFileSync(f, "utf8"))
  .join("\n")
  .replace(/\/\*[\s\S]*?\*\//g, "");

describe("CSS custom properties", () => {
  it("declares every custom property the stylesheets read", () => {
    const declared = new Set([...CSS.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    const read = new Set([...CSS.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]));
    expect([...read].filter((name) => !declared.has(name))).toEqual([]);
  });

  it("declares no theme token that nothing reads", () => {
    const theme = readFileSync("src/styles/theme.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const tokens = [...new Set([...theme.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]))];
    // What reads a token: any `var()` in the stylesheets (a token's own value
    // included), and the components' sources (inline styles name tokens).
    const code = (readdirSync("src", { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .map((f) => readFileSync(`src/${f}`, "utf8"))
      .join("\n");
    const reads = (name: string) =>
      new RegExp(`var\\(\\s*${name}(?![\\w-])`).test(CSS) ||
      new RegExp(`(var\\(\\s*|["'\`])${name}(?![\\w-])`).test(code);
    expect(tokens.filter((name) => !reads(name))).toEqual([]);
  });

  it("tracks the right safe-area inset like the top and bottom ones", () => {
    expect(CSS).toMatch(/--safe-right:\s*env\(safe-area-inset-right, 0px\);/);
  });
});
