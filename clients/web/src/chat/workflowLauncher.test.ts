import { describe, expect, it, vi } from "vitest";

import { RunWorkflowResult } from "../protocol/rpcResults";
import { WorkflowLauncher } from "./workflowLauncher";

describe("WorkflowLauncher.parseCommand", () => {
  it("ignores anything that is not /workflows", () => {
    expect(WorkflowLauncher.parseCommand("/help")).toEqual({ kind: "none" });
    expect(WorkflowLauncher.parseCommand("/workflowsx")).toEqual({ kind: "none" });
  });

  it("reads a bare /workflows as the listing", () => {
    expect(WorkflowLauncher.parseCommand(" /workflows ")).toEqual({ kind: "list" });
  });

  it("reads a name, with and without JSON args", () => {
    expect(WorkflowLauncher.parseCommand("/workflows build")).toEqual({ kind: "run", name: "build", args: {} });
    expect(WorkflowLauncher.parseCommand('/workflows build {"a": 1}')).toEqual({
      kind: "run",
      name: "build",
      args: { a: 1 },
    });
  });

  it("says when the args are not JSON", () => {
    const cmd = WorkflowLauncher.parseCommand("/workflows build {nope}");
    expect(cmd.kind).toBe("invalid");
  });
});

describe("WorkflowLauncher.start", () => {
  it("runs in this window's session and answers with the run id", async () => {
    const rpc = vi.fn(async () => ({ workflow_run_id: "wf9", name: "build" }));
    const launcher = new WorkflowLauncher({ rpc, sessionId: "s1" } as never);
    await expect(launcher.start("build", { a: 1 })).resolves.toEqual(new RunWorkflowResult("wf9", "build"));
    expect(rpc).toHaveBeenCalledWith("run_workflow", { name: "build", args: { a: 1 }, session_id: "s1" });
  });
});

describe("a run's secrets", () => {
  it("are read from --secrets, before the JSON input", () => {
    expect(WorkflowLauncher.parseCommand("/workflows triage --secrets=GH,JIRA")).toEqual({
      kind: "run",
      name: "triage",
      args: {},
      secrets: ["GH", "JIRA"],
    });
    expect(WorkflowLauncher.parseCommand('/workflows triage --secrets=none {"a":1}')).toEqual({
      kind: "run",
      name: "triage",
      args: { a: 1 },
      secrets: [],
    });
    expect(WorkflowLauncher.parseCommand("/workflows triage")).toEqual({ kind: "run", name: "triage", args: {} });
    expect(WorkflowLauncher.parseCommand("/workflows triage --secrets=bad-name").kind).toBe("invalid");
    expect(WorkflowLauncher.parseCommand("/workflows triage --secrets=").kind).toBe("invalid");
  });

  it("are written back the same way", () => {
    expect(WorkflowLauncher.command("triage")).toBe("/workflows triage");
    expect(WorkflowLauncher.command("triage", null)).toBe("/workflows triage");
    expect(WorkflowLauncher.command("triage", [])).toBe("/workflows triage --secrets=none");
    expect(WorkflowLauncher.command("triage", ["A", "B"])).toBe("/workflows triage --secrets=A,B");
    for (const s of [[], ["A"], ["A", "B"]])
      expect(WorkflowLauncher.parseCommand(WorkflowLauncher.command("t", s))).toMatchObject({ secrets: s });
  });

  it("go to run_workflow only when named", async () => {
    const rpc = vi.fn(async () => ({ workflow_run_id: "r", name: "t" }));
    const launcher = new WorkflowLauncher({ rpc, sessionId: "s" } as never);
    await launcher.start("t", {});
    // Strictly: not even an ``undefined`` field, which the wire would drop
    // or send as null depending on the encoder.
    expect(rpc.mock.calls.at(-1)).toStrictEqual(["run_workflow", { name: "t", args: {}, session_id: "s" }]);
    await launcher.start("t", {}, []);
    expect(rpc).toHaveBeenLastCalledWith("run_workflow", { name: "t", args: {}, session_id: "s", secrets: [] });
  });
});
