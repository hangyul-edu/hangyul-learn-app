import { useEffect } from "react";

/**
 * The answered card, scrolled clear of the sheet once it opens. The sheet is
 * 182 tall over the bottom of the screen; on a short one (320x568) it hid the
 * solved sentence and its translation, and the completion scrim then blocked
 * scrolling them back. The session scroller keeps room and scroll padding for
 * the sheet while it is up (global.css, `:root:has(.casheet)`).
 */
export function useCardClearOfSheet() {
  useEffect(() => {
    const card = document.querySelector(".sess__card");
    // jsdom has no layout: nothing to scroll there.
    if (card && typeof card.scrollIntoView === "function") card.scrollIntoView({ block: "nearest" });
  }, []);
}
