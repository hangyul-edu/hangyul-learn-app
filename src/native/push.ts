/**
 * Push notifications in the native apps (`@capacitor/push-notifications`).
 *
 * Delivery addresses are the platforms' own: an FCM registration token on
 * Android, an APNs device token on iOS. The API routes each to its provider
 * and decides, per notification, whether a push goes out at all — the
 * Service alerts switch (`service_notifications`), the per-kind switches,
 * marketing consent and quiet hours all apply there, before any provider is
 * called — so this module only has to keep the address current and act on
 * what arrives:
 *
 * - **Registration.** While a member is signed in and the system permission
 *   is held, the app registers with the platform on every launch and sends
 *   the token to `POST /notifications/devices` (an upsert that also re-points
 *   a token to the member signed in now). A token the platform rotates
 *   arrives through the same `registration` event and is sent again.
 * - **Sign-out.** A sign-out the server hears about removes the address
 *   first (`DELETE /notifications/devices/{token}`); any sign-out, including
 *   an expired session, also drops the token on the device, so the provider
 *   reports it dead and the API retires it, and the member's notifications
 *   still in the tray are cleared. A signed-out phone never keeps showing the
 *   previous member's notifications.
 * - **Asking.** The permission is asked once, on Home after sign-in, with
 *   the app's own explanation first (native/permissions.ts), and again
 *   whenever a notification switch is turned on in Settings.
 * - **Arrival in the foreground** is shown as a banner by the system
 *   (capacitor.config.ts `presentationOptions`) and refreshes the bell.
 * - **A tap** opens the notification's `deep_link` — always an in-app path
 *   such as `/league` or `/social?tab=received&request=…` (NativePushBridge).
 *   A tap that started the app is kept by the plugin until the listener is
 *   attached, and here while the stored session is still being checked; once
 *   the app knows nobody is signed in it is dropped, so it can never open in
 *   the next person's account.
 * - **Android channels**, one per category (the API sends the category as
 *   the channel id), named in the app's language.
 *
 * Without Firebase configured (no google-services.json in the Android
 * project) Android cannot register at all; `getPushSupport` says so and
 * none of this runs, instead of the plugin throwing.
 */
import { App } from "@capacitor/app";
import { PushNotifications } from "@capacitor/push-notifications";
import { notifApi } from "../api/endpoints";
import { translate } from "../i18n";
import type { TranslationKey } from "../i18n";
import type { AppLanguage } from "../lib/language";
import { nativePermissionState } from "./permissions";
import { HangyulShell, isNativeApp, nativePlatform } from "./shell";
import type { NativePermissionState } from "./shell";

/** Push categories the API sends, which are also the Android channel ids. */
export const PUSH_CHANNELS = ["system", "friend", "league", "learning_reminder", "announcement", "marketing"] as const;

const TOKEN_KEY = "hangyul.push-token.v1";
const ASKED_KEY = "hangyul.push-asked.v1";

type Listener = (path: string) => void;

let started = false;
let supported: Promise<boolean> | null = null;
/** Whether a member is signed in: null while the stored session is being checked. */
let signedIn: boolean | null = null;
let language: AppLanguage = "en";
let pendingPath: string | null = null;
/** A token registration still in flight; a sign-out waits for it. */
let registering: Promise<void> | null = null;
const openers = new Set<Listener>();

/** How long a sign-out waits on the push server calls. */
const SIGN_OUT_WAIT_MS = 3000;

/** Whether this build can receive push (native, and on Android with Firebase configured). */
export function pushSupported(): Promise<boolean> {
  if (!isNativeApp()) return Promise.resolve(false);
  supported ??= HangyulShell.getPushSupport()
    .then((r) => r.available)
    .catch(() => false);
  return supported;
}

/**
 * Whether the phone lets the app notify, as the Settings screen shows it:
 * the permission, except that Android's own per-app switch (which the
 * permission does not reflect before Android 13) reads as denied when off.
 * Only a granted permission is overridden: from Android 13 the switch also
 * reads off while the permission has not been asked yet, and then the app
 * can still ask instead of sending the member to the system settings.
 * Null without push support.
 */
export async function deviceNotificationState(): Promise<NativePermissionState | null> {
  if (!(await pushSupported())) return null;
  const [state, support] = await Promise.all([
    nativePermissionState("notifications"),
    HangyulShell.getPushSupport().catch(() => null),
  ]);
  return state === "granted" && support?.enabled === false ? "denied" : state;
}

/**
 * Attach the listeners, once, at start-up (main.tsx) — before React, so a tap
 * that launched the app is not missed. Nothing happens on the web.
 */
export function startPush(onArrival: () => void): void {
  if (started || !isNativeApp()) return;
  started = true;
  void pushSupported().then((ok) => {
    if (!ok) return;
    void PushNotifications.addListener("registration", ({ value }) => void sendToken(value));
    void PushNotifications.addListener("registrationError", (error) => {
      console.warn("Push registration failed", error);
    });
    void PushNotifications.addListener("pushNotificationReceived", () => onArrival());
    void PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
      const path = inAppPath((notification.data as Record<string, unknown> | undefined)?.deep_link);
      if (path) openPath(path);
    });
  });
}

/**
 * The auth state and language changed (NativePushBridge). `signedIn` is null
 * while the stored session is being checked (or could not be).
 */
export async function syncPush(nextSignedIn: boolean | null, nextLanguage: AppLanguage): Promise<void> {
  signedIn = nextSignedIn;
  language = nextLanguage;
  // Nobody signed in: a held tap belonged to whoever was.
  if (nextSignedIn === false) pendingPath = null;
  if (!(await pushSupported())) return;
  await createChannels(nextLanguage).catch(() => undefined);
  if (!nextSignedIn) return;
  const state = (await PushNotifications.checkPermissions().catch(() => null))?.receive;
  if (state === "granted") await PushNotifications.register().catch(() => undefined);
  if (pendingPath) {
    const path = pendingPath;
    pendingPath = null;
    openPath(path);
  }
}

/** Register now that the permission was just granted (Settings, the Home ask). */
export async function registerAfterGrant(): Promise<void> {
  if (!(await pushSupported())) return;
  await PushNotifications.register().catch(() => undefined);
}

/** Whether the one Home ask may be shown: never asked, permission not yet decided. */
export async function shouldAskOnHome(): Promise<boolean> {
  if (!(await pushSupported())) return false;
  try {
    if (localStorage.getItem(ASKED_KEY)) return false;
  } catch {
    return false;
  }
  const state = (await PushNotifications.checkPermissions().catch(() => null))?.receive;
  return state === "prompt" || state === "prompt-with-rationale";
}

export function markAskedOnHome(): void {
  try {
    localStorage.setItem(ASKED_KEY, new Date().toISOString());
  } catch {
    /* storage unavailable: the ask may come again next launch */
  }
}

/**
 * Before the server forgets the session (an explicit sign-out): stop push to
 * this device for this member. Best effort and bounded — a sign-out must
 * never wait on it.
 */
export async function unregisterPushDevice(): Promise<void> {
  await withinSignOutWait(async () => {
    // A registration finishing now would otherwise leave the address behind.
    await registering;
    const token = storedToken();
    if (token) await notifApi.unregisterDevice(token).catch(() => undefined);
  });
}

/** Any sign-out: drop the token on the device too (the provider then reports it dead). */
export async function forgetPushToken(): Promise<void> {
  signedIn = false;
  pendingPath = null;
  if (!(await pushSupported())) return;
  // The member's notifications must not stay in the tray for the next person.
  await PushNotifications.removeAllDeliveredNotifications().catch(() => undefined);
  await withinSignOutWait(async () => {
    await registering;
  });
  if (!storedToken()) return;
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* nothing stored */
  }
  await PushNotifications.unregister().catch(() => undefined);
}

/** Subscribe the router to taps (NativePushBridge). */
export function onPushOpen(listener: Listener): () => void {
  openers.add(listener);
  return () => openers.delete(listener);
}

/** `deep_link` when it is an in-app path, else null (never another site).
 *  A tab or line break is refused too: the URL parser drops them, so
 *  "/\t/evil.example" reads as "//evil.example", and the router answers the
 *  cross-origin address its history refuses with a full-page load of it. */
export function inAppPath(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    // eslint-disable-next-line no-control-regex
    /[\\\u0000-\u001f\u007f]/.test(value)
  ) {
    return null;
  }
  return value;
}

function openPath(path: string): void {
  if (signedIn === false) return;
  // While the session is being checked (a cold start) the path waits; the
  // sign-in screens would otherwise swallow it.
  if (signedIn === null || openers.size === 0) {
    pendingPath = path;
    return;
  }
  openers.forEach((open) => open(path));
}

function sendToken(token: string): Promise<void> {
  if (!signedIn) return Promise.resolve();
  const sending = registerToken(token).finally(() => {
    if (registering === sending) registering = null;
  });
  registering = sending;
  return sending;
}

async function registerToken(token: string): Promise<void> {
  try {
    const info = await App.getInfo().catch(() => null);
    await notifApi.registerDevice({
      token,
      platform: nativePlatform() === "ios" ? "ios" : "android",
      app_version: info?.version,
      locale: language,
    });
    localStorage.setItem(TOKEN_KEY, token);
  } catch (error) {
    // The next launch registers again.
    console.warn("Push token could not be registered", error);
  }
}

/** Run `task`, giving up on it (not failing) after SIGN_OUT_WAIT_MS. */
async function withinSignOutWait(task: () => Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    task().catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SIGN_OUT_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
}

function storedToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

async function createChannels(lang: AppLanguage): Promise<void> {
  if (nativePlatform() !== "android") return;
  await Promise.all(
    PUSH_CHANNELS.map((id) =>
      PushNotifications.createChannel({
        id,
        name: translate(lang, `pushChannels.${id}` as TranslationKey),
        // Service alerts and friend requests can wait for nobody; promotions can.
        importance: id === "marketing" ? 3 : 4,
        visibility: 0,
      }),
    ),
  );
}
