/**
 * What "Trust this folder?" says on a phone: an alert's two lines, then
 * the folder by its name, with its path and git remote under it. The
 * desktop's dialog (`WorkspaceTrustDialog`) lists all that is left off.
 */

import type { WorkspaceTrustStatus } from "../workspaceTrust/model";

/** A path or an address that breaks after its slashes, not inside a
 *  name, unless one name alone is wider than the line. */
function Slashed({ text }: { text: string }) {
  const parts = text.match(/[^/]*\/+|[^/]+$/g) ?? [text];
  return (
    <code>
      {parts.map((part, i) => (
        <span key={i}>{part}</span>
      ))}
    </code>
  );
}

export function PhoneTrustBody({ status }: { status: Pick<WorkspaceTrustStatus, "path" | "remote"> }) {
  const name = status.path.split("/").filter(Boolean).pop() ?? status.path;
  return (
    <>
      <div className="update-prompt-body">
        Its tools, hooks and settings can run code. Until you trust it, igni leaves them off.
      </div>
      <div className="update-prompt-body phone-trust-folder">
        <strong>{name}</strong>
        <Slashed text={status.path} />
        {status.remote && <Slashed text={status.remote} />}
      </div>
    </>
  );
}
