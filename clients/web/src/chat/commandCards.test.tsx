// @vitest-environment jsdom
/**
 * Every command card opens to its own output: the agent's shell calls,
 * live and after the chat is reopened, and a ``$`` line's card.
 *
 * Agno starts a turn's parallel calls together and reports their
 * results in the order it started them, and it follows a failed call's
 * ``tool_completed`` with a ``tool_error`` saying the same. The cards
 * took each result for the latest call still running: parallel
 * commands showed each other's output, and the follow-up error took
 * over a command still running, whose own output then had no card to
 * land on — it stayed running, with nothing behind its row.
 */

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ActivityGroupView } from "../components/chatItems/ActivityGroupView";
import { ShellBlock } from "../components/chatItems/TranscriptCards";
import { ActivityDisclosure } from "./activityDisclosure";
import { TranscriptRows } from "./activityGroups";
import { ChatHarness, RunTape } from "./agentFormats.test.util";
import type { ServerMessage } from "../protocol/messages";
import type { ToolItem } from "./chatItem";

afterEach(cleanup);

/** Three commands one turn ran at once; the middle one failed. */
function commandFrames(run: RunTape): ServerMessage[] {
  return [
    run.started(),
    run.tool("run_shell_command", "Bash", "npm run lint"),
    run.tool("run_shell_command", "Bash", "npm test"),
    run.tool("run_shell_command", "Bash", "npm run build"),
    run.toolDone("lint: 0 problems"),
    run.toolDone("Error: 2 tests failed\nexit code 1", { isError: true }),
    run.toolError("Error: 2 tests failed\nexit code 1"),
    run.toolDone("built in 4.1s"),
    run.text("Lint and build pass; two tests fail."),
    ...run.done(),
  ];
}

function parallelCommands(chat: ChatHarness, run: RunTape): void {
  chat.say("check the build");
  chat.runs(commandFrames(run));
}

const outputs = (tools: ToolItem[]) => tools.map((t) => [t.args, t.status, t.result]);

const EXPECTED = [
  ["npm run lint", "done", "lint: 0 problems"],
  ["npm test", "error", "Error: 2 tests failed\nexit code 1"],
  ["npm run build", "done", "built in 4.1s"],
];

/** Open the turn's group, then each command card, and read what each shows. */
function openEveryCommand(chat: ChatHarness): string[] {
  const row = TranscriptRows.of(chat.items).rows.find((r) => r.kind === "activity");
  if (row?.kind !== "activity") throw new Error("no activity group");
  const { container } = render(
    <ActivityGroupView group={row.group} running={false} store={new ActivityDisclosure(null)} />,
  );
  fireEvent.click(container.querySelector(".activity-head")!);
  const headers = [...container.querySelectorAll<HTMLElement>(".activity-body .tool-card-header")];
  headers.forEach((h) => fireEvent.click(h));
  return [...container.querySelectorAll(".activity-body .tool-card")].map(
    (card) => card.querySelector(".tool-card-body")?.textContent ?? "(does not open)",
  );
}

describe("the agent's commands", () => {
  it("each land on their own card, live", () => {
    const chat = new ChatHarness();
    parallelCommands(chat, new RunTape("r1"));
    expect(outputs(chat.tools())).toEqual(EXPECTED);
    // The follow-up error is the failed command's, not a line of its own.
    expect(chat.items.some((it) => it.kind === "error")).toBe(false);
  });

  it("each open to their own output, live", () => {
    const chat = new ChatHarness();
    parallelCommands(chat, new RunTape("r1"));
    expect(openEveryCommand(chat)).toEqual(EXPECTED.map(([, , out]) => out));
  });

  it("each open to their own output when another window ran them", () => {
    const chat = new ChatHarness();
    chat.say("check the build");
    chat.observes(commandFrames(new RunTape("r1")).map(RunTape.broadcast));
    expect(openEveryCommand(chat)).toEqual(EXPECTED.map(([, , out]) => out));
  });

  it("each open to their own output after the chat is reopened", async () => {
    const chat = new ChatHarness();
    await chat.reopen([
      { role: "user", run_id: "r1", content: "check the build" },
      ...EXPECTED.map(([args, status, content]) => ({
        role: "tool",
        run_id: "r1",
        tool_name: "run_shell_command",
        friendly_name: "Bash",
        args,
        content,
        is_error: status === "error",
      })),
      { role: "assistant", run_id: "r1", content: "Lint and build pass; two tests fail." },
    ]);
    expect(openEveryCommand(chat)).toEqual(EXPECTED.map(([, , out]) => out));
  });

  it("a failed command's error marks it failed when nothing reported it as one", () => {
    const chat = new ChatHarness();
    const run = new RunTape("r1");
    chat.runs(
      run.started(),
      run.tool("run_shell_command", "Bash", "false"),
      run.tool("run_shell_command", "Bash", "sleep 5"),
      run.toolDone("Error: command not found"),
      run.toolError("Error: command not found"),
    );
    expect(outputs(chat.tools())).toEqual([
      ["false", "error", "Error: command not found"],
      ["sleep 5", "running", ""],
    ]);
  });

  it("a member's command result closes the member's call, not the leader's", () => {
    const chat = new ChatHarness();
    const run = new RunTape("r1");
    chat.runs(
      run.started(),
      run.tool("delegate_task_to_member", "Delegate", "qa"),
      run.tool("run_shell_command", "Bash", "pytest", "member-run"),
      run.toolDone("12 passed", { runId: "member-run" }),
    );
    expect(outputs(chat.tools())).toEqual([
      ["qa", "running", ""],
      ["pytest", "done", "12 passed"],
    ]);
  });
});

describe("a $ line's card", () => {
  it("opens to the reason when the command could not run", () => {
    const { container } = render(
      <ShellBlock item={{ kind: "shell", id: 1, command: "make", output: "RPC run_shell timed out", exitCode: -1 }} />,
    );
    fireEvent.click(container.querySelector("[aria-expanded]")!);
    expect(container.querySelector(".xcard-output")?.textContent).toBe("RPC run_shell timed out");
    expect(container.textContent).toContain("exit -1");
  });
});
