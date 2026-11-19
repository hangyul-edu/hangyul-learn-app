/**
 * The native apps' platform behaviour, wired once at start-up (main.tsx).
 * Does nothing on the web.
 *
 * - **Android back button**: closes the dialog or sheet on top (as Escape
 *   does, so one without a way to dismiss it right now stays), otherwise
 *   goes back a page, and at the first page puts the app in the background
 *   the way Android apps do — rather than Capacitor's default of leaving the
 *   app from under an open dialog.
 * - **Links that open the app** — sign-in returns and friend invitations
 *   shared as website links — arrive as `appUrlOpen` while it runs and as the
 *   launch URL when they started it; native/appLinks.ts decides when each opens.
 * - **A payment window left without returning** (Android back on a Toss
 *   page): the page that starts again releases the shell's hold on outside
 *   pages, so ordinary links open in the browser again.
 * - `html.native` / `html.native-<platform>` for the stylesheet.
 */
import { App } from "@capacitor/app";
import { openAppLink } from "./appLinks";
import { markSyntheticKey } from "../lib/focusModality";
import { HangyulShell, isNativeApp, nativePlatform } from "./shell";

export function startNativeShell(): void {
  if (!isNativeApp()) return;
  document.documentElement.classList.add("native", `native-${nativePlatform()}`);

  void HangyulShell.endExternalFlow().catch(() => undefined);

  void App.addListener("backButton", ({ canGoBack }) => {
    if (closeTopDialog()) return;
    if (canGoBack) window.history.back();
    else void App.minimizeApp();
  });

  void App.addListener("appUrlOpen", ({ url }) => {
    openAppLink(url, "live");
  });
  // Answered again on every page load for the life of the process; openAppLink
  // opens a launch URL only the first time.
  void App.getLaunchUrl()
    .then((launch) => {
      if (launch?.url) openAppLink(launch.url, "launch");
    })
    .catch(() => undefined);
}

/** Send Escape to the topmost open dialog; true when there was one. */
export function closeTopDialog(): boolean {
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]');
  const top = dialogs[dialogs.length - 1];
  if (!top) return false;
  top.dispatchEvent(markSyntheticKey(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  return true;
}
