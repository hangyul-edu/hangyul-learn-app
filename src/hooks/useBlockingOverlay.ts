import { useEffect, useState } from "react";

/**
 * Every modal, dialog and bottom sheet in the app renders its scrim as a
 * `.overlay` element (components/ui/Modal, the attendance / voucher / grading
 * modals, the lecture mic prompt, …). Its presence is the one signal they all
 * share, so a popup that must not stack on another — the friend-request sheet
 * — watches the document for it instead of each modal reporting itself. The
 * league lifecycle modal (`.llc`) is the one popup with its own scrim: it sits
 * above `.overlay`, so a sheet raised under it would be left half covered.
 */
const BLOCKING_OVERLAY_SELECTOR = ".overlay, .llc";

/** Whether any blocking popup is on screen right now. */
function hasBlockingOverlay(root: ParentNode = document): boolean {
  return root.querySelector(BLOCKING_OVERLAY_SELECTOR) !== null;
}

/**
 * Tracks `hasBlockingOverlay` as popups mount and unmount. Attribute changes
 * are not watched: popups leave the tree when they close rather than hiding.
 */
export function useBlockingOverlayPresent(): boolean {
  const [present, setPresent] = useState(() => hasBlockingOverlay());
  useEffect(() => {
    const check = () => setPresent(hasBlockingOverlay());
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return present;
}
