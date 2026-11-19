import { afterEach, describe, expect, it } from "vitest";
import { KEYBOARD_FOCUS_ATTRIBUTE, installFocusModality } from "./focusModality";
import { closeTopDialog } from "../native/lifecycle";

const marked = () => document.documentElement.hasAttribute(KEYBOARD_FOCUS_ATTRIBUTE);
const key = (target: EventTarget, k: string, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...init }));

let uninstall: () => void = () => {};
afterEach(() => {
  uninstall();
  document.body.innerHTML = "";
});

describe("installFocusModality", () => {
  it("starts unmarked, so focus moved by a modal at launch draws no ring", () => {
    uninstall = installFocusModality();
    expect(marked()).toBe(false);
  });

  it("marks a navigation key press and clears it on the next pointer press", () => {
    uninstall = installFocusModality();
    key(document.body, "Tab");
    expect(marked()).toBe(true);
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(marked()).toBe(false);
    key(document.body, "ArrowDown");
    expect(marked()).toBe(true);
  });

  it("ignores typing in a text field (an on-screen keyboard sends keydown too), but not Tab out of it", () => {
    uninstall = installFocusModality();
    const input = document.body.appendChild(document.createElement("input"));
    key(input, "a");
    key(input, "Enter");
    expect(marked()).toBe(false);
    key(input, "Tab");
    expect(marked()).toBe(true);
  });

  it("ignores shortcuts and removes everything when uninstalled", () => {
    uninstall = installFocusModality();
    key(document.body, "c", { metaKey: true });
    expect(marked()).toBe(false);
    key(document.body, " ");
    uninstall();
    expect(marked()).toBe(false);
    key(document.body, "Tab");
    expect(marked()).toBe(false);
  });

  it("the Android back button closing a dialog (an Escape the app sends) draws no ring", () => {
    uninstall = installFocusModality();
    const dialog = document.body.appendChild(document.createElement("div"));
    dialog.setAttribute("role", "dialog");
    expect(closeTopDialog()).toBe(true);
    expect(marked()).toBe(false);
  });
});
