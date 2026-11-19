import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (event: unknown) => void;
const plugin = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  receive: "granted",
  register: vi.fn(async () => undefined),
  unregister: vi.fn(async () => undefined),
  createChannel: vi.fn(async () => undefined),
  removeAllDeliveredNotifications: vi.fn(async () => undefined),
}));
vi.mock("@capacitor/push-notifications", () => ({
  PushNotifications: {
    addListener: vi.fn(async (event: string, handler: Handler) => {
      plugin.handlers.set(event, handler);
      return { remove: vi.fn() };
    }),
    checkPermissions: vi.fn(async () => ({ receive: plugin.receive })),
    register: plugin.register,
    unregister: plugin.unregister,
    createChannel: plugin.createChannel,
    removeAllDeliveredNotifications: plugin.removeAllDeliveredNotifications,
  },
}));
vi.mock("@capacitor/app", () => ({ App: { getInfo: vi.fn(async () => ({ version: "1.0.0" })) } }));
const shell = vi.hoisted(() => ({ native: true, platform: "android", available: true, enabled: true }));
vi.mock("./shell", () => ({
  isNativeApp: () => shell.native,
  nativePlatform: () => shell.platform,
  HangyulShell: { getPushSupport: vi.fn(async () => ({ available: shell.available, enabled: shell.enabled })) },
}));
const api = vi.hoisted(() => ({
  registerDevice: vi.fn(async () => ({})),
  unregisterDevice: vi.fn(async () => undefined),
}));
vi.mock("../api/endpoints", () => ({ notifApi: api }));
vi.mock("../i18n", () => ({ translate: (lang: string, key: string) => `${lang}:${key}` }));

let push: typeof import("./push");
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  vi.resetModules();
  plugin.handlers.clear();
  plugin.receive = "granted";
  Object.assign(shell, { native: true, platform: "android", available: true, enabled: true });
  localStorage.clear();
  push = await import("./push");
});
afterEach(() => vi.clearAllMocks());

async function started(onArrival = vi.fn()) {
  push.startPush(onArrival);
  await flush();
  return onArrival;
}

describe("registration", () => {
  it("registers with the platform only while a member is signed in and the permission is held", async () => {
    await started();
    await push.syncPush(false, "en");
    expect(plugin.register).not.toHaveBeenCalled();
    await push.syncPush(true, "en");
    expect(plugin.register).toHaveBeenCalledTimes(1);
    plugin.receive = "prompt";
    await push.syncPush(true, "en");
    expect(plugin.register).toHaveBeenCalledTimes(1);
  });

  it("sends each token the platform hands over, re-pointing it to the member", async () => {
    await started();
    await push.syncPush(true, "ko");
    plugin.handlers.get("registration")!({ value: "fcm:token-1" });
    await flush();
    expect(api.registerDevice).toHaveBeenCalledWith({
      token: "fcm:token-1",
      platform: "android",
      app_version: "1.0.0",
      locale: "ko",
    });
    // A rotated token goes the same way.
    plugin.handlers.get("registration")!({ value: "fcm:token-2" });
    await flush();
    expect(api.registerDevice).toHaveBeenLastCalledWith(expect.objectContaining({ token: "fcm:token-2" }));
  });

  it("does nothing without push support (Android without Firebase)", async () => {
    shell.available = false;
    await started();
    await push.syncPush(true, "en");
    expect(plugin.handlers.size).toBe(0);
    expect(plugin.register).not.toHaveBeenCalled();
    expect(plugin.createChannel).not.toHaveBeenCalled();
  });

  it("does nothing on the web", async () => {
    shell.native = false;
    await started();
    await push.syncPush(true, "en");
    await expect(push.pushSupported()).resolves.toBe(false);
    expect(plugin.register).not.toHaveBeenCalled();
  });
});

describe("taps", () => {
  it("opens the notification's page, holding a cold-start tap until the member is signed in", async () => {
    await started();
    const open = vi.fn();
    push.onPushOpen(open);
    plugin.handlers.get("pushNotificationActionPerformed")!({
      notification: { data: { deep_link: "/social?tab=received&request=freq_1" } },
    });
    expect(open).not.toHaveBeenCalled();
    await push.syncPush(true, "en");
    expect(open).toHaveBeenCalledWith("/social?tab=received&request=freq_1");
  });

  it("drops a held tap once the app knows nobody is signed in", async () => {
    await started();
    const open = vi.fn();
    push.onPushOpen(open);
    plugin.handlers.get("pushNotificationActionPerformed")!({ notification: { data: { deep_link: "/league" } } });
    await push.syncPush(false, "en");
    // Whoever signs in next does not land on the previous member's page.
    await push.syncPush(true, "en");
    expect(open).not.toHaveBeenCalled();
  });

  it("never opens anything but an in-app path", () => {
    expect(push.inAppPath("/league")).toBe("/league");
    expect(push.inAppPath("https://evil.example")).toBeNull();
    expect(push.inAppPath("//evil.example")).toBeNull();
    expect(push.inAppPath("/\\evil")).toBeNull();
    // The URL parser drops tabs and line breaks: these are "//evil.example".
    expect(push.inAppPath("/\t/evil.example")).toBeNull();
    expect(push.inAppPath("/\n/evil.example")).toBeNull();
    expect(push.inAppPath("/\r\n/evil.example")).toBeNull();
    expect(push.inAppPath("/social?tab=received&request=fr_1")).toBe("/social?tab=received&request=fr_1");
    expect(push.inAppPath(undefined)).toBeNull();
  });

  it("refreshes the bell when a push arrives in the foreground", async () => {
    const onArrival = await started();
    plugin.handlers.get("pushNotificationReceived")!({ title: "t" });
    expect(onArrival).toHaveBeenCalled();
  });
});

describe("sign-out", () => {
  it("takes the device off the member's addresses, then drops the token on the device", async () => {
    await started();
    await push.syncPush(true, "en");
    plugin.handlers.get("registration")!({ value: "fcm:token-1" });
    await flush();
    await push.unregisterPushDevice();
    expect(api.unregisterDevice).toHaveBeenCalledWith("fcm:token-1");
    await push.forgetPushToken();
    expect(plugin.unregister).toHaveBeenCalled();
    // The member's notifications leave the tray with them.
    expect(plugin.removeAllDeliveredNotifications).toHaveBeenCalled();
    // Nothing left to unregister a second time.
    api.unregisterDevice.mockClear();
    await push.unregisterPushDevice();
    expect(api.unregisterDevice).not.toHaveBeenCalled();
  });

  it("waits for a registration still in flight, so its address is removed too", async () => {
    await started();
    await push.syncPush(true, "en");
    let finish!: () => void;
    api.registerDevice.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve({}))));
    plugin.handlers.get("registration")!({ value: "fcm:token-1" });
    await flush();
    const signingOut = push.unregisterPushDevice();
    await flush();
    expect(api.unregisterDevice).not.toHaveBeenCalled();
    finish();
    await signingOut;
    expect(api.unregisterDevice).toHaveBeenCalledWith("fcm:token-1");
    await push.forgetPushToken();
    expect(plugin.unregister).toHaveBeenCalled();
  });
});

describe("the Home ask", () => {
  it("is offered once, only while the permission is undecided", async () => {
    plugin.receive = "prompt";
    await expect(push.shouldAskOnHome()).resolves.toBe(true);
    push.markAskedOnHome();
    await expect(push.shouldAskOnHome()).resolves.toBe(false);
  });

  it("is not offered once the system has an answer", async () => {
    plugin.receive = "denied";
    await expect(push.shouldAskOnHome()).resolves.toBe(false);
  });
});

it("creates an Android channel per push category, named in the app's language", async () => {
  await started();
  await push.syncPush(false, "ko");
  expect(plugin.createChannel).toHaveBeenCalledTimes(push.PUSH_CHANNELS.length);
  expect(plugin.createChannel).toHaveBeenCalledWith(
    expect.objectContaining({ id: "system", name: "ko:pushChannels.system", importance: 4 }),
  );
  shell.platform = "ios";
  plugin.createChannel.mockClear();
  await push.syncPush(false, "ko");
  expect(plugin.createChannel).not.toHaveBeenCalled();
});

describe("deviceNotificationState", () => {
  it("reads Android's per-app switch, which the permission misses before Android 13", async () => {
    plugin.receive = "granted";
    shell.enabled = false;
    await expect(push.deviceNotificationState()).resolves.toBe("denied");
    shell.enabled = true;
    await expect(push.deviceNotificationState()).resolves.toBe("granted");
  });

  it("leaves a not-yet-asked permission askable (Android 13+ reads the switch off until then)", async () => {
    plugin.receive = "prompt";
    shell.enabled = false;
    await expect(push.deviceNotificationState()).resolves.toBe("prompt");
  });

  it("is null without push support", async () => {
    shell.available = false;
    await expect(push.deviceNotificationState()).resolves.toBeNull();
  });
});
