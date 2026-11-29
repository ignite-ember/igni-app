// @vitest-environment jsdom
/**
 * A workflow run in the transcript: the conversation's own activity
 * form, once per agent call, stacked and drawn exactly as a single
 * agent's is, with a quiet line per phase only when there are several.
 */

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { activityDisclosure } from "../chat/activityDisclosure";
import { WorkflowPanel } from "../chat/workflowPanel";
import { WorkflowRunModel, type WorkflowRunState } from "../chat/workflowRun";
import { parseWorkflowEvent, type WorkflowEvent } from "../protocol/workflowEvents";
import { ActivityGroupView } from "./chatItems/ActivityGroupView";
import { WorkflowRun } from "./WorkflowRun";

afterEach(() => cleanup());

const T0 = 1_700_000_000_000;
let runs = 0;

type Line = [type: string, payload: Record<string, unknown>];

/** A run folded from the lines a live runner sends, under an id of its own. */
function runOf(lines: Line[]): WorkflowRunState {
  runs += 1;
  const events = lines.flatMap(([type, payload], seq): WorkflowEvent[] => {
    const ev = parseWorkflowEvent({ workflow_run_id: `wf_${runs}`, name: "smoke", ts: T0 + seq * 1_000, seq, type, payload });
    return ev ? [ev] : [];
  });
  return WorkflowRunModel.fromEvents(events)!.state;
}

const BEGIN: Line = ["workflow_started", { name: "smoke", args: { file: "a.py" } }];
const phase = (id: string, title: string): Line => ["phase_started", { phase_id: id, title }];
const call = (id: string, label: string, prompt?: string): Line => ["agent_started", { id, label, prompt_preview: prompt }];
const done = (id: string, result?: unknown): Line => ["agent_completed", { id, status: "completed", result }];
const failed = (id: string, error: string): Line => ["agent_completed", { id, status: "failed", error }];

const SINGLE = () =>
  runOf([BEGIN, phase("p1", "Triage"), call("a1", "triage", "Label the issue."), done("a1", "Labelled bug."), call("a2", "second")]);

const MULTI = () =>
  runOf([
    BEGIN,
    phase("p1", "Assess"),
    call("a1", "assess", "Read the file."),
    done("a1", "Three offenders."),
    ["phase_completed", { phase_id: "p1", status: "completed" }],
    phase("p2", "Design"),
    call("a2", "design:minimal"),
    call("a3", "design:arch"),
    done("a2", "Wrap them."),
  ]);

const forms = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>(".workflow-run > .activity-group")];

/** The form's markup with the per-render ids and the ticking times taken out. */
const shape = (el: Element) => el.outerHTML.replace(/_r_\w+_/g, "ID").replace(/\d+s/g, "Ns");

describe("a workflow run", () => {
  it("stacks the conversation's own form, once per call, and only plain lines between", () => {
    const { container } = render(<WorkflowRun run={MULTI()} />);
    const children = [...(container.querySelector(".workflow-run")?.children ?? [])].map((c) => c.className.split(" ")[0]);
    expect(children).toEqual([
      "workflow-run-name",
      "workflow-run-phase",
      "activity-group",
      "workflow-run-phase",
      "activity-group",
      "activity-group",
    ]);
    expect(container.querySelector(".workflow-run-phase button, .workflow-run-name button")).toBeNull();
  });

  it("draws a call's form exactly as the chat draws the same group on its own", () => {
    const run = SINGLE();
    const { container } = render(<WorkflowRun run={run} />);
    const panel = WorkflowPanel.of(run);
    panel.forms.forEach((form, i) => {
      const alone = render(
        <ActivityGroupView group={form.group} running={form.running} startedAt={form.startedAt} endedAt={form.endedAt} />,
      );
      expect(shape(forms(container)[i])).toBe(shape(alone.container.querySelector(".activity-group")!));
      alone.unmount();
    });
  });

  it("starts each form collapsed, with the right-pointing chevron and the answer as its thought", () => {
    const { container } = render(<WorkflowRun run={SINGLE()} />);
    for (const form of forms(container)) {
      expect(form.querySelector(".activity-head")?.getAttribute("aria-expanded")).toBe("false");
      expect(form.querySelector(".activity-body")?.hasAttribute("hidden")).toBe(true);
    }
    expect(forms(container)[0].querySelector(".activity-thought-line")?.textContent).toContain("Labelled bug.");
    expect(forms(container)[0].querySelector(".activity-thinking-toggle")?.textContent).toBe("All thinking");
  });

  it("opens with its own head into the brief, the call and the answer", () => {
    const run = SINGLE();
    const { container } = render(<WorkflowRun run={run} />);
    const head = forms(container)[0].querySelector(".activity-head") as HTMLElement;
    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("true");
    const steps = forms(container)[0].querySelectorAll(".activity-step");
    expect(steps).toHaveLength(3);
    expect(steps[0].querySelector(".thinking-toggle")?.textContent).toContain("Task");
    activityDisclosure.set(WorkflowPanel.of(run).forms[0].group.key, false);
  });

  it("names the call in the first chip of its row, running or done", () => {
    const { container } = render(<WorkflowRun run={SINGLE()} />);
    const chip = (form: HTMLElement) => form.querySelector(".activity-label > .activity-chip:first-child")?.textContent;
    expect(forms(container).map(chip)).toEqual(["triage", "second"]);
  });

  it("shows a running call live in its head", () => {
    const { container } = render(<WorkflowRun run={SINGLE()} />);
    const live = forms(container)[1];
    expect(live.classList.contains("running")).toBe(true);
    expect(live.querySelector(".activity-live-dot")).not.toBeNull();
    expect(forms(container)[0].classList.contains("running")).toBe(false);
  });

  it("shows a failed call's failure as a single agent's form does", () => {
    const run = runOf([BEGIN, phase("p1", "Design"), call("a1", "design"), failed("a1", "no design")]);
    const { container } = render(<WorkflowRun run={run} />);
    const form = forms(container)[0];
    expect(form.classList.contains("failed")).toBe(true);
    expect(form.querySelector(".activity-chip.activity-failed")?.textContent).toBe("1 failed");
    fireEvent.click(form.querySelector(".activity-head")!);
    const step = form.querySelector(".activity-step.state-failed") as HTMLElement;
    fireEvent.click(step.querySelector(".tool-card-header")!);
    expect(step.textContent).toContain("no design");
    activityDisclosure.set(WorkflowPanel.of(run).forms[0].group.key, false);
  });

  it("heads each phase with its name and progress only when there are several", () => {
    const multi = render(<WorkflowRun run={MULTI()} />);
    expect([...multi.container.querySelectorAll(".workflow-run-phase")].map((h) => h.textContent)).toEqual([
      "Assess1 of 1",
      "Design1 of 2",
    ]);
    multi.unmount();
    const single = render(<WorkflowRun run={SINGLE()} />);
    expect(single.container.querySelector(".workflow-run-phase")).toBeNull();
  });

  it("says it is starting before the first call, and nothing of the kind after", () => {
    const empty = render(<WorkflowRun run={runOf([BEGIN])} />);
    expect(empty.container.querySelector(".workflow-run-note")?.textContent).toBe("Starting…");
    empty.unmount();
    const started = render(<WorkflowRun run={SINGLE()} />);
    expect(started.container.querySelector(".workflow-run-note")).toBeNull();
  });

  it("tells a finish in plain text, its result behind a thought's toggle", () => {
    const run = runOf([
      BEGIN,
      phase("p1", "Only"),
      call("a1", "one"),
      done("a1"),
      ["workflow_completed", { status: "completed", result: { status: "clean" } }],
    ]);
    const { container, getByTestId } = render(<WorkflowRun run={run} />);
    expect(getByTestId("wf-run-done").textContent).toBe("Finished in 4s — clean.");
    const toggle = container.querySelector(".workflow-run-result .thinking-toggle") as HTMLElement;
    expect(container.querySelector(".workflow-run-result-json")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(".workflow-run-result-json")?.textContent).toContain('"status": "clean"');
  });

  it("tells a failure and a cancel in plain text", () => {
    const a = render(<WorkflowRun run={runOf([BEGIN, ["workflow_failed", { status: "failed", error: "boom" }]])} />);
    expect(a.getByTestId("wf-run-error").textContent).toBe("Failed after 1s: boom");
    a.unmount();
    const b = render(<WorkflowRun run={runOf([BEGIN, ["workflow_failed", { status: "cancelled", error: "x" }]])} />);
    expect(b.getByTestId("wf-run-cancelled").textContent).toBe("Cancelled after 1s.");
  });

  it("an open call in a cancelled run is a step that never ran, not a live one", () => {
    const run = runOf([BEGIN, phase("p1", "Only"), call("a1", "one"), ["workflow_failed", { status: "cancelled", error: "x" }]]);
    const { container } = render(<WorkflowRun run={run} />);
    expect(forms(container)[0].classList.contains("running")).toBe(false);
    expect(forms(container)[0].querySelector(".activity-live-dot")).toBeNull();
  });
});

describe("the run's actions", () => {
  it("offers Cancel from the Button kit while running, and it cancels this run", () => {
    const onCancel = vi.fn();
    const run = SINGLE();
    const { getByTestId, queryByTestId } = render(<WorkflowRun run={run} onCancel={onCancel} onRerun={vi.fn()} />);
    const cancel = getByTestId("wf-cancel");
    expect(cancel.className).toBe("button button--secondary button--sm");
    expect(cancel.closest(".workflow-run-actions")).not.toBeNull();
    fireEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledWith(run);
    expect(queryByTestId("wf-rerun")).toBeNull();
  });

  it("offers Re-run once failed or cancelled, and it re-runs this run", () => {
    for (const status of ["failed", "cancelled"]) {
      const onRerun = vi.fn();
      const run = runOf([BEGIN, ["workflow_failed", { status, error: "boom" }]]);
      const view = render(<WorkflowRun run={run} onRerun={onRerun} onCancel={vi.fn()} />);
      const rerun = view.getByTestId("wf-rerun");
      expect(rerun.textContent).toBe("Re-run");
      expect(rerun.className).toBe("button button--secondary button--sm");
      fireEvent.click(rerun);
      expect(onRerun).toHaveBeenCalledWith(run);
      expect(view.queryByTestId("wf-cancel")).toBeNull();
      view.unmount();
    }
  });

  it("offers nothing once finished, or without a handler", () => {
    const finished = runOf([BEGIN, ["workflow_completed", { status: "completed" }]]);
    const a = render(<WorkflowRun run={finished} onRerun={vi.fn()} onCancel={vi.fn()} />);
    expect(a.container.querySelector(".workflow-run-actions")).toBeNull();
    a.unmount();
    const b = render(<WorkflowRun run={SINGLE()} />);
    expect(b.container.querySelector(".workflow-run-actions")).toBeNull();
  });
});
