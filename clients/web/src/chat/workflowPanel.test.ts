import { describe, expect, it } from "vitest";

import { countActivity } from "./activityGroups";
import type { ThinkingItem, ToolItem } from "./chatItem";
import type { TranscriptRow } from "./activityGroups";
import { WorkflowPanel, WorkflowStepForm, liveWorkflowsOutOfView, resultSummary } from "./workflowPanel";
import type { WorkflowAgentRun, WorkflowPhase, WorkflowRunState } from "./workflowRun";

const T0 = 1_700_000_000_000;

function agent(over: Partial<WorkflowAgentRun> = {}): WorkflowAgentRun {
  return { agentId: "a1", label: "assess", status: "running", startedAtMs: T0 + 1_000, ...over };
}

function phase(over: Partial<WorkflowPhase> = {}): WorkflowPhase {
  return { phaseId: "p1", title: "Assess", startedAtMs: T0, status: "running", agents: [agent()], ...over };
}

function runOf(over: Partial<WorkflowRunState> = {}): WorkflowRunState {
  return {
    workflowRunId: "wf_1",
    name: "smoke",
    status: "running",
    startedAtMs: T0,
    phases: [phase()],
    events: [],
    ...over,
  };
}

const form = (a: WorkflowAgentRun, run: Partial<WorkflowRunState> = {}) => new WorkflowStepForm(a, runOf(run));
const call = (f: WorkflowStepForm) => f.group.items.find((it): it is ToolItem => it.kind === "tool")!;
const thoughts = (f: WorkflowStepForm) => f.group.items.filter((it): it is ThinkingItem => it.kind === "thinking");

describe("an agent call's form", () => {
  it("is the brief, the call, and what it answered, under the call's label", () => {
    const f = form(agent({ prompt: "Read the file.", status: "completed", endedAtMs: T0 + 5_000, result: "Done it." }));
    expect(f.group).toMatchObject({ key: "workflow:wf_1:a1", agent: "assess", start: 0, tail: false });
    expect(f.group.items.map((it) => it.kind)).toEqual(["thinking", "tool", "thinking"]);
    expect(f.group.items[0]).toMatchObject({ text: "Read the file.", title: "Task" });
    expect(call(f)).toMatchObject({ name: "agent", args: "", status: "done", result: "", isError: false, runId: "wf_1" });
    expect(f.group.items[2]).toEqual({ kind: "thinking", id: -3, text: "Done it." });
    expect(new Set(f.group.items.map((it) => it.id)).size).toBe(3);
  });

  it("has no brief step when the runner sent no prompt", () => {
    expect(form(agent()).group.items.map((it) => it.kind)).toEqual(["tool"]);
  });

  it("is live while the call and the run both are", () => {
    const f = form(agent());
    expect(f.running).toBe(true);
    expect(f.group.tail).toBe(true);
    expect(call(f).status).toBe("running");
    expect(f.endedAt).toBeNull();
  });

  it("an open call in a run that ended never ran to the end", () => {
    const f = form(agent(), { status: "cancelled", endedAtMs: T0 + 9_000 });
    expect(f.running).toBe(false);
    expect(f.group.tail).toBe(false);
    expect(call(f).status).toBe("rejected");
    expect(f.endedAt).toBe(T0 + 9_000);
  });

  it("an open call in a run with no end yet has no end", () => {
    expect(form(agent(), { status: "failed" }).endedAt).toBeNull();
  });

  it("a finished call is clocked by the runner's timestamps", () => {
    const f = form(agent({ status: "completed", endedAtMs: T0 + 4_000 }), { status: "completed", endedAtMs: T0 + 9_000 });
    expect(f.startedAt).toBe(T0 + 1_000);
    expect(f.endedAt).toBe(T0 + 4_000);
  });

  it("a failed call is a failed step carrying the error, counted as a failure", () => {
    const f = form(agent({ status: "failed", error: "boom", endedAtMs: T0 + 2_000 }));
    expect(call(f)).toMatchObject({ status: "error", isError: true, result: "boom" });
    expect(countActivity(f.group.items).failed).toBe(1);
    expect(f.running).toBe(false);
  });

  it("a timed-out call fails the same way, its status the text when there is no error", () => {
    expect(call(form(agent({ status: "timeout", error: "agent timed out after 600s" })))).toMatchObject({
      status: "error",
      result: "agent timed out after 600s",
    });
    expect(call(form(agent({ status: "timeout" }))).result).toBe("timeout");
  });

  it("a structured result is the call's result, as JSON, and no thought", () => {
    const f = form(agent({ status: "completed", result: { ok: true } }));
    expect(call(f).result).toBe(JSON.stringify({ ok: true }, null, 2));
    expect(thoughts(f)).toEqual([]);
  });

  it("a blank or missing answer adds no thought", () => {
    expect(thoughts(form(agent({ status: "completed", result: "  " })))).toEqual([]);
    expect(call(form(agent({ status: "completed", result: "  " }))).result).toBe("");
    expect(call(form(agent({ status: "completed" }))).result).toBe("");
    expect(call(form(agent({ status: "completed", result: null }))).result).toBe("");
    expect(call(form(agent({ status: "completed", result: 3 }))).result).toBe("3");
  });
});

describe("the run's panel", () => {
  const two = runOf({
    phases: [
      phase({ status: "completed", agents: [agent({ status: "completed" }), agent({ agentId: "a2", status: "failed" })] }),
      phase({ phaseId: "p2", title: "Design", agents: [agent({ agentId: "a3" }), agent({ agentId: "a4", status: "completed" })] }),
    ],
  });

  it("is one form per call, in order, under its phase", () => {
    const panel = WorkflowPanel.of(two);
    expect(panel.forms.map((f) => f.agent.agentId)).toEqual(["a1", "a2", "a3", "a4"]);
    expect(panel.sections.map((s) => s.title)).toEqual(["Assess", "Design"]);
    expect(panel.sections.map((s) => s.forms.length)).toEqual([2, 2]);
  });

  it("says how far each phase has got: finished calls of those started", () => {
    expect(WorkflowPanel.of(two).sections.map((s) => s.progress)).toEqual(["2 of 2", "1 of 2"]);
  });

  it("heads its phases only when there is more than one", () => {
    expect(WorkflowPanel.of(two).headed).toBe(true);
    expect(WorkflowPanel.of(runOf()).headed).toBe(false);
    expect(WorkflowPanel.of(runOf({ phases: [] })).headed).toBe(false);
  });

  it("offers Stop while running and Re-run once over, however it ended", () => {
    const of = (status: WorkflowRunState["status"]) => WorkflowPanel.of(runOf({ status }));
    expect([of("running"), of("completed"), of("failed"), of("cancelled")].map((p) => [p.canCancel, p.canRerun])).toEqual([
      [true, false],
      [false, true],
      [false, true],
      [false, true],
    ]);
  });

  it("keys the container by the run", () => {
    expect(WorkflowPanel.of(two).key).toBe("workflow:wf_1");
  });

  it("is in the last running phase, else the last, else none", () => {
    expect(WorkflowPanel.of(two).currentSection?.title).toBe("Design");
    const earlier = runOf({ phases: [phase({ status: "running" }), phase({ phaseId: "p2", title: "Later", status: "completed" })] });
    expect(WorkflowPanel.of(earlier).currentSection?.title).toBe("Assess");
    const over = runOf({ phases: [phase({ status: "completed" }), phase({ phaseId: "p2", title: "Last", status: "failed" })] });
    expect(WorkflowPanel.of(over).currentSection?.title).toBe("Last");
    expect(WorkflowPanel.of(runOf({ phases: [] })).currentSection).toBeNull();
  });

  it("knows the calls working now, the latest last, and none once the run is over", () => {
    expect(WorkflowPanel.of(two).liveForms.map((f) => f.agent.agentId)).toEqual(["a3"]);
    const both = runOf({ phases: [phase({ agents: [agent(), agent({ agentId: "a2" })] })] });
    expect(WorkflowPanel.of(both).liveForms.map((f) => f.agent.agentId)).toEqual(["a1", "a2"]);
    expect(WorkflowPanel.of({ ...both, status: "cancelled" }).liveForms).toEqual([]);
  });

  it("counts the calls that failed or timed out", () => {
    const run = runOf({
      phases: [phase({ agents: [agent({ status: "failed" }), agent({ agentId: "a2", status: "timeout" }), agent({ agentId: "a3", status: "completed" }), agent({ agentId: "a4" })] })],
    });
    expect(WorkflowPanel.of(run).failedCount).toBe(2);
  });

  it("tells how the run ended in a sentence, and nothing while it runs", () => {
    const end = { endedAtMs: T0 + 65_000 };
    const outcome = (over: Partial<WorkflowRunState>) => WorkflowPanel.of(runOf(over)).outcome;
    expect(outcome({})).toBeNull();
    expect(outcome({ status: "completed", ...end })).toBe("Finished in 1m 5s.");
    expect(outcome({ status: "completed", ...end, result: { status: "clean" } })).toBe("Finished in 1m 5s — clean.");
    expect(outcome({ status: "completed" })).toBe("Finished.");
    expect(outcome({ status: "cancelled", ...end })).toBe("Cancelled after 1m 5s.");
    expect(outcome({ status: "cancelled" })).toBe("Cancelled.");
    expect(outcome({ status: "failed", ...end, error: "boom" })).toBe("Failed after 1m 5s: boom");
    expect(outcome({ status: "failed" })).toBe("Failed.");
  });
});

describe("resultSummary", () => {
  it("is nothing for nothing, or an object with none of the fields", () => {
    expect(resultSummary(null)).toBeNull();
    expect(resultSummary(undefined)).toBeNull();
    expect(resultSummary({})).toBeNull();
    expect(resultSummary({ verification: { tests_failed: 2 } })).toBeNull();
  });

  it("is a plain value as text", () => {
    expect(resultSummary("ok")).toBe("ok");
    expect(resultSummary(3)).toBe("3");
  });

  it("names the status, the design and the tests", () => {
    expect(
      resultSummary({ status: "clean", chosen_design: "minimal-OOP", verification: { tests_passed: 47, tests_failed: 0 } }),
    ).toBe("clean · design: minimal-OOP · 47 tests passed");
    expect(resultSummary({ verification: { tests_passed: 40, tests_failed: 7 } })).toBe("40 passed, 7 failed");
    expect(resultSummary({ verification: { tests_passed: 5 } })).toBe("5 tests passed");
  });
});

describe("the chip's text", () => {
  it("names the run and where it is, short", () => {
    const run = runOf({ phases: [phase({ status: "completed" }), phase({ phaseId: "p2", title: "Design", agents: [agent({ status: "completed" }), agent({ agentId: "a2" })] })] });
    expect(WorkflowPanel.of(run).chipText).toBe("smoke · Design 1/2");
    expect(WorkflowPanel.of(runOf({ phases: [] })).chipText).toBe("smoke");
  });
});

describe("liveWorkflowsOutOfView", () => {
  const live = runOf();
  const over = runOf({ workflowRunId: "wf_2", status: "completed" });
  const rows: TranscriptRow[] = [
    { kind: "item", key: "i1", index: 0, item: { kind: "workflow", id: 1, run: live } },
    { kind: "item", key: "i2", index: 1, item: { kind: "info", id: 2, text: "x" } },
    { kind: "item", key: "i3", index: 2, item: { kind: "workflow", id: 3, run: over } },
    { kind: "item", key: "i4", index: 3, item: { kind: "workflow", id: 4, run: { ...live, workflowRunId: "wf_3" } } },
  ];

  it("is the running runs not in view, by row", () => {
    const shown = new Set(["wf_2"]);
    expect(liveWorkflowsOutOfView(rows, (id) => shown.has(id)).map((w) => [w.row, w.run.workflowRunId])).toEqual([
      [0, "wf_1"],
      [3, "wf_3"],
    ]);
  });

  it("leaves out runs in view and runs that are over", () => {
    expect(liveWorkflowsOutOfView(rows, () => true)).toEqual([]);
    expect(liveWorkflowsOutOfView(rows, (id) => id !== "wf_3").map((w) => w.row)).toEqual([3]);
    expect(liveWorkflowsOutOfView(rows, (id) => id === "wf_2").map((w) => w.row)).toEqual([0, 3]);
  });
});
