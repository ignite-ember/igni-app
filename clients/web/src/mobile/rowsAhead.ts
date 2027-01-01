/**
 * How much of a chat a phone draws beyond the screen.
 *
 * A row that comes in above while a finger scrolls has a guessed height
 * until it is measured, and what is on screen is a frame out of place by
 * the difference (246 px on an iPhone, for each row). So a chat draws 35
 * screens each way as it opens, all of most chats: the list keeps each
 * height it has seen, and nothing is guessed from then on.
 *
 * Kept, those rows would cost each change of the page's look: 120 of them
 * held the start of a swipe up by 60 ms. So once the chat has been at rest
 * for a moment only the nearer ones stay.
 */
import { useEffect, useState } from "react";

import { isMobileApp } from "./mobileApp";

export interface Room {
  top: number;
  bottom: number;
}

/** 35 screens each way, to be measured. */
export const ALL_ROWS: Room = { top: 30_000, bottom: 30_000 };
/** 7 screens each way: more than a flick covers before the page draws. */
export const NEAR_ROWS: Room = { top: 6_000, bottom: 6_000 };
/** At rest for this long, the rows are measured. */
const REST_MS = 1200;

/**
 * A row's height to the fraction. Virtuoso rounds each to a whole px: over
 * a hundred rows that is 10 px, by which the chat jumped as the far ones
 * gave way to an empty space of the heights it had. From the styles, which
 * no transform above changes; off a phone, its own way.
 */
export function exactRows(): { itemSize: typeof rowSize } | undefined {
  return isMobileApp() ? EXACT : undefined;
}

function rowSize(row: HTMLElement, side: "offsetHeight" | "offsetWidth"): number {
  const exact = parseFloat(getComputedStyle(row)[side === "offsetHeight" ? "height" : "width"]);
  return Number.isFinite(exact) ? exact : row[side];
}
const EXACT = { itemSize: rowSize };

/** The room for the chat `chat` (its first row's key) in `scroller`;
 *  `elsewhere` off a phone. */
export function useRowsAhead(chat: string | undefined, scroller: HTMLElement | null, elsewhere: Room): Room {
  const phone = isMobileApp();
  const [measured, setMeasured] = useState<string | null>(null);
  const waits = phone && !!scroller && chat !== undefined && measured !== chat;
  useEffect(() => {
    if (!waits || !scroller) return;
    let timer: ReturnType<typeof setTimeout>;
    const rest = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setMeasured(chat), REST_MS);
    };
    rest();
    const moves = ["scroll", "touchstart", "touchmove", "touchend"] as const;
    moves.forEach((type) => scroller.addEventListener(type, rest, { passive: true }));
    return () => {
      clearTimeout(timer);
      moves.forEach((type) => scroller.removeEventListener(type, rest));
    };
  }, [waits, scroller, chat]);
  if (!phone) return elsewhere;
  return chat !== undefined && measured === chat ? NEAR_ROWS : ALL_ROWS;
}
