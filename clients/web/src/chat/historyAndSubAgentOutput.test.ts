/**
 * A reopened chat shows its ``$`` commands and keeps each tool call's id
 * and change; a sub-agent's call shows its whole output, not the preview.
 */
import { beforeEach, describe, expect, it } from "vitest";

import { parseHistoryTurn } from "../protocol/historyTurns";
import { parseOrchestrateEvent, type OrchestrateEvent } from "../protocol/orchestrateEvents";
import { ChatItemFactory } from "./chatItemFactory";
import { ChatItemIds } from "./chatItemIds";
import { HistoryTurnMapper } from "./historyTurnMapper";
import { OrchestrateAgentTree } from "./orchestrateAgentTree";
import { TeamPanel } from "./orchestratePanel";

let ids: ChatItemIds;
let history: HistoryTurnMapper;
beforeEach(() => {
  ids = new ChatItemIds();
  history = new HistoryTurnMapper(new ChatItemFactory(ids));
});

describe("a $ command in the history", () => {
  it("is read with its command, output and exit code", () => {
    expect(
      parseHistoryTurn({ role: "user_shell", command: "ls", output: "a\nb", exit_code: 2, backgrounded: true }),
    ).toEqual({ role: "user_shell", run_id: "", command: "ls", output: "a\nb", exit_code: 2, backgrounded: true });
  });

  it("becomes the card the $ line drew, ended as it ended", () => {
    const item = history.map(parseHistoryTurn({ role: "user_shell", command: "make", output: "done", exit_code: 1 }));
    expect(item).toMatchObject({ kind: "shell", command: "make", output: "done", exitCode: 1 });
  });
});

describe("a tool turn in the history", () => {
  it("keeps its call id, tool name and whole change", () => {
    const old = "o".repeat(400);
    const item = history.map(
      parseHistoryTurn({
        role: "tool",
        tool_name: "edit_file",
        friendly_name: "Edit",
        tool_call_id: "c1",
        args: "file_path=a.py old_string=ooo...",
        content: "Successfully edited a.py",
        edit: { kind: "edit", file_path: "a.py", old_string: old, new_string: "n", replace_all: false },
      }),
    );
    expect(item).toMatchObject({
      kind: "tool",
      toolCallId: "c1",
      toolName: "edit_file",
      edit: { kind: "edit", file_path: "a.py", old_string: old, new_string: "n" },
    });
  });

  it("from an older backend has no id and no change", () => {
    const item = history.map(parseHistoryTurn({ role: "tool", tool_name: "read_file", content: "x" }));
    expect(item).toMatchObject({ kind: "tool", toolCallId: undefined, edit: null });
  });

  it("reads a notebook change's cell", () => {
    const turn = parseHistoryTurn({
      role: "tool",
      tool_name: "notebook_add_cell",
      edit: { kind: "notebook", file_path: "n.ipynb", notebook_op: "add_cell", cell_index: 3, cell_type: "code", content: "x" },
    });
    expect(turn.role === "tool" && turn.edit).toMatchObject({ notebook_op: "add_cell", cell_index: 3, cell_type: "code" });
  });
});

describe("a sub-agent's command output", () => {
  const tape = (output?: string): OrchestrateEvent[] => [
    { type: "agent_started", parent: null, agent_path: "dev", agent: "dev" },
    { type: "tool_started", agent_path: "dev", tool: "run_shell_command", tool_call_id: "t", args: "command=ls" },
    {
      type: "tool_completed",
      agent_path: "dev",
      tool: "run_shell_command",
      tool_call_id: "t",
      result: "a b c...",
      ...(output === undefined ? {} : { output }),
      is_error: false,
    },
  ];
  const fold = (events: OrchestrateEvent[]) =>
    events.reduce((tree, ev) => tree.apply(ev), OrchestrateAgentTree.empty(ids));

  it("is read off the wire whole, beside the preview", () => {
    const env = parseOrchestrateEvent({
      type: "tool_completed",
      agent_path: "dev",
      tool: "t",
      result: "short",
      output: "the\nwhole\noutput",
      card_id: "c",
    });
    expect(env?.event).toMatchObject({ result: "short", output: "the\nwhole\noutput" });
  });

  it("is the whole output in the call's expanded card", () => {
    const tree = fold(tape("a\nb\nc\nd"));
    expect(tree.agents.dev.tools[0].result).toBe("a\nb\nc\nd");
    const item = { ...new ChatItemFactory(ids).orchestrate("c", tree), streaming: false };
    const group = TeamPanel.of(item).cards[0].group;
    expect(group.items.find((i) => i.kind === "tool")).toMatchObject({ result: "a\nb\nc\nd" });
  });

  it("falls back to the preview from an older backend", () => {
    expect(fold(tape()).agents.dev.tools[0].result).toBe("a b c...");
  });
});
