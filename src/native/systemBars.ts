/**
 * The status bar's glyphs in the native apps. They are dark for the app's
 * light screens (capacitor.config.ts SystemBars); a screen drawn on black —
 * the lecture player — asks for light ones while it is shown, or the clock
 * and battery would disappear into it. Nothing on the web.
 */
import { useEffect } from "react";
import { SystemBars, SystemBarsStyle } from "@capacitor/core";
import { isNativeApp } from "./shell";

export function useLightStatusBar(): void {
  useEffect(() => {
    if (!isNativeApp()) return;
    void SystemBars.setStyle({ style: SystemBarsStyle.Dark }).catch(() => undefined);
    return () => {
      void SystemBars.setStyle({ style: SystemBarsStyle.Light }).catch(() => undefined);
    };
  }, []);
}
