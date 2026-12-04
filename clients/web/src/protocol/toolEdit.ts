/**
 * Reads an edit tool call's ``edit`` field — on ``tool_started`` live and
 * on a history tool turn — into a typed {@link ToolEdit}, or ``null``
 * when there is none or it names no file.
 */

import type { ToolEdit } from "./messages";
import { WirePayload } from "./wirePayload";

const KINDS = ["edit", "write", "notebook"] as const;
const NOTEBOOK_OPS = ["edit_cell", "add_cell", "remove_cell"] as const;

export function parseToolEdit(raw: unknown): ToolEdit | null {
  if (!WirePayload.isRecord(raw)) return null;
  const p = new WirePayload(raw);
  const filePath = p.string("file_path");
  const kind = KINDS.find((k) => k === p.value("kind"));
  if (!filePath || !kind) return null;
  const op = NOTEBOOK_OPS.find((o) => o === p.value("notebook_op"));
  return {
    kind,
    file_path: filePath,
    old_string: p.optionalString("old_string") ?? null,
    new_string: p.optionalString("new_string") ?? null,
    replace_all: p.flag("replace_all"),
    content: p.optionalString("content") ?? null,
    notebook_op: op ?? null,
    cell_index: p.optionalNumber("cell_index") ?? null,
    cell_type: p.optionalString("cell_type") ?? null,
    truncated: p.flag("truncated"),
  };
}
