import { afterEach, expect, it, vi } from "vitest";
import { learnApi } from "./endpoints";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("sends a lecture position save as keepalive, so it outlives a closing tab", async () => {
  // The player's last save goes out on pagehide; an ordinary fetch is
  // cancelled with the page, and the next open resumed up to a beat earlier.
  const fetchMock = vi.fn(async () => ({
    status: 200,
    ok: true,
    text: async () => JSON.stringify({ position_seconds: 40, max_watched_seconds: 40, completed: false }),
  }));
  vi.stubGlobal("fetch", fetchMock);

  await learnApi.progress("lec1", 40);

  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(new URL(url).pathname).toMatch(/\/lectures\/lec1\/progress$/);
  expect(init.method).toBe("POST");
  expect(init.keepalive).toBe(true);
  expect(JSON.parse(String(init.body))).toEqual({ position_seconds: 40 });
});
