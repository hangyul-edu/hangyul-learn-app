import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../hooks/auth";
import { useI18n } from "../i18n";
import { ensureNativePermission } from "./permissions";
import { markAskedOnHome, onPushOpen, registerAfterGrant, shouldAskOnHome, syncPush } from "./push";
import { isNativeApp } from "./shell";

/** How long Home must be free of other dialogs before the notification ask,
 *  so it never lands on top of one. Long enough for the attendance check-in
 *  and the friend-request prompts, which arrive over the realtime stream a few
 *  seconds after Home opens (seen on the emulator at ~2–3 s). */
const QUIET_MS = 4000;

/**
 * The router's side of push (native apps only; see push.ts): keeps the push
 * module told who is signed in and in which language, opens a tapped
 * notification's page, and asks for the notification permission once, on
 * Home, when nothing else is showing.
 */
export function NativePushBridge() {
  const { status, me } = useAuth();
  const { language } = useI18n();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const signedIn = status === "signed-in";
  const onboarded = !!me?.onboarding_completed;

  // "booting" / "unreachable": the stored session is not settled yet.
  const known = status === "signed-in" ? true : status === "signed-out" ? false : null;
  useEffect(() => {
    if (!isNativeApp()) return;
    void syncPush(known, language);
  }, [known, language]);

  useEffect(() => (isNativeApp() ? onPushOpen((path) => navigate(path)) : undefined), [navigate]);

  useEffect(() => {
    if (!isNativeApp() || !signedIn || !onboarded || pathname !== "/home") return;
    let cancelled = false;
    let checking = false;
    let quietSince = Date.now();
    const busy = () => document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
    const timer = window.setInterval(async () => {
      if (busy()) quietSince = Date.now();
      if (checking || Date.now() - quietSince < QUIET_MS) return;
      checking = true;
      const due = await shouldAskOnHome();
      checking = false;
      if (cancelled) return;
      if (!due) {
        window.clearInterval(timer);
        return;
      }
      // Something opened while the permission was being read (the friend
      // requests arrive over the network): wait for quiet again.
      if (busy()) {
        quietSince = Date.now();
        return;
      }
      window.clearInterval(timer);
      markAskedOnHome();
      if (await ensureNativePermission("notifications")) await registerAfterGrant();
    }, 500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [signedIn, onboarded, pathname]);

  return null;
}
