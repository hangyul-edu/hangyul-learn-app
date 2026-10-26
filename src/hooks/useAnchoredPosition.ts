import { useLayoutEffect, useState, type RefObject } from "react";
import { rectInFrame } from "../lib/frame";
import { useEffectEvent } from "./useEffectEvent";

type FrameRect = ReturnType<typeof rectInFrame>;

/**
 * Where a `position: fixed` menu sits while `open`: `place` maps the
 * trigger's rect — in the app frame's coordinates, which differ from the
 * window's on desktop — to the menu's top/left. Re-measured on resize and on
 * any scroll; null while closed.
 */
export function useAnchoredPosition(
  triggerRef: RefObject<HTMLElement | null>,
  open: boolean,
  place: (rect: FrameRect) => { top: number; left: number },
) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  // Measured before paint (a layout effect), so an opening menu never shows
  // where it last was.
  const measure = useEffectEvent(() => {
    const r = triggerRef.current ? rectInFrame(triggerRef.current) : null;
    if (r) setPos(place(r));
  });
  useLayoutEffect(() => {
    if (!open) return;
    const onChange = () => measure();
    measure();
    window.addEventListener("resize", onChange);
    window.addEventListener("scroll", onChange, true);
    return () => {
      window.removeEventListener("resize", onChange);
      window.removeEventListener("scroll", onChange, true);
    };
  }, [open]);
  return open ? pos : null;
}
