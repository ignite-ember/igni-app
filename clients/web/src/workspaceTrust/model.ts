/**
 * Workspace trust — "Trust this folder?" for the desktop and web.
 *
 * Opening a folder never runs its code until the person trusts it
 * (`core/workspace_trust` in the backend): its tools, hooks, workflows,
 * language servers and its permission/safety settings wait. There is no
 * terminal here to prompt on, so the window asks: it reads the folder's
 * decision with `get_workspace_trust` when it connects and whenever the
 * folder or the bound session changes, and opens igni's own dialog (`ui.dialog`, kind
 * `workspace_trust`) while the state is `ask`. The answer goes back with
 * `set_workspace_trust`; the backend pushes `workspace_trust_required`
 * with the new status, so every window showing the dialog for that folder
 * closes it. Until someone answers, the folder runs untrusted.
 *
 * Both the read and the answer name the window's session. Sent unstamped,
 * before the window had bound one (every load, every reconnect after a
 * backend restart), the read reached the backend's boot session and asked
 * about its folder instead, and the answer then trusted the session the
 * window bound meanwhile: the boot folder stayed undecided and asked again
 * the next time.
 */

import { useEffect, useRef } from "react";

import type { Dialog, WindowModel } from "../clientState";
import type { IgniClient } from "../protocol/client";
import type { ServerMessage } from "../protocol/messages";

export const TRUST_CHANNEL = "workspace_trust_required";
export const TRUST_DIALOG_KIND = "workspace_trust";

export type TrustAnswer = "trust" | "distrust" | "once";

/** `get_workspace_trust`'s answer and the push's payload. */
export interface WorkspaceTrustStatus {
  state: "trusted" | "untrusted" | "ask";
  can_trust: boolean;
  reason: string;
  path: string;
  remote: string | null;
  policy_mode: string;
  gated: string;
  source?: string;
}

/** Checked, not cast: this decides whether a folder may run code. */
export function isTrustStatus(value: unknown): value is WorkspaceTrustStatus {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    (v.state === "trusted" || v.state === "untrusted" || v.state === "ask") &&
    typeof v.can_trust === "boolean" &&
    typeof v.path === "string"
  );
}

/** The status `workspace_trust_required` carries, or `null` for anything else. */
export function trustFromPush(
  message: ServerMessage,
): WorkspaceTrustStatus | null {
  if (message.type !== "push_notification" || message.channel !== TRUST_CHANNEL)
    return null;
  return isTrustStatus(message.payload) ? message.payload : null;
}

/** The trust dialog's spec: the status, and the session it asks for. */
export interface TrustDialogSpec extends WorkspaceTrustStatus {
  kind: typeof TRUST_DIALOG_KIND;
  /** The session whose folder it asks about; the answer goes there. */
  session?: string;
}

/** Whether the open dialog is the trust dialog for `path`. */
export function isTrustDialogFor(dialog: Dialog | null, path: string): boolean {
  return dialog?.spec.kind === TRUST_DIALOG_KIND && dialog.spec.path === path;
}

/**
 * Open the trust dialog while the folder's state is `ask` (and once, to say
 * why, when the organisation's policy forbids trusting it); close it when
 * someone — here or in another window — has answered.
 */
export function useWorkspaceTrust(
  client: IgniClient,
  connected: boolean,
  projectDir: string | null | undefined,
  windowModel: WindowModel,
  dialog: Dialog | null,
  /** The session the window is bound to. Picking a folder mid-session
   *  writes the folder before the window binds the new session, so the
   *  read the folder change starts goes to the old session and answers
   *  for the old folder; the backend's push for the new one arrives
   *  while the old session is bound and is dropped. Reading again once
   *  the new session is bound is what asks about the new folder (R688). */
  sessionId = "",
): void {
  // The latest dialog, for the push handler registered once per connection.
  const dialogRef = useRef<Dialog | null>(dialog);
  dialogRef.current = dialog;
  // Folders whose policy refusal this window has already explained: said
  // once, not on every reconnect.
  const explained = useRef<Set<string>>(new Set());

  useEffect(() => {
    // Unbound, a read would answer for the backend's boot session.
    if (!connected || !sessionId) return;
    let alive = true;

    /** `read`: the answer for this window's own session, which also
     *  settles a trust dialog left open for another folder. */
    const apply = (status: WorkspaceTrustStatus, read: boolean) => {
      const open = dialogRef.current;
      const refused =
        status.state === "untrusted" &&
        !status.can_trust &&
        !explained.current.has(status.path);
      const stale =
        read &&
        open?.spec.kind === TRUST_DIALOG_KIND &&
        !isTrustDialogFor(open, status.path);
      if (status.state === "ask" || refused) {
        if (refused) explained.current.add(status.path);
        if (open?.spec.kind !== TRUST_DIALOG_KIND || stale) {
          const spec: TrustDialogSpec = { kind: TRUST_DIALOG_KIND, ...status, session: sessionId };
          windowModel.openDialog({ ...spec });
        }
      } else if (open && stale) {
        windowModel.answerDialog(open.id, null);
      } else if (open && isTrustDialogFor(open, status.path)) {
        // The explanation of a policy refusal stays until the person
        // dismisses it. The same refusal read again — a window's first
        // load reads the status twice, once more as its folder arrives —
        // is not an answer, and closing on it took the dialog down
        // within milliseconds of opening it.
        const stillRefused =
          status.state === "untrusted" &&
          !status.can_trust &&
          open.spec.state === "untrusted";
        if (!stillRefused) windowModel.answerDialog(open.id, null);
      }
    };

    void client
      .rpcInSession<unknown>(sessionId, "get_workspace_trust")
      .then((answer) => {
        if (alive && isTrustStatus(answer)) apply(answer, true);
      })
      .catch(() => {
        // A backend without the RPC (older) or a failure: the folder stays
        // untrusted on the backend side, which is the safe direction.
      });
    const off = client.onEvent((message) => {
      const status = trustFromPush(message);
      if (status) apply(status, false);
    });
    return () => {
      alive = false;
      off();
    };
  }, [client, connected, projectDir, sessionId, windowModel]);
}
