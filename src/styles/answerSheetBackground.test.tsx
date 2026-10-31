/**
 * The bottom sheets a learning screen raises over its question once it is
 * answered — the correct-answer sheet (personalized conversation), the
 * completion sheet (TOPIK study and review) and the practice end bar (quiz and
 * speaking practice) — fill opaque white. They used to fill at white@80%, so
 * the question card and its text read through them, tangled with the tiles.
 *
 * jsdom parses a <style> sheet but does not resolve `var()`, so the cascade
 * check is done here: every global.css rule that matches the rendered sheet and
 * sets a background must resolve, through theme.css's :root tokens, to an
 * opaque white. Checking every matching rule (not only the winning one) also
 * catches a screen-scoped override that makes one screen translucent again.
 */
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const { start, lecture, attempt, recordActivity } = vi.hoisted(() => ({
  start: vi.fn(),
  lecture: vi.fn(),
  attempt: vi.fn(),
  recordActivity: vi.fn(),
}));
// Signed in, the profile not loaded yet: access is left to the server.
vi.mock("../hooks/auth", () => ({ useAuth: () => ({ me: null }) }));
vi.mock("../api/endpoints", () => ({
  practiceApi: { start },
  learnApi: { lecture, recordActivity },
  quizApi: { attempt, audio: vi.fn(), bookmark: vi.fn(), unbookmark: vi.fn() },
}));
vi.mock("../hooks/toast", () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn(), show: vi.fn() }) }));

import { CorrectAnswerSheet } from "../components/CorrectAnswerSheet";
import { ReviewCompleteSheet } from "../components/ReviewCompleteSheet";
import { Practice } from "../screens/Practice";
import { InLanguage } from "../test/InLanguage";
import type { ReviewSessionCopy } from "../lib/reviewSessionCopy";

const THEME: string = readFileSync("src/styles/theme.css", "utf8");
const GLOBAL: string = readFileSync("src/styles/global.css", "utf8");
let sheet: CSSStyleSheet;

beforeAll(() => {
  const style = document.createElement("style");
  style.textContent = GLOBAL;
  document.head.appendChild(style);
  sheet = style.sheet as CSSStyleSheet;
  // Parsed is all the check needs. Left in the document, jsdom re-runs all of
  // global.css for each getComputedStyle, which userEvent and role queries call
  // per element: the practice test then took over 5s on a busy machine.
  style.remove();
});

/** theme.css's :root custom properties (jsdom's computed style drops them). */
const TOKENS: Record<string, string> = Object.fromEntries(
  [...THEME.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]),
);

function resolve(value: string): string {
  return value.replace(/var\(\s*(--[\w-]+)\s*\)/g, (_, name: string) => {
    if (!(name in TOKENS)) throw new Error(`undeclared ${name}`);
    return resolve(TOKENS[name]);
  });
}

/** A CSS colour normalised by jsdom's parser: "#ffffff" → "rgb(255, 255, 255)". */
function normalise(color: string): string {
  const probe = document.createElement("i");
  probe.style.backgroundColor = color;
  return probe.style.backgroundColor;
}

/** The resolved background of every top-level rule that matches `el`. */
function backgrounds(el: Element): string[] {
  const out: string[] = [];
  for (const rule of Array.from(sheet.cssRules)) {
    if (!(rule instanceof CSSStyleRule)) continue;
    let matches = false;
    try {
      matches = el.matches(rule.selectorText);
    } catch {
      continue; // a selector jsdom cannot evaluate (e.g. :has) — not ours
    }
    if (!matches) continue;
    const bg = rule.style.getPropertyValue("background-color") || rule.style.getPropertyValue("background");
    if (bg) out.push(normalise(resolve(bg)));
  }
  return out;
}

function expectOpaqueWhite(el: Element) {
  const found = backgrounds(el);
  expect(found.length).toBeGreaterThan(0);
  for (const bg of found) expect(bg).toBe("rgb(255, 255, 255)");
}

const COPY = { rewardTitle: "학습 완료", complete: "완료" } as unknown as ReviewSessionCopy;

describe("answer sheets over a question are opaque white", () => {
  it.each(["next", "complete"] as const)("the correct-answer sheet (%s)", (mode) => {
    const { container } = render(
      <InLanguage language="ko">
        <CorrectAnswerSheet mode={mode} onRetry={vi.fn()} onNext={vi.fn()} onComplete={vi.fn()} />
      </InLanguage>,
    );
    expectOpaqueWhite(container.querySelector(".casheet")!);
  });

  it("the TOPIK study / review completion sheet", () => {
    const { container } = render(
      <ReviewCompleteSheet leftLabel="다시 풀기" onLeft={vi.fn()} onComplete={vi.fn()} copy={COPY} />,
    );
    expectOpaqueWhite(container.querySelector(".casheet")!);
  });

  it("the practice end bar after the last question is answered", async () => {
    lecture.mockResolvedValue({ lecture_id: "L1", title: "강의" });
    recordActivity.mockResolvedValue({});
    attempt.mockResolvedValue({ attempt_id: "a1", correct: true });
    start.mockResolvedValue({
      practice_set_id: "ps1",
      count: 1,
      items: [
        {
          quiz_id: "q1",
          prompt: "알맞은 것을 고르십시오.",
          level: 3,
          topik_section: "reading",
          material: null,
          answer: { format: "single_choice", choices: [{ key: "1", text: "하나" }], blanks: [] },
        },
      ],
    });
    render(
      <InLanguage language="ko">
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MemoryRouter initialEntries={["/lectures/L1/practice"]}>
            <Routes>
              <Route path="/lectures/:lectureId/practice" element={<Practice />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </InLanguage>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "시작할게요!" }));
    await userEvent.click(await screen.findByRole("radio", { name: /하나/ }));
    await userEvent.click(screen.getByRole("button", { name: "제출" }));
    await screen.findByRole("button", { name: "완료" });
    expectOpaqueWhite(document.querySelector(".spk-page__bar")!);
  });
});
