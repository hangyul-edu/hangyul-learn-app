import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({
  native: true,
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  openAppSettings: vi.fn(async () => undefined),
}));
vi.mock("./shell", () => ({
  isNativeApp: () => shell.native,
  HangyulShell: {
    checkPermissions: shell.checkPermissions,
    requestPermissions: shell.requestPermissions,
    openAppSettings: shell.openAppSettings,
  },
}));

const push = vi.hoisted(() => ({ checkPermissions: vi.fn(), requestPermissions: vi.fn() }));
vi.mock("@capacitor/push-notifications", () => ({ PushNotifications: push }));

import { currentNativePrompt, ensureNativePermission, hasNativePermission, subscribeNativePrompt } from "./permissions";

const state = (microphone: string, contacts = "prompt") => ({ microphone, contacts });

/** The dialog that comes up next, once it is up. */
function nextPrompt() {
  return new Promise<NonNullable<ReturnType<typeof currentNativePrompt>>>((resolve) => {
    const now = currentNativePrompt();
    if (now) return resolve(now);
    const stop = subscribeNativePrompt(() => {
      const p = currentNativePrompt();
      if (p) {
        stop();
        resolve(p);
      }
    });
  });
}

beforeEach(() => {
  shell.native = true;
});
afterEach(() => {
  vi.clearAllMocks();
  for (let p = currentNativePrompt(); p; p = currentNativePrompt()) p.answer(false);
});

describe("ensureNativePermission", () => {
  it("does nothing on the web: the browser asks with getUserMedia", async () => {
    shell.native = false;
    await expect(ensureNativePermission("microphone")).resolves.toBe(true);
    expect(shell.checkPermissions).not.toHaveBeenCalled();
  });

  it("goes ahead at once when the permission is held", async () => {
    shell.checkPermissions.mockResolvedValue(state("granted"));
    await expect(ensureNativePermission("microphone")).resolves.toBe(true);
    expect(currentNativePrompt()).toBeNull();
    expect(shell.requestPermissions).not.toHaveBeenCalled();
  });

  it("treats iOS's limited contacts access as held", async () => {
    shell.checkPermissions.mockResolvedValue(state("granted", "limited"));
    await expect(ensureNativePermission("contacts")).resolves.toBe(true);
  });

  it("explains first, and asks the system only when the member continues", async () => {
    shell.checkPermissions.mockResolvedValue(state("prompt"));
    shell.requestPermissions.mockResolvedValue(state("granted"));
    const result = ensureNativePermission("microphone");
    const prompt = await nextPrompt();
    expect(prompt).toMatchObject({ permission: "microphone", kind: "explain" });
    expect(shell.requestPermissions).not.toHaveBeenCalled();
    prompt.answer(true);
    await expect(result).resolves.toBe(true);
    expect(shell.requestPermissions).toHaveBeenCalledWith({ permissions: ["microphone"] });
  });

  it("never spends the system prompt on 'not now'", async () => {
    shell.checkPermissions.mockResolvedValue(state("prompt"));
    const result = ensureNativePermission("microphone");
    (await nextPrompt()).answer(false);
    await expect(result).resolves.toBe(false);
    expect(shell.requestPermissions).not.toHaveBeenCalled();
  });

  it("explains again after a first refusal (Android's prompt-with-rationale)", async () => {
    shell.checkPermissions.mockResolvedValue(state("prompt-with-rationale"));
    shell.requestPermissions.mockResolvedValue(state("denied"));
    const result = ensureNativePermission("microphone");
    const prompt = await nextPrompt();
    expect(prompt.kind).toBe("explain");
    prompt.answer(true);
    await expect(result).resolves.toBe(false);
  });

  it("offers Settings, not the system prompt, once refused for good", async () => {
    shell.checkPermissions.mockResolvedValue(state("denied"));
    const result = ensureNativePermission("microphone");
    const prompt = await nextPrompt();
    expect(prompt.kind).toBe("blocked");
    prompt.answer(true);
    await expect(result).resolves.toBe(false);
    expect(shell.openAppSettings).toHaveBeenCalledTimes(1);
    expect(shell.requestPermissions).not.toHaveBeenCalled();
  });

  it("shares one dialog between concurrent asks", async () => {
    shell.checkPermissions.mockResolvedValue(state("prompt"));
    shell.requestPermissions.mockResolvedValue(state("granted"));
    const a = ensureNativePermission("microphone");
    const b = ensureNativePermission("microphone");
    (await nextPrompt()).answer(true);
    await expect(Promise.all([a, b])).resolves.toEqual([true, true]);
    expect(shell.requestPermissions).toHaveBeenCalledTimes(1);
  });

  it("lets the WebView decide for the microphone in a binary without the plugin", async () => {
    shell.checkPermissions.mockRejectedValue(new Error("not implemented"));
    await expect(ensureNativePermission("microphone")).resolves.toBe(true);
    await expect(ensureNativePermission("contacts")).resolves.toBe(false);
  });
});

describe("hasNativePermission", () => {
  it("never asks", async () => {
    shell.checkPermissions.mockResolvedValue(state("prompt"));
    await expect(hasNativePermission("microphone")).resolves.toBe(false);
    expect(currentNativePrompt()).toBeNull();
  });

  it("is false on the web", async () => {
    shell.native = false;
    await expect(hasNativePermission("contacts")).resolves.toBe(false);
  });
});

describe("the notifications permission", () => {
  it("is the push plugin's, explained first like the others", async () => {
    push.checkPermissions.mockResolvedValue({ receive: "prompt" });
    push.requestPermissions.mockResolvedValue({ receive: "granted" });
    const result = ensureNativePermission("notifications");
    const prompt = await nextPrompt();
    expect(prompt.permission).toBe("notifications");
    expect(push.requestPermissions).not.toHaveBeenCalled();
    prompt.answer(true);
    await expect(result).resolves.toBe(true);
    expect(shell.requestPermissions).not.toHaveBeenCalled();
  });
});

it("queues dialogs for different permissions, so each ask gets its answer", async () => {
  shell.checkPermissions.mockResolvedValue(state("prompt", "prompt"));
  shell.requestPermissions.mockResolvedValue(state("granted", "granted"));
  const mic = ensureNativePermission("microphone");
  const contacts = ensureNativePermission("contacts");
  const first = await nextPrompt();
  expect(first.permission).toBe("microphone");
  first.answer(false);
  await expect(mic).resolves.toBe(false);
  const second = await nextPrompt();
  expect(second.permission).toBe("contacts");
  second.answer(true);
  await expect(contacts).resolves.toBe(true);
  // And the microphone can be asked again afterwards.
  const again = ensureNativePermission("microphone");
  (await nextPrompt()).answer(false);
  await expect(again).resolves.toBe(false);
});
