/**
 * igni mobile's bottom tab bar (`phoneLayout.ts`), within thumb reach:
 * the chat, the files, the terminal and the inbox (the notifications, and
 * the asks waiting on the person's decision, APP-7).
 * The files, the terminal and the inbox open as full-screen sheets above
 * the bar; the chat closes them. They move here from the chat's header,
 * which a thumb does not reach. The list of chats is not a tab of its
 * own: it is part of the chat, revealed by swiping the chat right
 * (`chatsSwipe.ts`) or by the header's chats button. On a split screen
 * the bar sits under the right half, which always shows one of the
 * three, and has no Chat tab: the chat is always on the left.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { MenuIcon as Glyph } from "@ignite-ember/ui-react";

import { ChatBubbleIcon, FolderIcon, TerminalIcon } from "../components/Icons";
import { useWaitingCount } from "./approvals";
import { useInboxSummons } from "./push";

/** The tab that matches what is on screen. */
export type PhoneTab = "chat" | "files" | "terminal" | "inbox";

/** More than this many unread shows as `99+`, as the header's bell does. */
const BADGE_CAP = 99;

export interface PhoneTabBarProps {
  active: PhoneTab;
  /** Unread notifications, shown on the inbox tab. */
  unread: number;
  /** The screen is split (`useSplitLayout`): no Chat tab. */
  split?: boolean;
  onChat: () => void;
  /** The open extension's tab, beside Chat (`dock.ts`). */
  extension?: ExtensionTab | null;
  onFiles: () => void;
  onTerminal: () => void;
  onInbox: () => void;
}

/** An open extension's tab: its name and picture as the chats panel's
 *  tile shows them, lit while its page is on screen. */
export interface ExtensionTab {
  kind: string;
  label: string;
  icon: ReactNode;
  active: boolean;
  onOpen: () => void;
}

/** How long a closed extension's tab takes to leave (mobile.css). */
export const TAB_LEAVE_MS = 260;

/**
 * The extension's tab as drawn: the one docked, or the one just closed
 * while it shrinks out of the bar, so the other tabs close up behind it
 * rather than jump.
 */
function useLeaving(tab: ExtensionTab | null | undefined): { shown: ExtensionTab | null; leaving: boolean } {
  const last = useRef<ExtensionTab | null>(null);
  const [leaving, setLeaving] = useState(false);
  const kind = tab?.kind ?? null;
  useEffect(() => {
    if (kind !== null) {
      setLeaving(false);
      return;
    }
    if (last.current === null) return;
    setLeaving(true);
    const done = window.setTimeout(() => {
      last.current = null;
      setLeaving(false);
    }, TAB_LEAVE_MS);
    return () => window.clearTimeout(done);
  }, [kind]);
  if (tab) last.current = tab;
  return { shown: tab ?? (leaving ? last.current : null), leaving: !tab && leaving };
}

/** What the inbox tab is called aloud, with its counts. */
export function inboxLabel(unread: number, waiting = 0): string {
  const counts = [waiting ? `${waiting} waiting on you` : "", unread ? `${unread} unread` : ""].filter(Boolean);
  return counts.length ? `Inbox, ${counts.join(", ")}` : "Inbox";
}

export function PhoneTabBar({
  active,
  unread,
  split = false,
  onChat,
  extension,
  onFiles,
  onTerminal,
  onInbox,
}: PhoneTabBarProps) {
  // The asks waiting on the person's decision count on the badge too (APP-7).
  const waiting = useWaitingCount();
  const badge = unread + waiting;
  // A tapped notification's ask opens in the Inbox (APP-12).
  useInboxSummons(onInbox, active === "inbox");
  // Split, the chat is always on screen and has no tab, and an
  // extension's page opens beside it: no extension tab either.
  const { shown, leaving } = useLeaving(split ? null : extension);
  // On the chat's tab, but the extension's page is what shows.
  const lit = (id: PhoneTab) => active === id && !(id === "chat" && extension?.active);
  const tab = (id: PhoneTab) => ({
    className: `phone-tab${lit(id) ? " phone-tab--active" : ""}`,
    "aria-current": lit(id) ? ("page" as const) : undefined,
  });
  // A tab puts the keyboard away as it switches. The touch itself takes
  // no focus: were the field to lose it first, the bar, riding above the
  // keyboard, would drop away under the finger before the tap landed.
  const go = (open: () => void) => () => {
    const field = document.activeElement;
    if (field instanceof HTMLElement) field.blur();
    open();
  };
  return (
    <nav className="phone-tabbar" aria-label="Main" onMouseDown={(e) => e.preventDefault()}>
      {!split && (
        <button type="button" {...tab("chat")} onClick={go(onChat)}>
          <span className="phone-tab-icon">
            <ChatBubbleIcon size={26} />
          </span>
          <span className="phone-tab-label">Chat</span>
        </button>
      )}
      {shown && (
        <button
          type="button"
          key={shown.kind}
          className={[
            "phone-tab",
            "phone-tab--extension",
            shown.active && !leaving ? "phone-tab--active" : "",
            leaving ? "phone-tab--leaving" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          aria-current={shown.active && !leaving ? "page" : undefined}
          aria-hidden={leaving || undefined}
          tabIndex={leaving ? -1 : undefined}
          onClick={leaving ? undefined : go(shown.onOpen)}
        >
          <span className="phone-tab-icon phone-tab-icon--extension" aria-hidden="true">
            {shown.icon}
          </span>
          <span className="phone-tab-label">{shown.label}</span>
        </button>
      )}
      <button type="button" {...tab("files")} onClick={go(onFiles)}>
        <span className="phone-tab-icon">
          <FolderIcon size={26} />
        </span>
        <span className="phone-tab-label">Files</span>
      </button>
      <button type="button" {...tab("terminal")} onClick={go(onTerminal)}>
        <span className="phone-tab-icon">
          <TerminalIcon size={26} />
        </span>
        <span className="phone-tab-label">Terminal</span>
      </button>
      <button type="button" {...tab("inbox")} onClick={go(onInbox)} >
        <span className="phone-tab-icon">
          <Glyph name="bell" />
          {badge > 0 && (
            <span className="phone-tab-badge" aria-hidden="true">
              {badge > BADGE_CAP ? `${BADGE_CAP}+` : badge}
            </span>
          )}
        </span>
        {/* The counts said after the name, as hidden text rather than a
            label, so what is read starts with what is shown (axe's
            label-content-name-mismatch: the badge comes first). */}
        <span className="phone-tab-label">Inbox</span>
        {inboxLabel(unread, waiting) !== "Inbox" && (
          <span className="sr-only">{inboxLabel(unread, waiting).slice("Inbox".length)}</span>
        )}
      </button>
    </nav>
  );
}
