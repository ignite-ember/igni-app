/**
 * The keyboard goes away the way it does in iOS's own apps.
 *
 * A web view keeps a field focused until something else takes the focus,
 * and on a phone almost nothing does: a tap on a message, a drag down the
 * conversation, a swipe to the chats left the keyboard up, over the chats
 * panel too. In igni mobile:
 *
 * - a tap on what is not a control puts it away (a message, the empty
 *   space around it). A tap on a button, a link or another field keeps
 *   it, as does one anywhere in the composer: Send, the mode chip and the
 *   attachments work with the keyboard up;
 * - a drag down the conversation puts it away as the drag begins, the way
 *   Messages lets the keyboard go under a downward pull. A drag up, to
 *   read on, keeps it;
 * - the chats swipe puts it away as it starts (`chatsSwipe.ts`).
 */
import { useEffect } from "react";

/** How far a touch moves before it is a drag, not a tap: the chats swipe's slop. */
const SLOP_PX = 10;
/** A press held longer than this selects text: it is not a tap. */
const TAP_MS = 500;

/** What the keyboard types into. */
const FIELD = "textarea, select, [contenteditable]:not([contenteditable='false']), input";
/** Inputs with no keyboard: a press on one is a control's. */
const KEYLESS = new Set(["button", "checkbox", "radio", "range", "color", "file", "submit", "reset", "image"]);

/** Taps on these keep the keyboard: controls, and the composer as a whole. */
const KEEPS = [
  FIELD,
  "button",
  "a[href]",
  "label",
  "summary",
  "[role='button']",
  "[role='link']",
  "[role='option']",
  "[role='menuitem']",
  "[role='tab']",
  "[role='switch']",
  "[role='checkbox']",
  "[role='slider']",
  ".composer",
].join(", ");

/** Whether `el` is a field the keyboard is up for. */
export function typingInto(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement) || !el.matches(FIELD)) return false;
  return !(el instanceof HTMLInputElement && KEYLESS.has(el.type));
}

/** Whether a tap on `target` leaves the keyboard up. */
export function tapKeepsKeyboard(target: Element): boolean {
  return !!target.closest(KEEPS);
}

/** Put the keyboard away: the focused field lets go. `true` when one did. */
export function putKeyboardAway(doc: Document = document): boolean {
  const field = doc.activeElement;
  if (!typingInto(field)) return false;
  field.blur();
  return true;
}

interface Press {
  target: Element;
  x0: number;
  y0: number;
  t0: number;
  moved: boolean;
}

/** A tap or a downward drag that puts the keyboard away; nothing when
 *  `enabled` is false. */
export function useKeyboardDismiss(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let press: Press | null = null;

    const onStart = (e: TouchEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      press =
        target && e.touches.length === 1 && typingInto(document.activeElement)
          ? { target, x0: e.touches[0].clientX, y0: e.touches[0].clientY, t0: e.timeStamp, moved: false }
          : null;
    };

    const onMove = (e: TouchEvent) => {
      if (!press || press.moved) return;
      const dx = e.touches[0].clientX - press.x0;
      const dy = e.touches[0].clientY - press.y0;
      if (Math.abs(dx) < SLOP_PX && Math.abs(dy) < SLOP_PX) return;
      press.moved = true;
      // Down the conversation, and not inside the field or the composer:
      // a long draft scrolls in its own box.
      if (dy > Math.abs(dx) && !press.target.closest(`${FIELD}, .composer`)) putKeyboardAway();
    };

    const onEnd = (e: TouchEvent) => {
      const ended = press;
      press = null;
      if (!ended || ended.moved || e.timeStamp - ended.t0 > TAP_MS) return;
      if (!tapKeepsKeyboard(ended.target)) putKeyboardAway();
    };

    const onCancel = () => {
      press = null;
    };

    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: true });
    document.addEventListener("touchend", onEnd, { passive: true });
    document.addEventListener("touchcancel", onCancel, { passive: true });
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onCancel);
    };
  }, [enabled]);
}
