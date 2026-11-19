/**
 * Whether the member is moving around with keys, for the focus ring
 * (styles/theme.css): `<html data-keyboard-focus>` from a navigation key press
 * until the next pointer or touch press.
 *
 * :focus-visible alone is not enough on a phone. Before the first interaction
 * both engines count focus moved by script as "visible", so a modal that opens
 * by itself at launch (the friend request sheet, the check-in, the league
 * notices) drew the ring round its first button, or round the whole sheet, on
 * a touch screen that has no keyboard at all. A key press is what earns the
 * ring. Typing in a text field does not: an on-screen keyboard sends keydown
 * too, and the next control focused after typing is not keyboard navigation.
 */
export const KEYBOARD_FOCUS_ATTRIBUTE = "data-keyboard-focus";

function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  return (
    target instanceof HTMLInputElement && !["checkbox", "radio", "range", "button", "submit"].includes(target.type)
  );
}

export function installFocusModality(doc: Document = document): () => void {
  const root = doc.documentElement;
  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Tab leaves a field, so it counts even from one.
    if (e.key !== "Tab" && isTextEntry(e.target)) return;
    root.setAttribute(KEYBOARD_FOCUS_ATTRIBUTE, "");
  };
  const onPointer = () => root.removeAttribute(KEYBOARD_FOCUS_ATTRIBUTE);
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("pointerdown", onPointer, true);
  return () => {
    doc.removeEventListener("keydown", onKey, true);
    doc.removeEventListener("pointerdown", onPointer, true);
    root.removeAttribute(KEYBOARD_FOCUS_ATTRIBUTE);
  };
}
