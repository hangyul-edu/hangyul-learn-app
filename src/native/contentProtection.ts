/**
 * Keeping lecture video out of screenshots, recordings and the app switcher
 * in the native apps — as far as each system allows, and no further.
 *
 * While any protected video is on screen (`useProtectedContent`, used by
 * components/StreamVideo) the shell is told to protect the window:
 *
 * - **Android** sets FLAG_SECURE. The system then refuses screenshots, shows
 *   black in screen recordings and on casts to an insecure display, and
 *   leaves the recent-apps thumbnail blank. This is enforced by the OS.
 * - **iOS** has no way for an app to refuse a screenshot or a recording. Two
 *   things are possible and both are done: the app-switcher snapshot is
 *   covered (the shell puts a cover over the window as the app resigns
 *   active), and while the screen is being recorded, mirrored or AirPlayed
 *   the video is hidden and paused here (`captured`). A screenshot of a
 *   playing video, or a recording by a second device, is not prevented; only
 *   DRM-protected (FairPlay) playback is blacked out by iOS itself, and that
 *   is a property of the video host, not of the app.
 *
 * On the web nothing happens: no browser lets a page do any of this.
 */
import { useEffect, useState } from "react";
import { HangyulShell, isNativeApp } from "./shell";

let holders = 0;

function setSecure(enabled: boolean): void {
  void HangyulShell.setSecureContent({ enabled }).catch(() => {
    /* a binary without the plugin: nothing to protect with */
  });
}

/**
 * Hold the window protected until the returned release is called. Counted, so
 * two protected videos on one screen (or a screen replacing another) never
 * drop the protection in between.
 */
export function holdSecureContent(): () => void {
  if (!isNativeApp()) return () => undefined;
  holders += 1;
  if (holders === 1) setSecure(true);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders -= 1;
    if (holders === 0) setSecure(false);
  };
}

/**
 * Protect the window while `active`, and report whether the screen is being
 * captured right now (iOS recording/mirroring), when the video must not show.
 * Always `false` on the web and on Android, where FLAG_SECURE does the hiding.
 */
export function useProtectedContent(active: boolean): boolean {
  const [captured, setCaptured] = useState(false);
  useEffect(() => {
    if (!active || !isNativeApp()) return;
    const release = holdSecureContent();
    let live = true;
    let removeListener: (() => void) | undefined;
    void HangyulShell.getCaptureState()
      .then((state) => {
        if (live) setCaptured(state.captured);
      })
      .catch(() => undefined);
    void HangyulShell.addListener("captureChange", (state) => setCaptured(state.captured))
      .then((handle) => {
        if (live) removeListener = () => void handle.remove();
        else void handle.remove();
      })
      .catch(() => undefined);
    return () => {
      live = false;
      removeListener?.();
      release();
      setCaptured(false);
    };
  }, [active]);
  return captured;
}
