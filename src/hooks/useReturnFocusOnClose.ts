import { useEffect, useRef, type RefObject } from "react";

/**
 * When a popup list closes with the focus inside it — Escape, or a choice
 * made by keyboard — the focused item unmounts and focus falls to `<body>`,
 * so keyboard and screen-reader users lose their place. This puts it back on
 * the trigger then; a close by pressing something else leaves focus there.
 */
export function useReturnFocusOnClose(open: boolean, triggerRef: RefObject<HTMLElement | null>): void {
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open) {
      const active = document.activeElement;
      if (!active || active === document.body) triggerRef.current?.focus();
    }
    wasOpen.current = open;
  }, [open, triggerRef]);
}
