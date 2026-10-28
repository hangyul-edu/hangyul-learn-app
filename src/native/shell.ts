/**
 * The native apps' own plugin, HangyulShell, and whether this page is running
 * inside one of them.
 *
 * The same bundle runs on the web and in the Android and iOS apps
 * (capacitor.config.ts). Everything native goes through this module, and
 * every caller checks `isNativeApp()` first, so on the web none of it runs
 * and the app behaves exactly as it did before the apps existed.
 *
 * The implementations are native/android/app/src/main/java/com/talkhangyul/
 * hangyul/HangyulShellPlugin.java and native/ios/App/App/
 * HangyulShellPlugin.swift; each method below says what both do.
 */
import { Capacitor, registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";

/** The permissions the app asks for, by the aliases both platforms use.
 *  `notifications` is the push plugin's (`@capacitor/push-notifications`);
 *  the other two are this shell's. */
export type NativePermission = "microphone" | "contacts" | "notifications";

/** The permissions HangyulShell itself answers for. */
export type ShellPermission = Exclude<NativePermission, "notifications">;

/**
 * Capacitor's permission states. `prompt-with-rationale` is Android's
 * "refused once, may be asked again"; `limited` is iOS 18's partial contacts
 * access (the member chose which contacts to share), which the app treats as
 * granted.
 */
export type NativePermissionState = "granted" | "denied" | "prompt" | "prompt-with-rationale" | "limited";

export type NativePermissionStatus = Record<ShellPermission, NativePermissionState>;

export interface HangyulShellPlugin {
  /**
   * Protect the screen while lecture video is on it. Android: FLAG_SECURE
   * (screenshots refused, recordings and casts black, blank recents
   * thumbnail). iOS: cover the window before the app-switcher snapshot is
   * taken; iOS cannot block screenshots or recordings.
   */
  setSecureContent(options: { enabled: boolean }): Promise<void>;
  /**
   * Whether the screen is being recorded, mirrored or AirPlayed now (iOS;
   * always false on Android, where FLAG_SECURE already blacks the video out).
   */
  getCaptureState(): Promise<{ captured: boolean }>;
  addListener(event: "captureChange", listener: (state: { captured: boolean }) => void): Promise<PluginListenerHandle>;

  checkPermissions(): Promise<NativePermissionStatus>;
  requestPermissions(options: { permissions: ShellPermission[] }): Promise<NativePermissionStatus>;
  /** The app's page in the system Settings, where a refused permission is turned back on. */
  openAppSettings(): Promise<void>;

  /**
   * Whether this build can receive push at all. Android: only with Firebase
   * configured (google-services.json in native/android/app, which generates
   * the `google_app_id` resource) — without it the push plugin's register()
   * would throw. iOS: always (APNs needs no file; a missing entitlement is
   * reported through the plugin's registrationError).
   * `enabled` (Android only): whether the system lets the app post
   * notifications at all — before Android 13 the permission always reads
   * granted, though the member can switch notifications off in Settings.
   */
  getPushSupport(): Promise<{ available: boolean; enabled?: boolean }>;

  /** The address book's phone numbers as written there; needs `contacts`. Never leaves the device as is. */
  readContactPhoneNumbers(): Promise<{ numbers: string[] }>;

  /**
   * Run a sign-in in the system's browser session (ASWebAuthenticationSession,
   * a Custom Tab) and resolve with the URL it returned to through
   * `callbackScheme`. Rejects with code `CANCELLED` when the member closes it.
   */
  authenticate(options: { url: string; callbackScheme: string }): Promise<{ url: string }>;

  /**
   * A payment window is about to replace the page. Until it reaches one of
   * `returnUrls` its pages stay in the app (not the system browser), and that
   * return is loaded from the bundled app at the same path and query.
   */
  beginExternalFlow(options: { returnUrls: string[] }): Promise<void>;
  endExternalFlow(): Promise<void>;
}

export const HangyulShell = registerPlugin<HangyulShellPlugin>("HangyulShell");

/** True inside the Android or iOS app; false in any browser. */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

/** "android", "ios" or "web". */
export function nativePlatform(): string {
  return Capacitor.getPlatform();
}

/** The code a rejected plugin call carries (`CANCELLED`, `PERMISSION_DENIED`, …). */
export function pluginErrorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}
