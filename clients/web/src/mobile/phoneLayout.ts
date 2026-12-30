/**
 * igni mobile's layout, the app's alone (`mobileApp.ts`), at every width.
 * A bottom tab bar holds the chat, the files, the terminal and the inbox,
 * within thumb reach; the list of chats lies under the chat, which slides
 * aside to show it (`chatsSwipe.ts`); the files, the terminal and the
 * notifications open as full-screen sheets above the bar.
 *
 * Wider than {@link PHONE_BREAKPOINT_PX} and on its side (the open
 * iPhone Duo, an iPad in landscape) the screen splits
 * ({@link useSplitLayout}): the chat on the left, the list of chats still
 * under it, and on the right Files, the terminal or the inbox, one at a
 * time, with the tab bar under them; on the Duo the split is its fold.
 * Upright, an iPad or the open Duo keeps the phone's one screen: half its
 * width is too narrow for a chat. The stylesheet keys the same
 * (`:root[data-app="mobile"]`, the split inside
 * `@media (min-width: 601px) and (orientation: landscape)` in mobile.css);
 * this is for the code that has to behave differently, not only look
 * different. A phone's browser keeps the web UI's own narrow layout.
 */
import { useEffect, useState } from "react";

import { isMobileApp } from "./mobileApp";

/** Over this window width, on its side, the app splits the screen in two. */
export const PHONE_BREAKPOINT_PX = 600;

/** Wide and on its side: upright, a screen is not wide enough for two. */
export const SPLIT_QUERY = `(min-width: ${PHONE_BREAKPOINT_PX + 1}px) and (orientation: landscape)`;

/** Whether the screen is split right now; false with no way to tell. */
export function isSplitScreen(): boolean {
  return window.matchMedia?.(SPLIT_QUERY).matches ?? false;
}

/** igni mobile's touch layout, at every width; false anywhere else. */
export function usePhoneLayout(): boolean {
  return isMobileApp();
}

/** In igni mobile, whether the screen is split: the chat beside its work.
 *  Follows the window as it is resized, rotated, folded or unfolded. */
export function useSplitLayout(): boolean {
  const [split, setSplit] = useState(isSplitScreen);

  useEffect(() => {
    const media = window.matchMedia?.(SPLIT_QUERY);
    const update = () => setSplit(media?.matches ?? false);
    media?.addEventListener("change", update);
    // The window may have crossed the line between the first render and
    // this effect.
    update();
    return () => media?.removeEventListener("change", update);
  }, []);

  return split && isMobileApp();
}
