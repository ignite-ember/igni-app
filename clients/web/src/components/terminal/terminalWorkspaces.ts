/**
 * The window's terminals, chat by chat: a {@link TerminalManager} for
 * each chat the window has shown, made when it is first shown and kept
 * while the window lives, so switching back finds that chat's tabs,
 * screens and running shells exactly as they were.
 *
 * Every manager hears the connection: its pushes (each tab keeps only
 * its own terminal's), and its coming and going (each reattaches to its
 * chat's shells). Each manager's calls go to its own chat, whichever
 * chat the window shows at the moment.
 */

import type { WindowModel } from "../../clientState";
import type { BackendCalls } from "../../protocol/backendCalls";
import type { ServerMessage } from "../../protocol/messages";
import { TerminalManager } from "./terminalManager";
import type { TerminalCalls } from "./terminalSession";

/** The backend's terminal calls, each naming the chat it is for. */
export type ChatTerminalCalls = Pick<
  BackendCalls,
  "terminalOpen" | "terminalList" | "terminalAttach" | "terminalInput" | "terminalResize" | "terminalClose"
>;

/** What the chats' tabs tell the window, and ask of it. */
export interface TerminalWorkspaceHooks {
  /** The terminal ``sessionId`` last showed, by its id. */
  preferred?: (sessionId: string) => string | null;
  /** ``sessionId`` now shows another terminal (``null``: none). */
  onActive?: (sessionId: string, terminalId: string | null) => void;
}

/** The tab each chat shows, kept in the shown chat's workspace in the window's model. */
export function terminalWorkspaceHooks(model: WindowModel): TerminalWorkspaceHooks {
  const shown = (sessionId: string) => model.get("session") === sessionId;
  return {
    preferred: (sessionId) => (shown(sessionId) ? model.get("workspace").terminal : null),
    onActive: (sessionId, terminalId) => {
      const workspace = model.get("workspace");
      if (shown(sessionId) && workspace.terminal !== terminalId) {
        model.write("workspace", { ...workspace, terminal: terminalId });
      }
    },
  };
}

/** One chat's calls: the backend's, with the chat filled in. */
export function callsFor(calls: ChatTerminalCalls, sessionId: string): TerminalCalls {
  return {
    terminalOpen: (cols, rows) => calls.terminalOpen(sessionId, cols, rows),
    terminalList: () => calls.terminalList(sessionId),
    terminalAttach: (terminalId) => calls.terminalAttach(sessionId, terminalId),
    terminalInput: (terminalId, data) => calls.terminalInput(sessionId, terminalId, data),
    terminalResize: (terminalId, cols, rows) => calls.terminalResize(sessionId, terminalId, cols, rows),
    terminalClose: (terminalId) => calls.terminalClose(sessionId, terminalId),
  };
}

export class TerminalWorkspaces {
  private managers = new Map<string, TerminalManager>();
  private online = false;

  constructor(
    private readonly calls: ChatTerminalCalls,
    private readonly hooks: TerminalWorkspaceHooks = {},
  ) {}

  /** ``sessionId``'s terminals, made the first time the chat is shown. */
  forSession(sessionId: string): TerminalManager {
    let manager = this.managers.get(sessionId);
    if (!manager) {
      manager = new TerminalManager(callsFor(this.calls, sessionId), {
        preferred: () => this.hooks.preferred?.(sessionId) ?? null,
        onActive: (terminalId) => this.hooks.onActive?.(sessionId, terminalId),
      });
      this.managers.set(sessionId, manager);
      if (this.online) manager.connected();
    }
    return manager;
  }

  /** A server message, for every chat's tabs. */
  message(m: ServerMessage): void {
    for (const manager of this.managers.values()) manager.message(m);
  }

  connected(): void {
    this.online = true;
    for (const manager of this.managers.values()) manager.connected();
  }

  disconnected(): void {
    this.online = false;
    for (const manager of this.managers.values()) manager.disconnected();
  }

  /** Re-theme every chat's tabs. */
  retheme(): void {
    for (const manager of this.managers.values()) manager.retheme();
  }

  /** The window is going: stop drawing; every chat's shells run on in igni. */
  dispose(): void {
    for (const manager of this.managers.values()) manager.dispose();
    this.online = false;
  }
}
