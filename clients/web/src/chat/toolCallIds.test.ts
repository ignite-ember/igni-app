/**
 * A tool result finds its card by the call id it names: parallel calls
 * reported out of order, a result for a call begun before a reload, and
 * an older backend's frames without ids, which keep the order rule.
 */
import { beforeEach, describe, expect, it } from "vitest";

import type { ServerMessage, ToolCompleted, ToolError, ToolStarted } from "../protocol/messages";
import type { ChatItem, ToolItem } from "./chatItem";
import { ChatItemFactory } from "./chatItemFactory";
import { ChatItemIds } from "./chatItemIds";
import { ChatTranscript } from "./chatTranscript";

let factory: ChatItemFactory;
beforeEach(() => {
  factory = new ChatItemFactory(new ChatItemIds());
});

const started = (id: string | undefined, args: string, extra: Partial<ToolStarted> = {}): ServerMessage => ({
  type: "tool_started",
  tool_name: "run_shell_command",
  friendly_name: "Bash",
  args_summary: args,
  run_id: "r1",
  ...(id ? { tool_call_id: id } : {}),
  ...extra,
});
const completed = (id: string | undefined, result: string, extra: Partial<ToolCompleted> = {}): ServerMessage => ({
  type: "tool_completed",
  summary: result,
  full_result: result,
  run_id: "r1",
  has_markup: false,
  diff_rows: null,
  is_error: false,
  ...(id ? { tool_call_id: id, tool_name: "run_shell_command" } : {}),
  ...extra,
});
const failed = (id: string, error: string): ServerMessage =>
  ({ type: "tool_error", error, run_id: "r1", tool_call_id: id, tool_name: "run_shell_command" }) satisfies ToolError;

function play(events: ServerMessage[], items: ChatItem[] = []): ToolItem[] {
  const t = events.reduce((acc, e) => acc.applyServerMessage(e), new ChatTranscript(items, factory));
  return t.items.filter((i): i is ToolItem => i.kind === "tool");
}

describe("a result names its call", () => {
  it("parallel calls completed out of order land on their own cards", () => {
    const tools = play([started("a", "sleep 5"), started("b", "ls"), completed("b", "files"), completed("a", "slept")]);
    expect(tools.map((t) => [t.args, t.status, t.result])).toEqual([
      ["sleep 5", "done", "slept"],
      ["ls", "done", "files"],
    ]);
  });

  it("the order rule alone would have put the first result on the first card", () => {
    const tools = play([started(undefined, "sleep 5"), started(undefined, "ls"), completed(undefined, "files")]);
    expect(tools.map((t) => t.result)).toEqual(["files", ""]);
  });

  it("a card keeps the call id and the tool's own name", () => {
    const [tool] = play([started("a", "ls")]);
    expect(tool).toMatchObject({ toolCallId: "a", toolName: "run_shell_command", name: "Bash" });
  });

  it("a result for a call begun before a reload gets a card named for its tool", () => {
    const tools = play([completed("old", "the output")]);
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({
      name: "run_shell_command",
      toolCallId: "old",
      status: "done",
      result: "the output",
      runId: "r1",
    });
  });

  it("a pre-reload result does not take a running card of another call", () => {
    const tools = play([started("new", "ls"), completed("old", "earlier")]);
    expect(tools.map((t) => [t.toolCallId, t.status, t.result])).toEqual([
      ["new", "running", ""],
      ["old", "done", "earlier"],
    ]);
  });

  it("a result with an id closes a card started without one (an older start)", () => {
    const tools = play([started(undefined, "ls"), started(undefined, "pwd"), completed("x", "out")]);
    expect(tools.map((t) => [t.args, t.status])).toEqual([
      ["ls", "done"],
      ["pwd", "running"],
    ]);
  });

  it("a result without an id, from an older backend, keeps the order rule", () => {
    const tools = play([started(undefined, "a"), started(undefined, "b"), completed(undefined, "1"), completed(undefined, "2")]);
    expect(tools.map((t) => t.result)).toEqual(["1", "2"]);
  });
});

describe("a failure names its call", () => {
  it("fails the card with that id, not the oldest running one", () => {
    const tools = play([started("a", "sleep"), started("b", "boom"), failed("b", "it broke")]);
    expect(tools.map((t) => [t.toolCallId, t.status, t.result])).toEqual([
      ["a", "running", ""],
      ["b", "error", "it broke"],
    ]);
  });

  it("keeps the output a completion already gave the card", () => {
    const tools = play([started("a", "x"), completed("a", "partial output"), failed("a", "exit 1")]);
    expect(tools[0]).toMatchObject({ status: "error", result: "partial output", isError: true });
  });

  it("leaves a card that already failed as it is", () => {
    const before = play([started("a", "x"), completed("a", "Error: bad", { is_error: true })]);
    const after = play([failed("a", "Error: bad")], before);
    expect(after[0]).toBe(before[0]);
  });

  it("for a call begun before a reload, makes a failed card of its own", () => {
    const tools = play([failed("old", "gone wrong")]);
    expect(tools[0]).toMatchObject({ toolCallId: "old", status: "error", result: "gone wrong", name: "run_shell_command" });
  });
});

describe("an edit's change rides on its card", () => {
  it("is read from tool_started, whole", () => {
    const long = "n".repeat(500);
    const [tool] = play([
      started("e1", "file_path=a.py", {
        tool_name: "edit_file",
        edit: { kind: "edit", file_path: "a.py", old_string: "o", new_string: long, replace_all: false },
      }),
    ]);
    expect(tool.edit).toMatchObject({ kind: "edit", file_path: "a.py", old_string: "o", new_string: long });
  });

  it("is null for a tool that changes no file, or a malformed one", () => {
    const [plain, bad] = play([
      started("x", "ls"),
      started("y", "z", { edit: { kind: "nope", file_path: "a" } as never }),
    ]);
    expect(plain.edit).toBeNull();
    expect(bad.edit).toBeNull();
  });
});
