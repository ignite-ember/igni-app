/**
 * A finger held still on something: igni mobile's stand-in for the two
 * things a mouse has and a finger doesn't (APP-9).
 *
 * - **Hover.** What the desktop shows while the pointer is over it (a
 *   message's Edit and Delete) shows once it is held: the hold marks the
 *   element `data-held`, and mobile.css shows those actions under it,
 *   until a touch lands somewhere else. (Not when one is used: Delete
 *   asks first, in the same place.)
 * - **Right-click.** On iOS a held finger opens no menu in a web view, so
 *   the hold sends the element the `contextmenu` a right-click would,
 *   and the desktop's menu opens (the open chat's, in the chats). Android
 *   sends its own on a long-press; sending a second would open it twice.
 *
 * The click that ends a hold is swallowed, so letting go doesn't also
 * tap what was held.
 */

import { haptic } from "./haptics";

/** As long as iOS's own long-press: shorter than a slow tap, not a wait. */
export const HOLD_MS = 500;

/** A finger that moves further than this is scrolling, not holding. */
const SLOP = 10;

/** What a hold shows the hover of. */
const HOVER_HOSTS = ".msg-user";

export interface LongPressOptions {
  /** Whether to send `contextmenu` on a hold (iOS: yes; Android: its own). */
  sendContextMenu: boolean;
}

/** Listen for holds on `doc`. Returns the stop. */
export function watchLongPress(doc: Document, { sendContextMenu }: LongPressOptions): () => void {
  const view = doc.defaultView ?? window;
  let timer = 0;
  let start: { x: number; y: number; target: Element } | null = null;
  let held: Element | null = null;
  let swallowUntil = 0;

  const release = () => {
    held?.removeAttribute("data-held");
    held = null;
  };
  const cancel = () => {
    view.clearTimeout(timer);
    timer = 0;
    start = null;
  };

  const onStart = (e: TouchEvent) => {
    const target = e.target instanceof Element ? e.target : null;
    // A touch anywhere but the held message puts its actions away.
    if (held && !(target && held.contains(target))) release();
    cancel();
    if (e.touches.length !== 1 || !target) return;
    const t = e.touches[0];
    start = { x: t.clientX, y: t.clientY, target };
    timer = view.setTimeout(() => {
      timer = 0;
      if (!start) return;
      const { x, y, target: at } = start;
      swallowUntil = Date.now() + 600;
      const host = at.closest(HOVER_HOSTS);
      if (host) {
        release();
        held = host;
        host.setAttribute("data-held", "");
      }
      // A hold that opens something taps, as iOS's does. Android taps for
      // its own long-press menu, so only a message's actions tap there.
      if (host || sendContextMenu) haptic("press");
      if (sendContextMenu) {
        at.dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }),
        );
      }
    }, HOLD_MS);
  };
  const onMove = (e: TouchEvent) => {
    if (!start) return;
    const t = e.touches[0];
    if (!t || Math.hypot(t.clientX - start.x, t.clientY - start.y) > SLOP) cancel();
  };
  const onEnd = () => cancel();
  const onClick = (e: MouseEvent) => {
    if (Date.now() >= swallowUntil) return;
    swallowUntil = 0;
    e.preventDefault();
    e.stopPropagation();
  };

  doc.addEventListener("touchstart", onStart, { passive: true });
  doc.addEventListener("touchmove", onMove, { passive: true });
  doc.addEventListener("touchend", onEnd, { passive: true });
  doc.addEventListener("touchcancel", onEnd, { passive: true });
  view.addEventListener("scroll", cancel, { passive: true, capture: true });
  doc.addEventListener("click", onClick, true);
  return () => {
    cancel();
    release();
    doc.removeEventListener("touchstart", onStart);
    doc.removeEventListener("touchmove", onMove);
    doc.removeEventListener("touchend", onEnd);
    doc.removeEventListener("touchcancel", onEnd);
    view.removeEventListener("scroll", cancel, { capture: true });
    doc.removeEventListener("click", onClick, true);
  };
}
