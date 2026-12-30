import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, NetworkError, REFRESH_LOCK, apiFetch, http, setAuthHandlers } from "./http";
import { resetInstallIdForTests } from "./installId";

/** Minimal Response-shaped stub (the request layer only reads these fields). */
function res(status: number, body?: unknown) {
  const r = {
    status,
    ok: status >= 200 && status < 300,
    text: async () => (body === undefined ? "" : JSON.stringify(body)),
    json: async () => body,
    clone: () => r,
  };
  return r;
}

const unauthorized = () => res(401, { code: "invalid_token", detail: "Token expired." });

/** A session held the way the providers hold it: a mutable pair plus callbacks. */
function session(access: string, refresh: string) {
  const s = {
    access,
    refresh,
    onExpired: vi.fn(),
    onRefreshed: vi.fn((_sent: string, a: string, r: string) => {
      s.access = a;
      s.refresh = r;
    }),
  };
  setAuthHandlers({
    getAccessToken: () => s.access,
    getRefreshToken: () => s.refresh,
    onRefreshed: s.onRefreshed,
    onExpired: s.onExpired,
  });
  return s;
}

function isRefresh(url: unknown) {
  return String(url).includes("/auth/token/refresh");
}

function bearer(init: unknown) {
  return (init as { headers: Record<string, string> }).headers.authorization;
}

describe("apiFetch token refresh", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("refreshes once on 401 and retries with the new access token", async () => {
    const s = session("a1", "r1");
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (isRefresh(url)) return res(200, { access_token: "a2", refresh_token: "r2", expires_in: 1800 });
      return bearer(init) === "Bearer a2" ? res(200, { ok: true }) : unauthorized();
    });

    await expect(http.get("/users/me")).resolves.toEqual({ ok: true });
    expect(s.onRefreshed).toHaveBeenCalledWith("r1", "a2", "r2", 1800);
    expect(s.onExpired).not.toHaveBeenCalled();
  });

  it.each(["invalid_credentials", "account_inactive", "auth.social_token_invalid"])(
    "a 401 %s refuses what the request carried: no refresh, no second request, no sign-out",
    async (code) => {
      // A wrong current password on /auth/password/change: refreshing spent a
      // rotation and resent the password, counting twice against its limit.
      const s = session("a1", "r1");
      fetchMock.mockResolvedValue(res(401, { code, detail: "Wrong password." }));
      await expect(http.post("/auth/password/change", { current_password: "x" })).rejects.toMatchObject({
        status: 401,
        code,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(s.onRefreshed).not.toHaveBeenCalled();
      expect(s.onExpired).not.toHaveBeenCalled();
    },
  );

  it("still refreshes for the API's own token refusal (`unauthorized`)", async () => {
    const s = session("a1", "r1");
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (isRefresh(url)) return res(200, { access_token: "a2", refresh_token: "r2", expires_in: 1800 });
      return bearer(init) === "Bearer a2" ? res(200, { ok: true }) : res(401, { code: "unauthorized" });
    });
    await expect(http.get("/users/me")).resolves.toEqual({ ok: true });
    expect(s.onRefreshed).toHaveBeenCalled();
  });

  it("signs out when the server rejects the refresh token", async () => {
    const s = session("a1", "r1");
    fetchMock.mockImplementation(async (url: string) =>
      isRefresh(url) ? res(401, { code: "invalid_refresh_token" }) : unauthorized(),
    );

    await expect(http.get("/users/me")).rejects.toBeInstanceOf(ApiError);
    expect(s.onExpired).toHaveBeenCalledTimes(1);
  });

  it("keeps the session when the refresh call cannot reach the server", async () => {
    // A dropped connection says nothing about the refresh token. Signing out
    // here would throw away a valid 30-day session over a network blip.
    const s = session("a1", "r1");
    fetchMock.mockImplementation(async (url: string) => {
      if (isRefresh(url)) throw new TypeError("Failed to fetch");
      return unauthorized();
    });

    await expect(http.get("/users/me")).rejects.toBeInstanceOf(NetworkError);
    expect(s.onExpired).not.toHaveBeenCalled();
  });

  it("keeps the session when the refresh endpoint fails with a server error", async () => {
    const s = session("a1", "r1");
    fetchMock.mockImplementation(async (url: string) =>
      isRefresh(url) ? res(503, { code: "http_503", detail: "down" }) : unauthorized(),
    );

    const err = await http.get("/users/me").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(503);
    expect(s.onExpired).not.toHaveBeenCalled();
  });

  it("does not spend the refresh token when the 401 came from an already-replaced access token", async () => {
    // Refresh tokens are single-use. A request that left with the old access
    // token and came back 401 after another call already refreshed only needs
    // a retry with the current token.
    const s = session("a1", "r1");
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (isRefresh(url)) return res(401, { code: "invalid_refresh_token" });
      if (bearer(init) === "Bearer a1") {
        // Another request refreshed while this one was in flight.
        s.access = "a2";
        s.refresh = "r2";
        return unauthorized();
      }
      return res(200, { ok: true });
    });

    await expect(http.get("/users/me")).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls.some(([url]) => isRefresh(url))).toBe(false);
    expect(s.onExpired).not.toHaveBeenCalled();
  });

  it("retries instead of signing out when the refresh token was rotated elsewhere meanwhile", async () => {
    // Two tabs share one stored session. When both refresh with the same
    // token, the loser's token is already rotated — but the winner's new pair
    // is now the current session, so the request can simply be retried.
    const s = session("a1", "r1");
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (isRefresh(url)) {
        s.access = "a2";
        s.refresh = "r2";
        return res(401, { code: "invalid_refresh_token" });
      }
      return bearer(init) === "Bearer a2" ? res(200, { ok: true }) : unauthorized();
    });

    await expect(http.get("/users/me")).resolves.toEqual({ ok: true });
    expect(s.onExpired).not.toHaveBeenCalled();
  });

  describe("across tabs", () => {
    /** The Web Locks API as one browser runs it for every tab: one holder at a time, in order. */
    function installLocks() {
      let tail: Promise<unknown> = Promise.resolve();
      const names: string[] = [];
      const locks = {
        request: (name: string, cb: () => Promise<unknown>) => {
          names.push(name);
          const run = tail.then(cb);
          tail = run.catch(() => undefined);
          return run;
        },
      };
      Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
      return { locks, names };
    }
    afterEach(() => {
      Reflect.deleteProperty(navigator, "locks");
    });

    it("waits for another tab's refresh and uses its pair instead of spending the same token", async () => {
      // Both tabs hold a1/r1 and their access tokens expired together. The
      // other tab is refreshing: the server has already rotated r1, but its
      // new pair is not stored yet. Sending r1 now is refused, and nothing
      // stored says why — the member was signed out.
      const s = session("a1", "r1");
      const { locks, names } = installLocks();
      let finishOtherTab!: () => void;
      void locks.request(REFRESH_LOCK, async () => {
        await new Promise<void>((resolve) => (finishOtherTab = resolve));
        s.access = "a2";
        s.refresh = "r2";
      });
      fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
        if (isRefresh(url)) {
          // The other tab's answer arrives (and is stored) only after this refusal.
          setTimeout(() => finishOtherTab(), 0);
          return res(401, { code: "invalid_refresh_token" });
        }
        if (bearer(init) === "Bearer a1") {
          setTimeout(() => finishOtherTab(), 0);
          return unauthorized();
        }
        return res(200, { ok: true });
      });

      await expect(http.get("/users/me")).resolves.toEqual({ ok: true });
      expect(fetchMock.mock.calls.some(([url]) => isRefresh(url))).toBe(false);
      expect(s.onExpired).not.toHaveBeenCalled();
      expect(names).toEqual([REFRESH_LOCK, REFRESH_LOCK]);
    });

    it("refreshes under the lock when no other tab has", async () => {
      const s = session("a1", "r1");
      installLocks();
      fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
        if (isRefresh(url)) return res(200, { access_token: "a2", refresh_token: "r2", expires_in: 1800 });
        return bearer(init) === "Bearer a2" ? res(200, { ok: true }) : unauthorized();
      });

      await expect(http.get("/users/me")).resolves.toEqual({ ok: true });
      expect(s.onRefreshed).toHaveBeenCalledWith("r1", "a2", "r2", 1800);
    });

    it("refreshes without the lock when the browser refuses it", async () => {
      const s = session("a1", "r1");
      Object.defineProperty(navigator, "locks", {
        value: { request: () => Promise.reject(new DOMException("denied", "SecurityError")) },
        configurable: true,
      });
      fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
        if (isRefresh(url)) return res(200, { access_token: "a2", refresh_token: "r2", expires_in: 1800 });
        return bearer(init) === "Bearer a2" ? res(200, { ok: true }) : unauthorized();
      });

      await expect(http.get("/users/me")).resolves.toEqual({ ok: true });
      expect(s.onRefreshed).toHaveBeenCalledTimes(1);
    });
  });
});

describe("apiFetch path ids from the address bar", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn(async () => res(200, {}));
    vi.stubGlobal("fetch", fetchMock);
    session("a1", "r1");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The router decodes route params, so /lectures/..%5C..%5Csubscriptions%5Ccancel%3F/practice
  // hands the screen this id; the URL parser reads it as POST /subscriptions/cancel.
  it.each(["..\\..\\subscriptions\\cancel?", "..", "%2e%2E", ".%2e", "x#", "x?y=1"])(
    "never sends a request whose id %s leaves the endpoint",
    async (id) => {
      const err = await http.post(`/lectures/${id}/practice`, { count: 5 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(404);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("sends ordinary ids, dots inside them included", async () => {
    await http.get("/lectures/lec_1.v2/play", { lang: "ko" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/lectures/lec_1.v2/play?lang=ko");
  });
});

describe("apiFetch install id", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn(async () => res(200, {}));
    vi.stubGlobal("fetch", fetchMock);
    localStorage.removeItem("hangyul.install-id.v1");
    resetInstallIdForTests();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const sentId = (call: number) =>
    (fetchMock.mock.calls[call][1] as { headers: Record<string, string> }).headers["x-install-id"];

  it("sends one stable per-install id to the API, kept across launches", async () => {
    await http.post("/friends/search/phone", { phone_hash: "x" });
    await http.get("/friends");
    const id = sentId(0);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(sentId(1)).toBe(id);
    expect(localStorage.getItem("hangyul.install-id.v1")).toBe(id);
    // A new launch (nothing in memory) reads the same id back.
    resetInstallIdForTests();
    await http.get("/friends");
    expect(sentId(2)).toBe(id);
  });

  it("never sends it to another host", async () => {
    await http.get("https://cdn.example.com/file.json");
    expect(sentId(0)).toBeUndefined();
  });
});

describe("apiFetch answers and errors", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const answer = (body: string | null, init: ResponseInit) => fetchMock.mockResolvedValue(new Response(body, init));
  const failure = () => apiFetch("/x", { auth: false }).catch((e: unknown) => e);

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("carries the problem's code, details and fields, and never a submitted value", async () => {
    answer(
      JSON.stringify({
        code: "validation_error",
        detail: "Invalid",
        details: { reason: "too_long" },
        errors: [{ loc: ["body", "name"], type: "string_too_long", msg: "Too long", input: "4111111111111111" }],
      }),
      { status: 422 },
    );
    const error = await failure();
    expect(error).toMatchObject({
      status: 422,
      code: "validation_error",
      details: { reason: "too_long" },
      fieldErrors: [{ loc: ["body", "name"], type: "string_too_long", msg: "Too long" }],
    });
    expect(JSON.stringify(error)).not.toContain("4111");
  });

  it("survives a proxy's HTML error page and an empty one", async () => {
    answer("<html>Bad gateway</html>", { status: 502 });
    expect(await failure()).toMatchObject({ status: 502, code: "error" });
    answer(null, { status: 503 });
    expect(await failure()).toMatchObject({ status: 503, code: "error", detail: "httpError.server" });
  });

  it("tells an unreachable server from a cancelled request", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await failure()).toMatchObject({ name: "NetworkError" });
    fetchMock.mockRejectedValue(new DOMException("Aborted", "AbortError"));
    expect(await failure()).toMatchObject({ name: "AbortError" });
  });

  it("answers undefined for 204", async () => {
    answer(null, { status: 204 });
    expect(await apiFetch("/x", { auth: false })).toBeUndefined();
  });
});
