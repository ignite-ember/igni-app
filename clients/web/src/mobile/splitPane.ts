/**
 * The right half of igni mobile's split screen (`phoneLayout.ts`): Files,
 * the terminal or the inbox, one of them always, as the chat is always on
 * the left.
 *
 * - Split with nothing on the right (the app opening wide, the Duo
 *   unfolding from the chat), the right half shows what it showed last,
 *   Files the first time.
 * - The Duo folding back to one screen shows the chat, the main thing on
 *   a phone, and what was on the right waits for the next unfolding.
 * - A step over the chat (the folder picker, chat search, signing in)
 *   opens over the chat's half and leaves the right half as it is: the
 *   window is told its work sits beside the chat
 *   (`WindowModel.keepWorkBeside`), so the step keeps Files or the inbox
 *   in view and gives it back when it closes. One that comes without it
 *   (an extension's) has the right half wait for it to close rather than
 *   closing it.
 */
import { useEffect, useRef } from "react";

import type { PhoneTab } from "./PhoneTabBar";

/** What the right half can show. */
export type WorkTab = Exclude<PhoneTab, "chat">;

export interface SplitPaneOptions {
  /** Whether the screen is split now (`useSplitLayout`). */
  split: boolean;
  /** What is open: the chat alone, or one of the right half's three. */
  tab: PhoneTab;
  /** Open one of the three, closing the others. */
  open: (tab: WorkTab) => void;
  /** Close whichever of the three is open. */
  close: () => void;
  /** Whether another panel is open in their place (the folder picker,
   *  chat search, signing in). */
  overlay?: boolean;
  /** Tell the window whether its work sits beside the chat, as it does
   *  while the screen is split. */
  beside?: (on: boolean) => void;
}

/** What the split does when it starts and when it ends, given what was
 *  open; null when nothing changes. Kept apart for its tests. */
export function splitMove(
  wasSplit: boolean,
  split: boolean,
  tab: PhoneTab,
  last: WorkTab,
  overlay = false,
): { open: WorkTab } | "close" | null {
  if (overlay) return null;
  if (split && tab === "chat") return { open: last };
  if (wasSplit && !split && tab !== "chat") return "close";
  return null;
}

export function useSplitPane({ split, tab, open, close, overlay = false, beside }: SplitPaneOptions): void {
  const last = useRef<WorkTab>("files");
  const wasSplit = useRef(split);
  const ports = useRef({ open, close, beside });
  useEffect(() => {
    ports.current = { open, close, beside };
  });

  useEffect(() => {
    ports.current.beside?.(split);
  }, [split]);

  useEffect(() => {
    if (tab !== "chat") last.current = tab;
    const move = splitMove(wasSplit.current, split, tab, last.current, overlay);
    wasSplit.current = split;
    if (move === "close") ports.current.close();
    else if (move) ports.current.open(move.open);
  }, [split, tab, overlay]);
}
