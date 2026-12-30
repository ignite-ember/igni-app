/**
 * igni's mark at the opening, when the cat is off (the account menu's
 * switch, `catSetting.ts`). It takes the cat's part in `opening.ts`: it
 * pops in, in the middle of the screen, then, as the rest fades in,
 * glides onto the empty chat's mark and fades into it; with no empty
 * chat (the app opens on a chat with messages, or a page) it grows a
 * little as it fades, as an iOS app's icon does into the app.
 *
 * It is portaled to the body, outside `#root`, which the opening hides,
 * and is gone once the app has opened.
 */
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { BrandMark } from "../components/BrandMark";
import { catReady, holdsCat, openingPhase, watchOpening } from "./opening";

/** How big the mark pops in; it lands at the empty chat mark's size. */
export const OPENING_MARK = 88;

type Box = { left: number; top: number; width: number; height: number };

/** The transform that takes the mark, drawn {@link OPENING_MARK} wide in
 *  the middle of a `width` by `height` screen, onto `target`; with no
 *  target, or one whose middle is off the screen (the chats are open,
 *  pushing the chat aside), a little bigger in its place, as it fades. */
export function markTransform(width: number, height: number, target: Box | null): string {
  const x = target ? target.left + target.width / 2 : -1;
  const y = target ? target.top + target.height / 2 : -1;
  if (!target || !target.width || x < 0 || x > width || y < 0 || y > height) {
    return "translate(0px, 0px) scale(1.15)";
  }
  const dx = x - width / 2;
  const dy = y - height / 2;
  return `translate(${dx}px, ${dy}px) scale(${target.width / OPENING_MARK})`;
}

export function OpeningMark() {
  const phase = useSyncExternalStore(watchOpening, openingPhase, () => "done" as const);
  const mark = useRef<HTMLDivElement>(null);
  // Only in an opening that holds a figure in the middle: not with
  // reduced motion, nor when the cat is switched off after it opened.
  const [shows] = useState(holdsCat);

  // Drawn: it pops in.
  useLayoutEffect(() => {
    if (!shows) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(catReady);
    });
    return () => cancelAnimationFrame(frame);
  }, [shows]);

  // Let go: onto the empty chat's mark, if there is one.
  useLayoutEffect(() => {
    const m = mark.current;
    if (phase !== "in" || !m) return;
    const target = document.querySelector<HTMLElement>(".welcome-mark > *")?.getBoundingClientRect();
    m.style.transform = markTransform(window.innerWidth, window.innerHeight, target ?? null);
  }, [phase]);

  if (!shows || phase === "done") return null;
  return createPortal(
    <div ref={mark} className="opening-mark" aria-hidden="true">
      <BrandMark mark={null} size={OPENING_MARK} />
    </div>,
    document.body,
  );
}
