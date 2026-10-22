import { beforeEach, describe, expect, it, vi } from "vitest";
import { CHUNK_RELOAD_KEY, clearChunkReloadMark, installChunkReload } from "./chunkReload";

function fakeWindow(href: string) {
  const listeners: Record<string, (() => void)[]> = {};
  const win = {
    location: { href, reload: vi.fn() },
    sessionStorage,
    addEventListener: (type: string, fn: () => void) => {
      (listeners[type] ??= []).push(fn);
    },
  } as unknown as Window;
  return { win, fire: () => listeners["vite:preloadError"]?.forEach((fn) => fn()) };
}

beforeEach(() => sessionStorage.clear());

describe("installChunkReload", () => {
  it("reloads once when a screen chunk fails to load", () => {
    const { win, fire } = fakeWindow("https://app.example/league");
    installChunkReload(win);
    fire();
    expect(win.location.reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBe("https://app.example/league");
  });

  it("does not loop: a second failure at the same address is left to the error boundary", () => {
    const { win, fire } = fakeWindow("https://app.example/league");
    installChunkReload(win);
    fire();
    fire();
    expect(win.location.reload).toHaveBeenCalledTimes(1);
  });

  it("reloads again for another address, and after a screen loaded", () => {
    const first = fakeWindow("https://app.example/league");
    installChunkReload(first.win);
    first.fire();
    const second = fakeWindow("https://app.example/social");
    installChunkReload(second.win);
    second.fire();
    expect(second.win.location.reload).toHaveBeenCalledTimes(1);
    clearChunkReloadMark();
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
  });
});
