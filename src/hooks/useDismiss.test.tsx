import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useDismiss } from "./useDismiss";

function setup(open = true) {
  const inside = document.createElement("div");
  document.body.appendChild(inside);
  const ref = { current: inside };
  const close = vi.fn();
  const hook = renderHook(({ open, close }) => useDismiss(ref, open, close), { initialProps: { open, close } });
  return { inside, ref, close, ...hook };
}

describe("useDismiss", () => {
  it("closes on a press outside and on Escape, never on a press inside", () => {
    const { inside, close } = setup();
    act(() => inside.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(close).not.toHaveBeenCalled();
    act(() => document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(close).toHaveBeenCalledTimes(1);
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(close).toHaveBeenCalledTimes(2);
  });

  it("calls the latest close handler, not the one it was opened with", () => {
    const { rerender } = setup();
    const latest = vi.fn();
    rerender({ open: true, close: latest });
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(latest).toHaveBeenCalledTimes(1);
  });

  it("stops listening once closed or unmounted", () => {
    const { close, rerender, unmount } = setup();
    rerender({ open: false, close });
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(close).not.toHaveBeenCalled();
    rerender({ open: true, close });
    unmount();
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(close).not.toHaveBeenCalled();
  });
});
