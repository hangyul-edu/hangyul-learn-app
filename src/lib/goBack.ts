import { useCallback } from "react";
import { useLocation, useNavigate, type NavigateOptions, type To } from "react-router-dom";

/**
 * Whether there is an in-app history entry behind the current one.
 *
 * A screen opened straight from its URL (typed, bookmarked, a push or a
 * shared link) is the first entry of the app's history. `navigate(-1)` there
 * either does nothing — a fresh tab has nothing behind it, so the back button
 * looks dead — or leaves the app for whatever page came before it.
 *
 * The browser router numbers its entries in `history.state.idx`, starting at
 * 0 for the entry the app was opened on and keeping that number across a
 * `replace` (a redirect such as `/` → `/home` replaces entry 0, it does not
 * add one), so `idx > 0` means an app entry is behind this one. The memory
 * router used in tests keeps no `idx`; there the first entry's key is
 * "default".
 */
export function canGoBack(locationKey: string): boolean {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx;
  if (typeof idx === "number") return idx > 0;
  return locationKey !== "default";
}

/**
 * Back to the previous in-app screen, or — when there is none — to
 * `fallback` (home unless the caller names the screen's natural parent).
 * The fallback replaces the current entry, so the screen left behind is not a
 * back destination of the one it opens.
 */
export function useBack(): (fallback?: To, options?: NavigateOptions) => void {
  const nav = useNavigate();
  const { key } = useLocation();
  return useCallback(
    (fallback: To = "/home", options?: NavigateOptions) => {
      if (canGoBack(key)) nav(-1);
      else nav(fallback, { replace: true, ...options });
    },
    [nav, key],
  );
}

/** A back-button handler: `useBack()` bound to one fallback. */
export function useGoBack(fallback: To = "/home"): () => void {
  const back = useBack();
  return useCallback(() => back(fallback), [back, fallback]);
}
