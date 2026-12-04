/**
 * The file a finished edit tool call changed, read from what the wire
 * carries for it.
 *
 * ``tool_started`` carries no structured arguments, only igni-core's
 * one-line summary of them (``AgnoToolEventFormatter.args_summary``
 * live, ``AssistantContentRestorer.format_tool_args`` from history):
 * ``key=value`` pairs, comma-separated live and space-separated from
 * history, each value cut to 30 (live) or 80 (history) characters with
 * ``...``. The path is the value under its argument's name, and is not
 * always first: ``save_file`` is ``contents=…, file_name=…``. A path
 * cut short is completed from the result, which names it whole:
 * ``Successfully edited <path>`` (``core/tools/edit.py``), or the bare
 * file name ``save_file`` returns (Agno's ``FileTools``).
 */

import type { ToolItem } from "./chatItem";

/** The argument names a path is passed under, in the order looked for. */
const PATH_KEYS = ["file_path", "file_name", "notebook_path", "path"] as const;

/** The marker igni-core leaves on a value it cut short. */
const CUT = "...";

/** What ``core/tools/edit.py`` answers on success, the path last. */
const SUCCESS_LINES = [
  /^Successfully (?:edited|created) (.+)$/,
  /^Successfully replaced \d+ occurrence\(s\) in (.+)$/,
];

/** An argument value as the summary gives it. */
interface SummaryValue {
  text: string;
  /** igni-core cut the value short. */
  cut: boolean;
}

export class EditToolCall {
  constructor(private readonly tool: ToolItem) {}

  /** The changed file, as the call named it; ``""`` when it cannot be told.
   *  The call's ``edit`` names it whole; without one (an older backend)
   *  it is read from the summary and the result. */
  path(): string {
    if (this.tool.edit?.file_path) return this.tool.edit.file_path;
    const named = this.namedPath();
    if (named && !named.cut) return named.text;
    if (named) {
      const prefix = named.text.slice(0, -CUT.length);
      const answered = this.answeredPath(true);
      return answered.includes(prefix) ? answered : "";
    }
    return this.answeredPath(false) || this.leadingWord();
  }

  /** The value under the first path argument the summary has. */
  private namedPath(): SummaryValue | null {
    const args = this.tool.args;
    for (const key of PATH_KEYS) {
      const m = new RegExp(`(?:^|[\\s,])${key}=`).exec(args);
      if (!m) continue;
      const rest = args.slice(m.index + m[0].length);
      const next = /,?\s+[A-Za-z_][\w]*=/.exec(rest);
      const text = (next ? rest.slice(0, next.index) : rest).trim();
      if (!text) continue;
      return { text, cut: text.endsWith(CUT) };
    }
    return null;
  }

  /** The path the result names: a success line's, or, with ``bare``, a
   *  lone line that looks like one (``save_file`` answers its file name). */
  private answeredPath(bare: boolean): string {
    const line = this.tool.result.trim();
    if (!line || line.includes("\n")) return "";
    for (const pattern of SUCCESS_LINES) {
      const m = pattern.exec(line);
      if (m) return m[1].trim();
    }
    return bare ? line : "";
  }

  /** The summary's first word, for a tool whose summary is its path. */
  private leadingWord(): string {
    const word = this.tool.args.trim().split(/\s+/)[0] ?? "";
    return word.includes("=") ? "" : word;
  }
}

/** ``path`` relative to ``projectDir`` when it lies inside it, else as given. */
export function projectRelative(path: string, projectDir: string): string {
  const root = projectDir.replace(/[\\/]+$/, "");
  if (!root || !path.startsWith(root)) return path;
  const sep = path[root.length];
  const inside = path.slice(root.length + 1);
  return (sep === "/" || sep === "\\") && inside ? inside : path;
}
