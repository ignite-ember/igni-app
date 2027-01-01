/**
 * Where a phone's toasts stand: over the composer, and over the keyboard
 * with it. The shared stack measures the composer on the window
 * (`useComposerClearance`), which changes as the keyboard lifts it and
 * tells nobody. Here only what the keyboard does not change is measured,
 * from the chat's foot up to the composer's top edge (`--toasts-over`);
 * `mobile.css` adds the room under the chat, the keyboard's included.
 */
import { useLayoutEffect, type RefObject } from "react";

import { usePhoneLayout } from "./phoneLayout";

/** From `main`'s foot to the top of `el`, as they are laid out: a ride on
 *  the keyboard (`keyboardRide.ts`) moves the composer by a transform,
 *  which its place on the screen would include. */
export function overFoot(el: HTMLElement, main: HTMLElement): number {
  let top = 0;
  for (let at: HTMLElement | null = el; at && at !== main; at = at.offsetParent as HTMLElement | null) top += at.offsetTop;
  return Math.max(0, main.offsetHeight - top);
}

export function useToastsOverComposer(stack: RefObject<HTMLElement | null>, active: boolean): void {
  const phone = usePhoneLayout();
  useLayoutEffect(() => {
    const el = stack.current;
    const composer = document.querySelector<HTMLElement>(".composer");
    const main = composer?.closest<HTMLElement>(".main");
    if (!phone || !active || !el || !composer || !main) return;
    const update = () => {
      // Beside the chat, over the work a split screen keeps there, the
      // composer is not under it.
      const under = el.getBoundingClientRect().left < main.getBoundingClientRect().right;
      el.style.setProperty("--toasts-over", `${under ? overFoot(composer, main) : 0}px`);
    };
    update();
    const resized = new ResizeObserver(update);
    resized.observe(composer);
    resized.observe(main);
    // A row under the composer coming or going lifts it, resizing neither.
    if (composer.parentElement) resized.observe(composer.parentElement);
    const frame = main.querySelector(".conversation-frame");
    if (frame) resized.observe(frame);
    return () => resized.disconnect();
  }, [phone, stack, active]);
}
