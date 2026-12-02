/**
 * The terminals of the chat this window shows: the window's
 * {@link TerminalWorkspaces} is made once, fed the connection's pushes
 * and states for as long as the window lives, and hands out the shown
 * chat's {@link TerminalManager}. Held above the dock so hiding the
 * terminal, or showing another chat, never ends a shell.
 */

import { useEffect, useRef } from "react";

import type { IgniClient } from "../../protocol/client";
import type { TerminalManager } from "./terminalManager";
import { TerminalWorkspaces, type TerminalWorkspaceHooks } from "./terminalWorkspaces";
import { watchDocumentTheme } from "./xtermTheme";

export function useTerminals(
  client: Pick<IgniClient, "calls" | "onEvent" | "onStateChange">,
  connected: boolean,
  sessionId: string,
  hooks: TerminalWorkspaceHooks = {},
): TerminalManager {
  // Read when a chat's tabs ask, so the latest window model answers.
  const hooksRef = useRef(hooks);
  hooksRef.current = hooks;
  const ref = useRef<TerminalWorkspaces | null>(null);
  ref.current ??= new TerminalWorkspaces(client.calls, {
    preferred: (id) => hooksRef.current.preferred?.(id) ?? null,
    onActive: (id, terminalId) => hooksRef.current.onActive?.(id, terminalId),
  });
  const workspaces = ref.current;
  // Read when the subscription starts: after that the connection's own
  // events say.
  const connectedRef = useRef(connected);
  connectedRef.current = connected;

  useEffect(() => {
    const offEvent = client.onEvent((m) => workspaces.message(m));
    const offState = client.onStateChange((s) => {
      if (s === "connected") workspaces.connected();
      else workspaces.disconnected();
    });
    const offTheme = watchDocumentTheme(() => workspaces.retheme());
    if (connectedRef.current) workspaces.connected();
    return () => {
      offTheme();
      offState();
      offEvent();
      workspaces.dispose();
    };
  }, [client, workspaces]);

  return workspaces.forSession(sessionId);
}
