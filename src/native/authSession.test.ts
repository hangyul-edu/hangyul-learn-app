import { afterEach, expect, it, vi } from "vitest";

const authenticate = vi.hoisted(() => vi.fn());
const openAppLink = vi.hoisted(() => vi.fn());
vi.mock("../lib/config", () => ({ NATIVE_URL_SCHEME: "com.talkhangyul.hangyul" }));
vi.mock("./appLinks", () => ({ openAppLink }));
vi.mock("./shell", () => ({
  HangyulShell: { authenticate },
  pluginErrorCode: (e: unknown) => (e as { code?: string }).code,
}));

import { runNativeSignIn } from "./authSession";

afterEach(() => vi.clearAllMocks());

it("opens the completion page with the session's result", async () => {
  authenticate.mockResolvedValue({ url: "com.talkhangyul.hangyul://auth/complete?login_code=c" });
  await runNativeSignIn("https://api.example.com/auth/social/google/start?client=native");
  expect(authenticate).toHaveBeenCalledWith({
    url: "https://api.example.com/auth/social/google/start?client=native",
    callbackScheme: "com.talkhangyul.hangyul",
  });
  expect(openAppLink).toHaveBeenCalledWith("com.talkhangyul.hangyul://auth/complete?login_code=c", "live");
});

it("does nothing when the member closes the sheet", async () => {
  authenticate.mockRejectedValue(Object.assign(new Error("closed"), { code: "CANCELLED" }));
  await expect(runNativeSignIn("https://api.example.com/start")).resolves.toBeUndefined();
  expect(openAppLink).not.toHaveBeenCalled();
});

it("reports any other failure", async () => {
  authenticate.mockRejectedValue(Object.assign(new Error("no browser"), { code: "UNAVAILABLE" }));
  await expect(runNativeSignIn("https://api.example.com/start")).rejects.toThrow("no browser");
});
