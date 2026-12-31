/**
 * "Trust this folder?" — igni's own dialog (`ui.dialog`, kind
 * `workspace_trust`). See `workspaceTrust/model.ts`.
 *
 * Trust / Don't trust / This time only. When the organisation's policy
 * does not allow this folder to be trusted, it says why and offers only
 * OK. Dismissing it (Escape, the backdrop, OK) answers nothing: the folder
 * keeps running untrusted, and the dialog comes back next time.
 *
 * The answer goes to the session the dialog asked about (`session`), not
 * whichever one the window is bound to by the time the person answers.
 */

import { useEffect, useState } from "react";

import { ClickShield } from "../lib/clickShield";
import type { IgniClient } from "../protocol/client";
import { isMobileApp, PhoneTrustBody } from "../mobile";
import type { TrustAnswer, WorkspaceTrustStatus } from "../workspaceTrust/model";
import { Button } from "./page/Button";

export function WorkspaceTrustDialog({
  client,
  status,
  session = "",
  onClose,
}: {
  client: Pick<IgniClient, "rpc" | "rpcInSession">;
  status: WorkspaceTrustStatus;
  /** The session whose folder it asks about; empty for the bound one. */
  session?: string;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || busy) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, busy]);

  const answer = async (decision: TrustAnswer) => {
    setBusy(true);
    setError(null);
    try {
      if (session) await client.rpcInSession(session, "set_workspace_trust", { decision });
      else await client.rpc("set_workspace_trust", { decision });
      // A second press on the button must not reach what lies beneath it.
      ClickShield.raise();
      onClose();
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div
      className="update-prompt-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="update-prompt workspace-trust"
        role="dialog"
        aria-modal="true"
        aria-labelledby="workspace-trust-title"
      >
        <div className="update-prompt-title" id="workspace-trust-title">
          Trust this folder?
        </div>
        {isMobileApp() ? (
          <PhoneTrustBody status={status} />
        ) : (
          <>
            <div className="update-prompt-body">
              It can run code: tools, hooks, workflows, language servers… Until
              you trust it, igni leaves off its {status.gated}.
            </div>
            <div className="update-prompt-body">
              <div>
                Folder: <code>{status.path}</code>
              </div>
              <div>
                Git remote: <code>{status.remote ?? "none"}</code>
              </div>
            </div>
          </>
        )}
        {!status.can_trust && (
          <div className="update-prompt-body" role="note">
            {status.reason}
          </div>
        )}
        {error && <div className="update-prompt-error">{error}</div>}
        <div className="update-prompt-actions">
          {status.can_trust ? (
            <>
              <Button
                disabled={busy}
                onClick={() => void answer("distrust")}
              >
                Don't trust
              </Button>
              <Button
                disabled={busy}
                onClick={() => void answer("once")}
              >
                This time only
              </Button>
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => void answer("trust")}
              >
                Trust
              </Button>
            </>
          ) : (
            <Button variant="primary" onClick={onClose}>
              OK
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
