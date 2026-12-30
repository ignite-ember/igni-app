/**
 * The open extension's place in the tab bar, beside Chat.
 *
 * An extension's page (DocChain's, say) opens over the chat, so the tab
 * bar went on lighting Chat while the person was somewhere else. Instead
 * the extension takes a tab of its own while it is open: lit while its
 * page shows, and kept when the person taps Chat, so one tap goes back to
 * it, with the route it was on. One extension at a time: opening another
 * takes the place.
 *
 * Tapping Chat switches; going back out of the extension (its swipe back
 * from its first screen) closes it, and its tab leaves the bar.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import type { PageRoute } from "../chat/pageStack";
import { phoneLinkLabel } from "./sidebarLinks";

export interface DockedExtension {
  /** The page kind its route starts with (an extension owns it). */
  kind: string;
  /** What its tab says: the phone's name for it (`phoneLinkLabel`). */
  label: string;
  /** The whole route, to go back to where the person was in it. */
  route: PageRoute[];
}

export interface Dock {
  docked: DockedExtension | null;
  /** Its page is the one on screen. */
  showing: boolean;
  /** The pages are about to close to show the chat (the Chat tab): keep
   *  the extension docked rather than treating it as closed. */
  keep: () => void;
}

/** Is this route an extension's: does an extension own where it starts? */
function extensionRoute(pages: readonly PageRoute[], ownerOf: (kind: string) => string | null): boolean {
  if (pages.length === 0) return false;
  const owner = ownerOf(pages[0].kind);
  return owner !== null && owner !== "igni";
}

export function useDockedExtension({
  pages,
  ownerOf,
}: {
  pages: readonly PageRoute[];
  ownerOf: (kind: string) => string | null;
  // Null only from the desktop and web builds' stand-in (desktop.ts),
  // which answers every name with nothing.
}): Dock | null {
  const [docked, setDocked] = useState<DockedExtension | null>(null);
  const kept = useRef(false);
  const showing = extensionRoute(pages, ownerOf);
  // By what the route says, not by the array: the visible pages are
  // worked out afresh on every render.
  const where = JSON.stringify(pages);
  const latest = useRef(pages);
  latest.current = pages;

  useEffect(() => {
    const now = latest.current;
    const keep = kept.current;
    kept.current = false;
    if (showing) {
      const root = now[0];
      setDocked({ kind: root.kind, label: phoneLinkLabel(root), route: [...now] });
    } else if (now.length === 0 && !keep) {
      // Gone back out of it: closed, not switched away from.
      setDocked(null);
    }
    // Another of igni's pages over the chat leaves it docked: switched to.
  }, [where, showing]);

  const keep = useCallback(() => {
    if (showing) kept.current = true;
  }, [showing]);

  return { docked, showing, keep };
}
