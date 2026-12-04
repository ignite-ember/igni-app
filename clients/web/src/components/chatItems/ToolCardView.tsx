/**
 * A tool call: chevron, status dot, name, truncated args, and the result
 * or diff behind the chevron. Top-level tools and a sub-agent's tools
 * inside a team card look the same.
 */

import { memo, useState } from "react";

import { useAttachmentContext } from "../../chat/attachmentContext";
import type { ToolItem, ToolStatus } from "../../chat/chatItem";
import { projectRelative } from "../../chat/editToolCall";
import type { DiffRow } from "../../protocol/messages";
import { ChevronIcon } from "../Icons";
import { useFileViewer } from "../pages/files/viewerContext";

function DiffTable({ rows }: { rows: DiffRow[] }) {
  return (
    <table className="diff-table">
      <tbody>
        {rows.map(([text], i) => (
          <tr key={i} className={text.startsWith("+") ? "add" : text.startsWith("-") ? "del" : ""}>
            <td className="code">{text}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ToolCardView({
  name,
  args,
  status,
  result,
  diffRows,
  agentName,
  onOpenChanges,
}: {
  name: string;
  args: string;
  status: ToolStatus;
  result: string;
  diffRows?: DiffRow[] | null;
  agentName?: string;
  /** Show this call's change in the file viewer; set for a finished edit. */
  onOpenChanges?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const expandable = Boolean(result || diffRows?.length || onOpenChanges);
  const toggle = () => {
    if (!expandable) return;
    if (!open) onOpenChanges?.();
    setOpen(!open);
  };
  return (
    <div className="tool-card">
      <div className="tool-card-header" onClick={toggle}>
        <span className={`tool-chevron ${open ? "open" : ""}`}>
          {expandable ? <ChevronIcon /> : null}
        </span>
        <span className={`tool-status ${status}`} />
        <span className="tool-name">{name}</span>
        <span className="tool-args">{args}</span>
        {status === "rejected" && <span className="tool-rejected-tag">Not run</span>}
        {agentName && (
          <span className="tool-agent-badge" title={`Called by sub-agent ${agentName}`}>
            {agentName}
          </span>
        )}
      </div>
      {open && diffRows?.length ? (
        <div className="tool-card-body">
          <DiffTable rows={diffRows} />
        </div>
      ) : open && result ? (
        <div className="tool-card-body">{result}</div>
      ) : null}
    </div>
  );
}

/** The ``tool`` item's renderer. Opening a finished edit's card shows
 *  its change in the file viewer, among the chat's other changes to the
 *  file. */
export const ToolCard = memo(function ToolCard({ item }: { item: ToolItem }) {
  const viewer = useFileViewer();
  const projectDir = useAttachmentContext()?.projectDir ?? "";
  const edit = item.status === "done" ? item.edit : null;
  const openChanges =
    edit && viewer?.openChanges
      ? () => viewer.openChanges?.(projectRelative(edit.file_path, projectDir), item.id)
      : undefined;
  return (
    <ToolCardView
      name={item.name}
      args={item.args}
      status={item.status}
      result={item.result}
      diffRows={item.diffRows}
      agentName={item.agentName}
      onOpenChanges={openChanges}
    />
  );
});
