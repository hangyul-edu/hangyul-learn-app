import { useEffect, type RefObject } from "react";

/** The visual viewport shorter than the layout by more than this: an on-screen keyboard is up. */
const KEYBOARD_MIN = 80;
/** Room left between the action and the keyboard's top edge. */
const GAP = 12;

/**
 * Keeps a screen's bottom action (`target`, inside the scroller `scroller`)
 * above the on-screen keyboard while a field in that scroller is being typed in.
 *
 * iOS (Safari and the app's WKWebView) does not resize the page for the
 * keyboard: the layout keeps its full height and the system only pans the
 * document far enough to show the focused field. On the profile screens the
 * Save button is the last thing in the frame, so it stayed under the keyboard
 * (on an iPhone SE all but its top 14px), and since the field was in view
 * there was nothing to scroll. While the keyboard is up this pads the
 * scroller's content by the part of the frame the keyboard covers
 * (`--kb-overlap`, read by the screen's CSS) and scrolls the action up to sit
 * {@link GAP}px over the keyboard, never so far that the focused field leaves
 * the top of the visible area. Android Chrome resizes the page itself
 * (`interactive-widget=resizes-content`), so nothing is covered there and this
 * does nothing.
 */
export function useKeyboardClearance(scroller: RefObject<HTMLElement | null>, target: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const vv = window.visualViewport;
    const el = scroller.current;
    if (!vv || !el) return;

    let frame = 0;
    const reset = () => {
      if (el.style.getPropertyValue("--kb-overlap")) el.style.removeProperty("--kb-overlap");
    };
    const place = () => {
      frame = 0;
      const action = target.current;
      const field = document.activeElement;
      const typing = field instanceof HTMLElement && el.contains(field) && field.matches("input, textarea");
      const keyboard = document.documentElement.clientHeight - vv.height > KEYBOARD_MIN;
      if (!action || !typing || !keyboard) return reset();
      // The visible band in client coordinates. WebKit folds the pan into
      // the client rects and still reports it in offsetTop, so this goes
      // through pageTop - scrollY, which is right in both engines.
      const top = vv.pageTop - window.scrollY;
      const bottom = top + vv.height;
      const box = el.getBoundingClientRect();
      // The part of the scroller the keyboard covers: the content needs that
      // much more room at its foot to be scrolled clear of it.
      const covered = Math.max(0, Math.round(box.bottom - bottom));
      el.style.setProperty("--kb-overlap", `${covered + GAP}px`);
      const a = action.getBoundingClientRect();
      const f = field.getBoundingClientRect();
      const want = a.bottom - (bottom - GAP);
      // Not past the point where the field would leave the visible top.
      const room = f.top - (top + GAP);
      const by = Math.min(want, room);
      if (by > 1) el.scrollTop += by;
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    // Focus lands before the keyboard animates in; the viewport events that
    // follow redo the measurement once it has settled.
    vv.addEventListener("resize", schedule);
    vv.addEventListener("scroll", schedule);
    el.addEventListener("focusin", schedule);
    el.addEventListener("focusout", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      vv.removeEventListener("resize", schedule);
      vv.removeEventListener("scroll", schedule);
      el.removeEventListener("focusin", schedule);
      el.removeEventListener("focusout", schedule);
      reset();
    };
  }, [scroller, target]);
}
