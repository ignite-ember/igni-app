/**
 * "Changes in this chat" for one file, built from the chat's ``edit``
 * fields: done in order against the first known version, each change on
 * its own where they cannot be placed, and a write over an unknown file
 * shown as all added.
 */
import { describe, expect, it } from "vitest";

import type { ToolEdit } from "../protocol/messages";
import type { ChatItem, ToolItem, ToolStatus } from "./chatItem";
import {
  CUT_NOTE,
  FileChangeHistory,
  NOTEBOOK_NOTE,
  STEPS_NOTE,
  UNKNOWN_PREVIOUS_NOTE,
  type ChangeLine,
} from "./fileChanges";
import { LineDiff } from "./lineDiff";

let nextId = 1;
const card = (edit: ToolEdit, status: ToolStatus = "done"): ToolItem => ({
  kind: "tool",
  id: nextId++,
  runId: "r1",
  name: "Edit",
  args: "",
  status,
  result: "",
  isError: false,
  diffRows: null,
  edit,
});
const edit = (file_path: string, old_string: string, new_string: string, replace_all = false): ToolEdit => ({
  kind: "edit",
  file_path,
  old_string,
  new_string,
  replace_all,
});
const write = (file_path: string, content: string): ToolEdit => ({ kind: "write", file_path, content });

const shown = (lines: readonly ChangeLine[]) =>
  lines.map((l) => `${l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}${l.text}`);

describe("the changes the chat made to a file", () => {
  it("are the finished calls to that file, in order", () => {
    const a = card(edit("a.py", "x", "y"));
    const failed = card(edit("a.py", "y", "z"), "error");
    const rejected = card(edit("a.py", "y", "z"), "rejected");
    const running = card(edit("a.py", "y", "z"), "running");
    const other = card(edit("b.py", "x", "y"));
    const b = card(write("a.py", "y\n"));
    const items: ChatItem[] = [a, failed, rejected, running, other, b, { kind: "info", id: 99, text: "x" }];
    const history = FileChangeHistory.of(items, "a.py");
    expect(history.steps.map((s) => [s.step, s.itemId])).toEqual([
      [1, a.id],
      [2, b.id],
    ]);
  });

  it("match a path given absolute or relative to the project", () => {
    const a = card(edit("/proj/src/a.py", "x", "y"));
    const b = card(edit("./src/a.py", "y", "z"));
    expect(FileChangeHistory.of([a, b], "src/a.py", "/proj").steps).toHaveLength(2);
    expect(FileChangeHistory.of([a, b], "/proj/src/a.py", "/proj").steps).toHaveLength(2);
  });

  it("are empty for a file the chat did not touch", () => {
    expect(FileChangeHistory.of([card(edit("a.py", "x", "y"))], "b.py").isEmpty).toBe(true);
  });
});

describe("the view of the changes", () => {
  it("does each edit in order against the version before the chat, as one diff", () => {
    const first = card(edit("a.py", "two", "TWO"));
    const second = card(edit("a.py", "four\n", "four\nfive\n"));
    const current = "one\nTWO\nthree\nfour\nfive\n";
    const view = FileChangeHistory.of([first, second], "a.py").view(current);
    expect(view.mode).toBe("applied");
    expect(view.notes).toEqual([]);
    expect(shown(view.lines)).toEqual([" one", "-two", "+TWO", " three", " four", "+five"]);
    expect(view.lines.find((l) => l.text === "five")).toMatchObject({ oldNo: null, newNo: 5 });
    expect(view.lines.find((l) => l.text === "two")).toMatchObject({ oldNo: 2, newNo: null });
  });

  it("marks the lines of the change it was opened from, and only those", () => {
    const first = card(edit("a.py", "two", "TWO"));
    const second = card(edit("a.py", "four\n", "four\nfive\n"));
    const current = "one\nTWO\nthree\nfour\nfive\n";
    const history = FileChangeHistory.of([first, second], "a.py");
    const focused = (id: number) => shown(history.view(current, id).lines.filter((l) => l.focused));
    expect(focused(first.id)).toEqual(["-two", "+TWO"]);
    expect(focused(second.id)).toEqual(["+five"]);
    expect(focused(12345)).toEqual([]);
  });

  it("undoes a replace-all edit everywhere", () => {
    const all = card(edit("a.py", "foo", "bar", true));
    const view = FileChangeHistory.of([all], "a.py").view("bar\nx\nbar\n");
    expect(view.mode).toBe("applied");
    expect(shown(view.lines)).toEqual(["-foo", "+bar", " x", "-foo", "+bar"]);
  });

  it("shows each change on its own, labelled by step, when an edit cannot be found in the file", () => {
    const first = card(edit("a.py", "two", "TWO"));
    const second = card(edit("a.py", "three", "THREE"));
    const view = FileChangeHistory.of([first, second], "a.py").view("the file changed since\n", second.id);
    expect(view.mode).toBe("steps");
    expect(view.notes).toEqual([STEPS_NOTE]);
    expect(view.hunks.map((h) => h.title)).toEqual(["Step 1 · Edit", "Step 2 · Edit"]);
    expect(shown(view.hunks[0].lines)).toEqual(["-two", "+TWO"]);
    expect(view.hunks.map((h) => h.focused)).toEqual([false, true]);
    expect(view.hunks[1].lines.every((l) => l.focused)).toBe(true);
  });

  it("cannot place an edit whose new text occurs more than once, so shows the steps", () => {
    const view = FileChangeHistory.of([card(edit("a.py", "a", "b"))], "a.py").view("b\nb\n");
    expect(view.mode).toBe("steps");
  });

  it("cannot place a deletion, which leaves nothing to find", () => {
    const view = FileChangeHistory.of([card(edit("a.py", "gone\n", ""))], "a.py").view("kept\n");
    expect(view.mode).toBe("steps");
    expect(shown(view.hunks[0].lines)).toEqual(["-gone"]);
  });

  it("shows a write whose previous contents are unknown as all added, and says so", () => {
    const view = FileChangeHistory.of([card(write("a.py", "one\ntwo\n"))], "a.py").view("one\ntwo\n");
    expect(view.mode).toBe("applied");
    expect(shown(view.lines)).toEqual(["+one", "+two"]);
    expect(view.notes).toEqual([UNKNOWN_PREVIOUS_NOTE]);
  });

  it("starts from the last write: the edits before it were replaced by it", () => {
    const early = card(edit("a.py", "x", "y"));
    const wrote = card(write("a.py", "one\ntwo\n"));
    const later = card(edit("a.py", "two", "TWO"));
    const view = FileChangeHistory.of([early, wrote, later], "a.py").view("one\nTWO\n", later.id);
    expect(view.mode).toBe("applied");
    expect(shown(view.lines)).toEqual(["+one", "+TWO"]);
    expect(view.lines.filter((l) => l.focused).map((l) => l.text)).toEqual(["TWO"]);
  });

  it("shows the steps when the file no longer holds what the write wrote", () => {
    const view = FileChangeHistory.of([card(write("a.py", "one\n"))], "a.py").view("two\n");
    expect(view.mode).toBe("steps");
    expect(view.hunks[0]).toMatchObject({ title: "Step 1 · Wrote the file", note: UNKNOWN_PREVIOUS_NOTE });
  });

  it("without the current file, starts from a write and does the edits after it", () => {
    const wrote = card(write("a.py", "one\ntwo\n"));
    const later = card(edit("a.py", "two", "TWO"));
    const view = FileChangeHistory.of([wrote, later], "a.py").view(null);
    expect(view.mode).toBe("applied");
    expect(shown(view.lines)).toEqual(["+one", "+TWO"]);
  });

  it("without the current file or a write, shows the steps", () => {
    const view = FileChangeHistory.of([card(edit("a.py", "x", "y"))], "a.py").view(null);
    expect(view.mode).toBe("steps");
  });

  it("does not place a change cut at the size limit, and says it is incomplete", () => {
    const cut = card({ ...edit("a.py", "x", "y"), truncated: true });
    const view = FileChangeHistory.of([cut], "a.py").view("y\n");
    expect(view.mode).toBe("steps");
    expect(view.hunks[0].note).toBe(CUT_NOTE);
  });

  it("labels a replace-all step as such", () => {
    const view = FileChangeHistory.of([card(edit("a.py", "x", "y", true))], "a.py").view(null);
    expect(view.hunks[0].title).toBe("Step 1 · Edit (every occurrence)");
  });

  it("shows a notebook's changes cell by cell", () => {
    const nb = (op: "edit_cell" | "add_cell" | "remove_cell", content: string | null): ToolEdit => ({
      kind: "notebook",
      file_path: "n.ipynb",
      notebook_op: op,
      cell_index: 2,
      cell_type: op === "add_cell" ? "markdown" : null,
      content,
    });
    const items = [card(nb("edit_cell", "x = 1")), card(nb("add_cell", "# h")), card(nb("remove_cell", null))];
    const view = FileChangeHistory.of(items, "n.ipynb").view("{}", items[1].id);
    expect(view.mode).toBe("steps");
    expect(view.notes).toEqual([NOTEBOOK_NOTE]);
    expect(view.hunks.map((h) => h.title)).toEqual([
      "Step 1 · Changed cell 2",
      "Step 2 · Added cell 2 (markdown)",
      "Step 3 · Removed cell 2",
    ]);
    expect(shown(view.hunks[0].lines)).toEqual(["+x = 1"]);
    expect(view.hunks[0].note).toBe("The cell's previous source isn't known.");
    expect(view.hunks[2].lines).toEqual([]);
    expect(view.hunks[2].note).toBe("What the cell held isn't known.");
    expect(view.hunks.map((h) => h.focused)).toEqual([false, true, false]);
    expect(view.hunks[1].lines.every((l) => l.focused)).toBe(true);
  });
});

describe("LineDiff", () => {
  it("keeps the whole file, with the changes inline", () => {
    expect(shown(LineDiff.between("a\nb\nc\n", "a\nB\nc\n").map((l) => ({ ...l, focused: false })))).toEqual([
      " a",
      "-b",
      "+B",
      " c",
    ]);
  });

  it("shows every line as added when the older text is unknown", () => {
    expect(LineDiff.between(null, "a\nb").map((l) => l.kind)).toEqual(["add", "add"]);
  });

  it("aligns moved and repeated lines by the longest common run", () => {
    const kinds = LineDiff.between("x\na\nb\nc\ny\n", "x\nb\nc\nd\ny\n").map((l) => `${l.kind}:${l.text}`);
    expect(kinds).toEqual(["context:x", "del:a", "context:b", "context:c", "add:d", "context:y"]);
  });

  it("numbers lines in both texts", () => {
    const lines = LineDiff.between("a\nb\n", "a\nc\nb\n");
    expect(lines.map((l) => [l.oldNo, l.newNo])).toEqual([
      [1, 1],
      [null, 2],
      [2, 3],
    ]);
  });

  it("treats a final newline as the end of the last line", () => {
    expect(LineDiff.lines("a\nb\n")).toEqual(["a", "b"]);
    expect(LineDiff.lines("")).toEqual([]);
  });
});
