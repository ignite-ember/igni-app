/**
 * "Changes in this chat" for one file: what the conversation's edit,
 * write and notebook calls did to it, in order, read from each call's
 * ``edit`` field.
 *
 * The file as it is now is the last version; the edits are undone from
 * it, newest first, to find the version before the chat touched it, and
 * then done again to check the round trip. When that holds, the result
 * is one diff of the whole file. A write ends the walk back: what the
 * file held before it is not known, so the file shows as all added.
 * When an edit cannot be found in the file (it changed since, a value
 * was cut at the size cap, a deletion leaves nothing to find) — or the
 * file is a notebook, whose changes are by cell — each change is shown
 * on its own, labelled by its step.
 */

import type { ToolEdit } from "../protocol/messages";
import type { ChatItem } from "./chatItem";
import { projectRelative } from "./editToolCall";
import { LineDiff, type DiffLine } from "./lineDiff";

export interface FileChangeStep {
  /** 1-based, in the order the chat made the changes. */
  step: number;
  /** The tool card the change came from. */
  itemId: number;
  edit: ToolEdit;
}

/** A diff line, marked when the change opened from made it. */
export interface ChangeLine extends DiffLine {
  focused: boolean;
}

/** One change, shown on its own. */
export interface ChangeHunk {
  step: number;
  itemId: number;
  title: string;
  lines: ChangeLine[];
  /** What the hunk cannot show, in words; empty when nothing. */
  note: string;
  focused: boolean;
}

export interface FileChangesView {
  /** ``applied``: one diff of the whole file. ``steps``: each change on its own. */
  mode: "applied" | "steps";
  lines: ChangeLine[];
  hunks: ChangeHunk[];
  notes: string[];
}

export const UNKNOWN_PREVIOUS_NOTE =
  "The version before this chat wrote the file isn't known, so the whole file shows as added.";
export const STEPS_NOTE =
  "These changes could not be placed in the file as it is now, so each is shown on its own, in order.";
export const NOTEBOOK_NOTE = "A notebook is changed cell by cell, so each change is shown on its own.";
export const CUT_NOTE = "A value was cut at the size limit, so this change is incomplete.";

/** ``path`` as a key: project-relative, without a leading ``./``. */
function keyOf(path: string, projectDir: string): string {
  return projectRelative(path, projectDir).replace(/^\.\//, "");
}

/** ``text`` with ``needle`` replaced once, where it occurs exactly once; ``null`` otherwise. */
function replaceUnique(text: string, needle: string, by: string): string | null {
  if (!needle) return null;
  const at = text.indexOf(needle);
  if (at < 0 || text.indexOf(needle, at + 1) >= 0) return null;
  return text.slice(0, at) + by + text.slice(at + needle.length);
}

function replaceAll(text: string, needle: string, by: string): string | null {
  if (!needle || !text.includes(needle)) return null;
  return text.split(needle).join(by);
}

export class FileChangeHistory {
  private constructor(readonly steps: readonly FileChangeStep[]) {}

  /** The changes the chat's finished calls made to ``path``. A failed,
   *  rejected or still running call changed nothing. */
  static of(items: readonly ChatItem[], path: string, projectDir = ""): FileChangeHistory {
    const key = keyOf(path, projectDir);
    const steps: FileChangeStep[] = [];
    for (const it of items) {
      if (it.kind !== "tool" || it.status !== "done" || !it.edit) continue;
      if (keyOf(it.edit.file_path, projectDir) !== key) continue;
      steps.push({ step: steps.length + 1, itemId: it.id, edit: it.edit });
    }
    return new FileChangeHistory(steps);
  }

  get isEmpty(): boolean {
    return this.steps.length === 0;
  }

  /** The view of the changes against ``current`` (the file as it is
   *  now; ``null`` when it could not be read), with the change of the
   *  card ``focusItemId`` marked. */
  view(current: string | null, focusItemId: number | null = null): FileChangesView {
    if (this.steps.some((s) => s.edit.kind === "notebook")) return this.stepsView(focusItemId, NOTEBOOK_NOTE);
    const placed = this.versions(current);
    if (!placed) return this.stepsView(focusItemId, STEPS_NOTE);
    const { versions, steps } = placed;
    const first = versions[0];
    const last = versions[versions.length - 1] ?? "";
    const focus = FileChangeHistory.focusedLines(steps, versions, focusItemId);
    const lines = LineDiff.between(first, last).map((line) => ({ ...line, focused: focus(line) }));
    return { mode: "applied", lines, hunks: [], notes: first === null ? [UNKNOWN_PREVIOUS_NOTE] : [] };
  }

  /**
   * The steps that make the file as it is now, and the file before each
   * of them and after the last: ``versions[k]`` is the file before
   * ``steps[k]``, ``null`` where it is not known (before a write). Steps
   * before the last write are left out: the write replaced what they
   * did. ``null`` when the steps cannot be placed.
   */
  private versions(current: string | null): { steps: FileChangeStep[]; versions: (string | null)[] } | null {
    if (this.steps.some((s) => s.edit.truncated)) return null;
    const start = current === null ? this.forwardStart() : this.walkBack(current);
    if (!start) return null;
    const steps = this.steps.slice(start.from);
    const versions: (string | null)[] = [start.doc];
    let doc = start.doc;
    for (const { edit } of steps) {
      const next = FileChangeHistory.apply(doc, edit);
      if (next === null) return null;
      versions.push(next);
      doc = next;
    }
    if (current !== null && doc !== current) return null;
    return { steps, versions };
  }

  /** Where the forward pass starts, undoing each change from the current
   *  file: the file before the first step, or — at a write — an unknown
   *  file before that write (the pass then checks the write holds). ``null``
   *  when a change cannot be undone. */
  private walkBack(current: string): { from: number; doc: string | null } | null {
    let doc = current;
    for (let i = this.steps.length - 1; i >= 0; i--) {
      const edit = this.steps[i].edit;
      if (edit.kind === "write") return { from: i, doc: null };
      const undone = FileChangeHistory.undo(doc, edit);
      if (undone === null) return null;
      doc = undone;
    }
    return { from: 0, doc };
  }

  /** Without the current file, the only known start is the last write. */
  private forwardStart(): { from: number; doc: string | null } | null {
    for (let i = this.steps.length - 1; i >= 0; i--) {
      if (this.steps[i].edit.kind === "write") return { from: i, doc: null };
    }
    return null;
  }

  /** ``doc`` after ``edit``; ``null`` when it cannot be done to it. A
   *  write needs no ``doc``. */
  private static apply(doc: string | null, edit: ToolEdit): string | null {
    if (edit.kind === "write") return edit.content ?? "";
    if (doc === null) return null;
    const from = edit.old_string ?? "";
    const to = edit.new_string ?? "";
    return edit.replace_all ? replaceAll(doc, from, to) : replaceUnique(doc, from, to);
  }

  /** ``doc`` before ``edit``: its new text put back to the old. */
  private static undo(doc: string, edit: ToolEdit): string | null {
    const from = edit.old_string ?? "";
    const to = edit.new_string ?? "";
    return edit.replace_all ? replaceAll(doc, to, from) : replaceUnique(doc, to, from);
  }

  /** Whether a line of the whole diff is one the focused step added or removed. */
  private static focusedLines(
    steps: readonly FileChangeStep[],
    versions: (string | null)[],
    focusItemId: number | null,
  ): (line: DiffLine) => boolean {
    const k = steps.findIndex((s) => s.itemId === focusItemId);
    if (k < 0) return () => false;
    const own = LineDiff.between(versions[k], versions[k + 1] ?? "");
    const added = new Set(own.filter((l) => l.kind === "add").map((l) => l.text));
    const removed = new Set(own.filter((l) => l.kind === "del").map((l) => l.text));
    return (line) => (line.kind === "add" && added.has(line.text)) || (line.kind === "del" && removed.has(line.text));
  }

  private stepsView(focusItemId: number | null, note: string): FileChangesView {
    return {
      mode: "steps",
      lines: [],
      hunks: this.steps.map((s) => FileChangeHistory.hunk(s, s.itemId === focusItemId)),
      notes: [note],
    };
  }

  private static hunk(step: FileChangeStep, focused: boolean): ChangeHunk {
    const { edit } = step;
    const mark = (lines: DiffLine[]): ChangeLine[] => lines.map((l) => ({ ...l, focused }));
    const cut = edit.truncated ? CUT_NOTE : "";
    const base = { step: step.step, itemId: step.itemId, focused };
    if (edit.kind === "edit") {
      const title = `Step ${step.step} · Edit${edit.replace_all ? " (every occurrence)" : ""}`;
      return { ...base, title, lines: mark(LineDiff.between(edit.old_string ?? "", edit.new_string ?? "")), note: cut };
    }
    if (edit.kind === "write") {
      const note = [UNKNOWN_PREVIOUS_NOTE, cut].filter(Boolean).join(" ");
      return { ...base, title: `Step ${step.step} · Wrote the file`, lines: mark(LineDiff.between(null, edit.content ?? "")), note };
    }
    return { ...base, ...FileChangeHistory.cellHunk(step, focused), note: [FileChangeHistory.cellNote(edit), cut].filter(Boolean).join(" ") };
  }

  private static cellHunk(step: FileChangeStep, focused: boolean): { title: string; lines: ChangeLine[] } {
    const { edit } = step;
    const cell = edit.cell_index === null || edit.cell_index === undefined ? "a cell" : `cell ${edit.cell_index}`;
    const what =
      edit.notebook_op === "add_cell"
        ? `Added ${cell}${edit.cell_type ? ` (${edit.cell_type})` : ""}`
        : edit.notebook_op === "remove_cell"
          ? `Removed ${cell}`
          : `Changed ${cell}`;
    const lines = edit.notebook_op === "remove_cell" ? [] : LineDiff.between(null, edit.content ?? "");
    return { title: `Step ${step.step} · ${what}`, lines: lines.map((l) => ({ ...l, focused })) };
  }

  private static cellNote(edit: ToolEdit): string {
    if (edit.notebook_op === "edit_cell") return "The cell's previous source isn't known.";
    if (edit.notebook_op === "remove_cell") return "What the cell held isn't known.";
    return "";
  }
}
