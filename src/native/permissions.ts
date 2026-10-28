/**
 * Asking for a permission in the native apps — at the moment a feature needs
 * it, after saying why, and with a way back once it has been refused.
 *
 * `ensureNativePermission("microphone")` runs before speaking practice opens
 * the microphone (hooks/useSpeechInput, hooks/useVoiceRecorder),
 * `ensureNativePermission("contacts")` when the member taps "Find friends
 * from contacts" (components/social/AddFriendSheet), and
 * `ensureNativePermission("notifications")` once on Home after sign-in and
 * whenever a notification switch is turned on (native/push.ts,
 * screens/Settings). Each resolves true when the feature may go ahead:
 *
 * - **granted** (or iOS's partial "limited" contacts access): at once.
 * - **never asked / refused once**: the app's own dialog first says what the
 *   permission is for (NativePromptHost); only when the member continues is
 *   the system asked. Saying "not now" asks nothing and leaves the system
 *   prompt for a later try, so the one system prompt iOS allows is never
 *   spent on a member who did not mean to start.
 * - **refused for good** (Android after a second refusal, iOS after one):
 *   the system will not ask again, so the dialog offers the app's page in
 *   Settings instead. A permission revoked there while the app is in the
 *   background is seen here on the next use (both systems restart the app
 *   when a permission is revoked, and nothing is cached across calls).
 *
 * On the web this is always true and does nothing: the browser's own prompt
 * comes with getUserMedia, exactly as before.
 */
import { PushNotifications } from "@capacitor/push-notifications";
import { HangyulShell, isNativeApp } from "./shell";
import type { NativePermission, NativePermissionState } from "./shell";

/** Where each permission's state lives: the push plugin's `receive` for
 *  notifications (granted outright before Android 13), the shell otherwise. */
async function checkState(permission: NativePermission): Promise<NativePermissionState | undefined> {
  if (permission === "notifications") return (await PushNotifications.checkPermissions()).receive;
  return (await HangyulShell.checkPermissions())[permission];
}

async function requestState(permission: NativePermission): Promise<NativePermissionState | undefined> {
  if (permission === "notifications") return (await PushNotifications.requestPermissions()).receive;
  return (await HangyulShell.requestPermissions({ permissions: [permission] }))[permission];
}

/** What the dialog shows: why it is needed (`explain`), or how to turn it back on (`blocked`). */
export type NativePromptKind = "explain" | "blocked";

export interface NativePrompt {
  permission: NativePermission;
  kind: NativePromptKind;
  /** The member's answer: continue (or open Settings) → true; not now → false. */
  answer: (accepted: boolean) => void;
}

type Listener = () => void;

// One dialog at a time, in the order they were asked for: two features can
// ask at once (the Home notification ask while speaking practice wants the
// microphone), and each must get its own answer.
const queue: NativePrompt[] = [];
const listeners = new Set<Listener>();
const inFlight = new Map<NativePermission, Promise<boolean>>();

/** The dialog to show now, for NativePromptHost (useSyncExternalStore). */
export function currentNativePrompt(): NativePrompt | null {
  return queue[0] ?? null;
}

export function subscribeNativePrompt(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function ask(permission: NativePermission, kind: NativePromptKind): Promise<boolean> {
  return new Promise((resolve) => {
    const prompt: NativePrompt = {
      permission,
      kind,
      answer: (accepted) => {
        const at = queue.indexOf(prompt);
        if (at < 0) return; // answered already
        queue.splice(at, 1);
        listeners.forEach((l) => l());
        resolve(accepted);
      },
    };
    queue.push(prompt);
    listeners.forEach((l) => l());
  });
}

const usable = (state: NativePermissionState | undefined) => state === "granted" || state === "limited";

/** The permission's state now, or null on the web (or a binary without the plugin). */
export async function nativePermissionState(permission: NativePermission): Promise<NativePermissionState | null> {
  if (!isNativeApp()) return null;
  try {
    return (await checkState(permission)) ?? null;
  } catch {
    return null;
  }
}

/** Whether the permission is held now, without asking anything. */
export async function hasNativePermission(permission: NativePermission): Promise<boolean> {
  return usable((await nativePermissionState(permission)) ?? undefined);
}

/**
 * Resolve true when the feature needing `permission` may go ahead, asking
 * the member (and then the system) if needed. Concurrent calls for the same
 * permission share one dialog.
 */
export function ensureNativePermission(permission: NativePermission): Promise<boolean> {
  if (!isNativeApp()) return Promise.resolve(true);
  const pending = inFlight.get(permission);
  if (pending) return pending;
  const run = ensure(permission).finally(() => inFlight.delete(permission));
  inFlight.set(permission, run);
  return run;
}

async function ensure(permission: NativePermission): Promise<boolean> {
  let state: NativePermissionState | undefined;
  try {
    state = await checkState(permission);
  } catch {
    // A binary without the plugin: let the WebView's own request decide, as
    // on the web, rather than block the feature.
    return permission === "microphone";
  }
  if (usable(state)) return true;

  if (state === "denied") {
    if (await ask(permission, "blocked")) {
      try {
        await HangyulShell.openAppSettings();
      } catch {
        /* no Settings app to open: the dialog has said where to look */
      }
    }
    return false;
  }

  // "prompt" or "prompt-with-rationale": explain, then let the system ask.
  if (!(await ask(permission, "explain"))) return false;
  try {
    return usable(await requestState(permission));
  } catch {
    return false;
  }
}
