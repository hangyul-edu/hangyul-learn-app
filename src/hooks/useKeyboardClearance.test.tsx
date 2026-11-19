import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { useKeyboardClearance } from "./useKeyboardClearance";

/**
 * iPhone SE in the app's WKWebView, as the simulator reports it: a 667 frame,
 * the keyboard leaving a 339 visual viewport, the document panned 328 so the
 * field shows, and WebKit's client rects already relative to that pan.
 */
class FakeViewport extends EventTarget {
  height = 667;
  pageTop = 0;
  offsetTop = 0;
}

function Screen() {
  const scroller = useRef<HTMLDivElement>(null);
  const save = useRef<HTMLButtonElement>(null);
  useKeyboardClearance(scroller, save);
  return (
    <div ref={scroller} data-testid="scroller">
      <input data-testid="field" />
      <button ref={save}>Save</button>
    </div>
  );
}

const rect = (top: number, bottom: number) =>
  ({ top, bottom, left: 0, right: 375, width: 375, height: bottom - top, x: 0, y: top, toJSON() {} }) as DOMRect;

function setup() {
  const vv = new FakeViewport();
  vi.stubGlobal("visualViewport", vv);
  vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(667);
  // Runs the frame at once (and reports no frame pending).
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => (cb(0), 0));
  const r = render(<Screen />);
  const scroller = r.getByTestId("scroller");
  const field = r.getByTestId("field");
  const save = r.getByRole("button");
  // Positions with the keyboard up, before any scrolling: frame -328..339,
  // field 189..240, Save 325..374 — its bottom 35 under the keyboard's top.
  // jsdom keeps no scroll position; this one does, unclamped.
  let top = 0;
  Object.defineProperty(scroller, "scrollTop", { get: () => top, set: (v: number) => (top = v), configurable: true });
  const offset = () => scroller.scrollTop;
  scroller.getBoundingClientRect = () => rect(-328, 339);
  field.getBoundingClientRect = () => rect(189 - offset(), 240 - offset());
  save.getBoundingClientRect = () => rect(325 - offset(), 374 - offset());
  return { vv, scroller, field, save };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useKeyboardClearance", () => {
  it("scrolls Save up over the keyboard while the nickname is typed, and lets go after", () => {
    const { vv, scroller, field, save } = setup();
    Object.defineProperty(window, "scrollY", { value: 328, configurable: true });
    act(() => field.focus());
    act(() => {
      vv.height = 339;
      vv.pageTop = 328;
      vv.offsetTop = 328;
      vv.dispatchEvent(new Event("resize"));
    });
    // Save ends 12px over the keyboard (339 - 12), the field still in view.
    expect(save.getBoundingClientRect().bottom).toBe(327);
    expect(field.getBoundingClientRect().top).toBeGreaterThanOrEqual(12);
    expect(scroller.style.getPropertyValue("--kb-overlap")).toBe("12px");

    act(() => {
      field.blur();
      vv.height = 667;
      vv.pageTop = 0;
      vv.dispatchEvent(new Event("resize"));
    });
    expect(scroller.style.getPropertyValue("--kb-overlap")).toBe("");
  });

  it("never scrolls the focused field out of the top", () => {
    const { vv, field } = setup();
    // A field already near the top: only 30px of room above it.
    const save = document.querySelector("button")!;
    const scroller = document.querySelector<HTMLElement>("[data-testid=scroller]")!;
    field.getBoundingClientRect = () => rect(42 - scroller.scrollTop, 93 - scroller.scrollTop);
    save.getBoundingClientRect = () => rect(325 - scroller.scrollTop, 374 - scroller.scrollTop);
    Object.defineProperty(window, "scrollY", { value: 328, configurable: true });
    act(() => field.focus());
    act(() => {
      vv.height = 339;
      vv.pageTop = 328;
      vv.dispatchEvent(new Event("resize"));
    });
    expect(scroller.scrollTop).toBe(30);
  });

  it("does nothing without a keyboard (Android resizes the page itself)", () => {
    const { vv, scroller, field } = setup();
    act(() => field.focus());
    act(() => vv.dispatchEvent(new Event("resize")));
    expect(scroller.scrollTop).toBe(0);
    expect(scroller.style.getPropertyValue("--kb-overlap")).toBe("");
  });
});
