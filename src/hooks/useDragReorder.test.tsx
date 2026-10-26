import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useDragReorder } from "./useDragReorder";

/** Three 50px rows stacked from y=0, as the list would lay them out. */
function list(): HTMLElement {
  const el = document.createElement("ul");
  for (let i = 0; i < 3; i++) {
    const row = document.createElement("li");
    row.getBoundingClientRect = () =>
      ({
        top: i * 50,
        bottom: i * 50 + 50,
        height: 50,
        left: 0,
        right: 100,
        width: 100,
        x: 0,
        y: i * 50,
        toJSON() {},
      }) as DOMRect;
    el.appendChild(row);
  }
  document.body.appendChild(el);
  return el;
}

const press = (clientY: number) => ({ button: 0, clientY, preventDefault() {} }) as unknown as ReactPointerEvent;
const move = (clientY: number) => window.dispatchEvent(new MouseEvent("pointermove", { clientY }));
const fire = (type: string) => window.dispatchEvent(new Event(type));

function setup() {
  const listRef = { current: list() };
  const onDrop = vi.fn();
  const onCancel = vi.fn();
  const hook = renderHook(() => useDragReorder({ listRef, enabled: true, onDrop, onCancel }));
  return { onDrop, onCancel, ...hook };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("useDragReorder", () => {
  it("drops the held row where the pointer let go of it", () => {
    const { result, onDrop } = setup();
    act(() => result.current.beginDrag(press(25), 0));
    act(() => move(130)); // the first row's centre is now past the third's
    // The held row follows the pointer; the two it passed move up a row.
    expect([0, 1, 2].map(result.current.itemTransform)).toEqual([105, -50, -50]);
    act(() => fire("pointerup"));
    expect(onDrop).toHaveBeenCalledWith(0, 2);
    expect(result.current.dragIndex).toBeNull();
  });

  it("a cancelled pointer (scroll took over) puts the rows back without dropping", () => {
    const { result, onDrop, onCancel } = setup();
    act(() => result.current.beginDrag(press(25), 0));
    act(() => move(130));
    act(() => fire("pointercancel"));
    expect(onDrop).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(result.current.dragIndex).toBeNull();
    // The drag is over: later pointer events are not this hook's any more.
    act(() => fire("pointerup"));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("removes its window listeners when unmounted mid-drag", () => {
    const { result, unmount, onDrop, onCancel } = setup();
    const remove = vi.spyOn(window, "removeEventListener");
    act(() => result.current.beginDrag(press(25), 0));
    unmount();
    const removed = remove.mock.calls.map(([type]) => type);
    expect(removed).toEqual(expect.arrayContaining(["pointermove", "pointerup", "pointercancel"]));
    act(() => {
      move(130);
      fire("pointerup");
    });
    expect(onDrop).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });
});
