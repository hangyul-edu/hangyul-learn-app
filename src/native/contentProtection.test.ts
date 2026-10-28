import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

const shell = vi.hoisted(() => ({
  native: true,
  setSecureContent: vi.fn(async () => undefined),
  getCaptureState: vi.fn(async () => ({ captured: false })),
  listener: null as null | ((s: { captured: boolean }) => void),
  remove: vi.fn(),
}));
vi.mock("./shell", () => ({
  isNativeApp: () => shell.native,
  HangyulShell: {
    setSecureContent: shell.setSecureContent,
    getCaptureState: shell.getCaptureState,
    addListener: vi.fn(async (_event: string, fn: (s: { captured: boolean }) => void) => {
      shell.listener = fn;
      return { remove: shell.remove };
    }),
  },
}));

let protection: typeof import("./contentProtection");
beforeEach(async () => {
  vi.resetModules();
  shell.native = true;
  protection = await import("./contentProtection");
});
afterEach(() => vi.clearAllMocks());

it("protects the window while anything holds it, and only then", () => {
  const first = protection.holdSecureContent();
  const second = protection.holdSecureContent();
  expect(shell.setSecureContent).toHaveBeenCalledTimes(1);
  expect(shell.setSecureContent).toHaveBeenLastCalledWith({ enabled: true });
  first();
  first(); // releasing twice counts once
  expect(shell.setSecureContent).toHaveBeenCalledTimes(1);
  second();
  expect(shell.setSecureContent).toHaveBeenLastCalledWith({ enabled: false });
  expect(shell.setSecureContent).toHaveBeenCalledTimes(2);
});

it("does nothing on the web", () => {
  shell.native = false;
  protection.holdSecureContent()();
  expect(shell.setSecureContent).not.toHaveBeenCalled();
});

it("reports a screen capture while the video is shown, and lets go after", async () => {
  const { result, unmount } = renderHook(() => protection.useProtectedContent(true));
  await act(async () => undefined);
  expect(result.current).toBe(false);
  expect(shell.setSecureContent).toHaveBeenLastCalledWith({ enabled: true });
  act(() => shell.listener?.({ captured: true }));
  expect(result.current).toBe(true);
  unmount();
  expect(shell.setSecureContent).toHaveBeenLastCalledWith({ enabled: false });
  expect(shell.remove).toHaveBeenCalled();
});
