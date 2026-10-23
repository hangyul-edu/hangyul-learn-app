/**
 * Every `var(--x)` the stylesheets read is declared somewhere in them. A
 * `var()` with a fallback hides a typo or a missing declaration — the FAB's
 * `var(--safe-right, 0px)` silently ignored the right safe-area inset because
 * theme.css only defined --safe-top / --safe-bottom.
 */
// @ts-expect-error - @types/node is not a dependency; the runner is Node.
import { readFileSync } from "node:fs";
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

  it("tracks the right safe-area inset like the top and bottom ones", () => {
    expect(CSS).toMatch(/--safe-right:\s*env\(safe-area-inset-right, 0px\);/);
  });
});
