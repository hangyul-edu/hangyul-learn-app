import { afterEach, expect, it, vi } from "vitest";
import { closeTopDialog } from "./lifecycle";

afterEach(() => {
  document.body.innerHTML = "";
});

it("sends Escape to the topmost dialog only", () => {
  document.body.innerHTML = '<div role="dialog" id="under"></div><div role="alertdialog" id="top"></div>';
  const under = vi.fn();
  const top = vi.fn();
  document.getElementById("under")!.addEventListener("keydown", (e) => under((e as KeyboardEvent).key));
  document.getElementById("top")!.addEventListener("keydown", (e) => top((e as KeyboardEvent).key));
  expect(closeTopDialog()).toBe(true);
  expect(top).toHaveBeenCalledWith("Escape");
  expect(under).not.toHaveBeenCalled();
});

it("reports that there was nothing to close", () => {
  expect(closeTopDialog()).toBe(false);
});
