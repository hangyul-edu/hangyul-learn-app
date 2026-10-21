import { afterEach, describe, expect, it, vi } from "vitest";
import { clearSession, loadSession, saveSession } from "./storage";

const session = { accessToken: "a", refreshToken: "r", accessExpiresAt: 1, autoLogin: true };

afterEach(() => {
  vi.restoreAllMocks();
  clearSession();
});

describe("session storage", () => {
  it("round-trips a session", () => {
    saveSession(session);
    expect(loadSession()).toEqual(session);
    clearSession();
    expect(loadSession()).toBeNull();
  });

  it("never throws when storage is unavailable — the in-memory session stays usable", () => {
    // Safari private mode / a full quota: every write throws.
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("SecurityError");
    });
    expect(() => saveSession(session)).not.toThrow();
    expect(() => clearSession()).not.toThrow();
  });

  it("treats an unreadable or incomplete entry as no session", () => {
    localStorage.setItem("hangyul.session.v1", "{not json");
    expect(loadSession()).toBeNull();
    localStorage.setItem("hangyul.session.v1", JSON.stringify({ accessToken: "a" }));
    expect(loadSession()).toBeNull();
  });
});
