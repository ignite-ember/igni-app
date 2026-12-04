/**
 * "Changes in this chat" for the Files viewer: the chat's items the
 * changes are read from, and the file (and change) the person last asked
 * to see them for.
 *
 * The window provides it; a viewer without a provider (a test, a demo)
 * shows files only.
 */

import { createContext, useContext } from "react";

import type { ChatItem } from "../../../chat/chatItem";

export interface ChangesTarget {
  /** The file, as the viewer opened it. */
  path: string;
  /** The tool card the changes were opened from; its change is marked. */
  focusItemId: number | null;
  /** Counts the asks, so asking again for the same file shows its changes again. */
  ask: number;
}

export interface ChatChanges {
  items: readonly ChatItem[];
  projectDir: string;
  target: ChangesTarget | null;
}

export const ChatChangesContext = createContext<ChatChanges | null>(null);

export function useChatChanges(): ChatChanges | null {
  return useContext(ChatChangesContext);
}
