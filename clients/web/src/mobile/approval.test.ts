import { describe, expect, it } from "vitest";

import type { HITLDecision } from "../protocol/clientMessages";
import type { HITLRequest } from "../protocol/messages";
import {
  allowEditsFrom,
  diffParts,
  diffSummary,
  FOLD_CHARS,
  FOLD_LINES,
  foldText,
  lineDiff,
  nextUnanswered,
  showAllLabel,
} from "./approval";

function ask(id: string, tool = "Bash"): HITLRequest {
  return {
    type: "hitl_request",
    requirement_id: id,
    tool_name: tool,
    friendly_name: tool,
    tool_args: {},
    details: "",
    agent_path: [],
  };
}

const lines = (k: number, from = 1) => Array.from({ length: k }, (_, i) => `line ${i + from}`).join("\n");

describe("foldText", () => {
  it("leaves a short value whole", () => {
    expect(foldText("ls -la")).toEqual({ head: "ls -la", folded: false, lines: 1 });
  });

  it("shows the first lines of a long value and counts them all", () => {
    const fold = foldText(lines(200));
    expect(fold.folded).toBe(true);
    expect(fold.lines).toBe(200);
    expect(fold.head.split("\n")).toHaveLength(FOLD_LINES);
    expect(showAllLabel(fold)).toBe("Show all 200 lines");
  });

  it("does not count a file's last line break as a line", () => {
    expect(foldText(`${lines(200)}\n`).lines).toBe(200);
  });

  it("folds one very long line by its characters", () => {
    const fold = foldText("x".repeat(FOLD_CHARS * 2));
    expect(fold.folded).toBe(true);
    expect(fold.head).toHaveLength(FOLD_CHARS + 1);
    expect(fold.head.endsWith("…")).toBe(true);
    expect(showAllLabel(fold)).toBe("Show all");
  });
});

describe("nextUnanswered", () => {
  const batch = [ask("a"), ask("b"), ask("c")];
  const said = (id: string): HITLDecision => ({ requirement_id: id, action: "confirm", choice: "once" });

  it("steps to the next ask", () => {
    expect(nextUnanswered(batch, 0, [said("a")])).toBe(1);
  });

  it("skips asks already answered ahead of the one on screen", () => {
    expect(nextUnanswered(batch, 0, [said("a"), said("b")])).toBe(2);
  });

  it("is -1 once every ask has an answer", () => {
    expect(nextUnanswered(batch, 2, [said("a"), said("b"), said("c")])).toBe(-1);
  });
});

describe("allowEditsFrom", () => {
  it("allows this edit, switching to accepting edits, and the later edits only", () => {
    const batch = [ask("a", "Edit"), ask("b", "Bash"), ask("c", "Write")];
    const isEdit = (t: string) => t === "Edit" || t === "Write";
    expect(allowEditsFrom(batch, 0, isEdit)).toEqual([
      { requirement_id: "a", action: "confirm", choice: "once", set_permission_mode: "acceptEdits" },
      { requirement_id: "c", action: "confirm", choice: "once" },
    ]);
  });

  it("leaves a later edit only the phone may allow for the person, so the batch isn't refused", () => {
    const signing = { ...ask("c", "Write"), tier: 3, signed_from_tier: 3 };
    const batch = [ask("a", "Edit"), { ...ask("b", "Write"), tier: 2, signed_from_tier: 3 }, signing];
    const isEdit = (t: string) => t === "Edit" || t === "Write";
    expect(allowEditsFrom(batch, 0, isEdit).map((d) => d.requirement_id)).toEqual(["a", "b"]);
  });
});

describe("lineDiff", () => {
  it("keeps the lines both share and marks those taken out and put in", () => {
    expect(lineDiff("a\nb\nc", "a\nB\nc")).toEqual([
      { kind: "same", text: "a" },
      { kind: "del", text: "b" },
      { kind: "add", text: "B" },
      { kind: "same", text: "c" },
    ]);
  });

  it("reads an empty side as no lines", () => {
    expect(lineDiff("", "new")).toEqual([{ kind: "add", text: "new" }]);
    expect(lineDiff("old", "")).toEqual([{ kind: "del", text: "old" }]);
  });

  it("handles a 200-line change", () => {
    const before = lines(200);
    const after = before.replace("line 100\n", "line one hundred\n");
    const diff = lineDiff(before, after);
    expect(diff.filter((l) => l.kind === "same")).toHaveLength(199);
    expect(diff.filter((l) => l.kind !== "same").map((l) => l.text)).toEqual(["line 100", "line one hundred"]);
  });
});

describe("diffParts", () => {
  it("keeps three unchanged lines around a change and folds the runs beyond", () => {
    const before = lines(200);
    const parts = diffParts(lineDiff(before, before.replace("line 100\n", "line one hundred\n")));
    expect(parts.map((p) => [p.kind, p.lines.length])).toEqual([
      ["gap", 96],
      ["lines", 8],
      ["gap", 97],
    ]);
  });

  it("shows a run of one or two unchanged lines rather than folding it", () => {
    const parts = diffParts(lineDiff(lines(9), lines(9).replace("line 1\n", "one\n").replace("line 9", "nine")));
    expect(parts).toHaveLength(1);
    expect(parts[0]?.kind).toBe("lines");
  });

  it("shows everything when nothing changed", () => {
    const parts = diffParts(lineDiff(lines(20), lines(20)));
    expect(parts.map((p) => p.kind)).toEqual(["lines"]);
  });
});

describe("diffSummary", () => {
  it("says how many lines go out and come in", () => {
    expect(diffSummary(lineDiff("a\nb", "a\nB\nC"))).toBe("1 line out, 2 in");
    expect(diffSummary(lineDiff("", "a\nb"))).toBe("2 lines in");
    expect(diffSummary(lineDiff("a", "a"))).toBe("");
  });
});
