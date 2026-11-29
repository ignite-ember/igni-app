// @vitest-environment jsdom
/**
 * A workflow run in the transcript: one container in the activity
 * form's surface, collapsed to its head and one line; open, the
 * conversation's own activity form once per agent call, drawn exactly
 * as a single agent's is, with a quiet line per phase when there are
 * several.
 */

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActivityDisclosure, activityDisclosure } from "../chat/activityDisclosure";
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

const forms = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>(".workflow-run-body > .activity-group")];
const runHead = (c: HTMLElement) => c.querySelector(".workflow-run > .workflow-run-head > .activity-head") as HTMLElement;

/** The run drawn with a store of its own, opened unless asked not to be. */
function view(run: WorkflowRunState, props: Partial<Parameters<typeof WorkflowRun>[0]> = {}, open = true) {
  const store = new ActivityDisclosure(null);
  if (open) store.set(`workflow:${run.workflowRunId}`, true);
  return render(<WorkflowRun run={run} store={store} {...props} />);
}

/** The form's markup with the per-render ids and the ticking times taken out. */
const shape = (el: Element) => el.outerHTML.replace(/_r_\w+_/g, "ID").replace(/\d+s/g, "Ns");

describe("the run's container", () => {
  it("is one activity surface with a head, and the forms inside it", () => {
    const { container } = view(MULTI());
    const runs = container.querySelectorAll(".workflow-run");
    expect(runs).toHaveLength(1);
    expect(runs[0].classList.contains("activity-group")).toBe(true);
    expect([...runs[0].children].map((c) => c.className.split(" ")[0])).toEqual(["workflow-run-head", "workflow-run-body"]);
    expect(forms(container)).toHaveLength(3);
    expect(container.querySelectorAll(".activity-group")).toHaveLength(4);
  });

  it("starts collapsed, running or finished: the head and one line, no forms", () => {
    for (const run of [SINGLE(), runOf([BEGIN, ["workflow_completed", { status: "completed" }]])]) {
      const { container, unmount } = view(run, {}, false);
      expect(runHead(container).getAttribute("aria-expanded")).toBe("false");
      expect(container.querySelector(".workflow-run-body")?.hasAttribute("hidden")).toBe(true);
      expect(forms(container)).toHaveLength(0);
      expect(container.querySelectorAll(".workflow-run-preview")).toHaveLength(1);
      unmount();
    }
  });

  it("opens and closes with its head's chevron, the way an activity form does", () => {
    const { container } = view(SINGLE(), {}, false);
    fireEvent.click(runHead(container));
    expect(runHead(container).getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(".workflow-run")?.classList.contains("open")).toBe(true);
    expect(forms(container)).toHaveLength(2);
    expect(container.querySelector(".workflow-run-preview")).toBeNull();
    fireEvent.click(runHead(container));
    expect(forms(container)).toHaveLength(0);
  });

  it("collapsed while running, shows the call working now and how many more are", () => {
    const run = runOf([BEGIN, phase("p1", "Design"), call("a1", "first", "Do one."), call("a2", "second", "Do two.")]);
    const { container } = view(run, {}, false);
    const preview = container.querySelector(".workflow-run-preview")!;
    expect(preview.querySelector(".activity-agent-chip")?.textContent).toBe("second");
    expect(preview.querySelector(".workflow-run-preview-text")?.textContent).toBe("Do two.");
    expect(preview.querySelector(".workflow-run-preview-more")?.textContent).toBe("+1 more");
  });

  it("collapsed before the first call, says it is starting; a call with no prompt is working", () => {
    const a = view(runOf([BEGIN]), {}, false);
    expect(a.container.querySelector(".workflow-run-preview")?.textContent).toBe("Starting smoke…");
    a.unmount();
    const b = view(runOf([BEGIN, phase("p1", "P"), call("a1", "one")]), {}, false);
    expect(b.container.querySelector(".workflow-run-preview-text")?.textContent).toBe("Working…");
    expect(b.container.querySelector(".workflow-run-preview-more")).toBeNull();
  });

  it("collapsed once over, shows how it ended", () => {
    const run = runOf([BEGIN, ["workflow_failed", { status: "failed", error: "boom" }]]);
    const { getByTestId } = view(run, {}, false);
    expect(getByTestId("wf-run-error").textContent).toBe("Failed after 1s: boom");
  });

  it("heads the run with its name, its phase and progress, and a live dot while running", () => {
    const { container } = view(MULTI(), {}, false);
    const head = runHead(container);
    expect(head.querySelector(".workflow-run-name")?.textContent).toBe("smoke");
    expect(head.querySelector(".workflow-run-progress")?.textContent).toBe("· Design · 1 of 2");
    expect(head.querySelector(".activity-status.state-live .activity-live-dot")).not.toBeNull();
    expect(head.querySelector(".activity-meta")?.textContent).toMatch(/^\d+(m|s)/);
    expect(container.querySelector(".workflow-run")?.classList.contains("running")).toBe(true);
  });

  it("heads a finished run with its chips and its time, the mark of how it went", () => {
    const run = runOf([BEGIN, phase("p1", "P"), call("a1", "one"), done("a1"), call("a2", "two"), done("a2"),
      ["workflow_completed", { status: "completed" }]]);
    const { container } = view(run, {}, false);
    const head = runHead(container);
    expect(head.querySelector(".workflow-run-progress")).toBeNull();
    expect(head.querySelector(".activity-chips")?.textContent).toBe("2agents");
    expect(head.querySelector(".activity-status.state-done")).not.toBeNull();
    expect(head.querySelector(".activity-meta")?.textContent).toBe("6s");
    expect(container.querySelector(".workflow-run")?.classList.contains("running")).toBe(false);
  });

  it("has no chips in the head while running, and one agent reads as one", () => {
    const running = view(runOf([BEGIN, phase("p1", "P"), call("a1", "one"), done("a1"), call("a2", "two")]), {}, false);
    expect(runHead(running.container).querySelector(".activity-chips")?.textContent).toBe("");
    running.unmount();
    const one = view(runOf([BEGIN, phase("p1", "P"), call("a1", "one"), done("a1"), ["workflow_completed", { status: "completed" }]]), {}, false);
    expect(runHead(one.container).querySelector(".activity-chips")?.textContent).toBe("1agent");
  });

  it("shows no time for a run that is over with no end on record", () => {
    const run: WorkflowRunState = { ...runOf([BEGIN]), status: "failed" };
    const { container } = view(run, {}, false);
    expect(runHead(container).querySelector(".activity-meta")).toBeNull();
  });

  it("marks a cancelled run as not run, and a failed one as failed", () => {
    const a = view(runOf([BEGIN, ["workflow_failed", { status: "cancelled", error: "x" }]]), {}, false);
    expect(runHead(a.container).querySelector(".activity-status.state-rejected")).not.toBeNull();
    a.unmount();
    const b = view(runOf([BEGIN, ["workflow_failed", { status: "failed", error: "x" }]]), {}, false);
    expect(runHead(b.container).querySelector(".activity-status.state-failed")).not.toBeNull();
    expect(runHead(b.container).querySelector(".activity-chip")).toBeNull();
  });

  it("carries the red chip in its head once a call failed, even while running", () => {
    const run = runOf([BEGIN, phase("p1", "Design"), call("a1", "design"), failed("a1", "no"), call("a2", "next")]);
    const { container } = view(run, {}, false);
    expect(runHead(container).querySelector(".activity-chip.activity-failed")?.textContent).toBe("1 failed");
    expect(container.querySelector(".workflow-run")?.classList.contains("failed")).toBe(true);
  });
});

describe("the forms inside", () => {
  it("draw a call's form exactly as the chat draws the same group on its own", () => {
    const run = SINGLE();
    const { container } = view(run);
    WorkflowPanel.of(run).forms.forEach((form, i) => {
      const alone = render(
        <ActivityGroupView group={form.group} running={form.running} startedAt={form.startedAt} endedAt={form.endedAt} />,
      );
      expect(shape(forms(container)[i])).toBe(shape(alone.container.querySelector(".activity-group")!));
      alone.unmount();
    });
  });

  it("start collapsed, with the right-pointing chevron and the answer as the thought", () => {
    const { container } = view(SINGLE());
    for (const form of forms(container)) {
      expect(form.querySelector(".activity-head")?.getAttribute("aria-expanded")).toBe("false");
      expect(form.querySelector(".activity-body")?.hasAttribute("hidden")).toBe(true);
    }
    expect(forms(container)[0].querySelector(".activity-thought-line")?.textContent).toContain("Labelled bug.");
    expect(forms(container)[0].querySelector(".activity-thinking-toggle")?.textContent).toBe("All thinking");
  });

  it("open with their own head into the brief, the call and the answer", () => {
    const run = SINGLE();
    const { container } = view(run);
    const head = forms(container)[0].querySelector(".activity-head") as HTMLElement;
    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("true");
    const steps = forms(container)[0].querySelectorAll(".activity-step");
    expect(steps).toHaveLength(3);
    expect(steps[0].querySelector(".thinking-toggle")?.textContent).toContain("Task");
    activityDisclosure.set(WorkflowPanel.of(run).forms[0].group.key, false);
  });

  it("name the call in the first chip of the row, running or done", () => {
    const { container } = view(SINGLE());
    const chip = (form: HTMLElement) => form.querySelector(".activity-label > .activity-chip:first-child")?.textContent;
    expect(forms(container).map(chip)).toEqual(["triage", "second"]);
  });

  it("show a running call live in its head", () => {
    const { container } = view(SINGLE());
    const live = forms(container)[1];
    expect(live.classList.contains("running")).toBe(true);
    expect(live.querySelector(".activity-live-dot")).not.toBeNull();
    expect(forms(container)[0].classList.contains("running")).toBe(false);
  });

  it("show a failed call's failure as a single agent's form does", () => {
    const run = runOf([BEGIN, phase("p1", "Design"), call("a1", "design"), failed("a1", "no design")]);
    const { container } = view(run);
    const form = forms(container)[0];
    expect(form.classList.contains("failed")).toBe(true);
    expect(form.querySelector(".activity-chip.activity-failed")?.textContent).toBe("1 failed");
    fireEvent.click(form.querySelector(".activity-head")!);
    const step = form.querySelector(".activity-step.state-failed") as HTMLElement;
    fireEvent.click(step.querySelector(".tool-card-header")!);
    expect(step.textContent).toContain("no design");
    activityDisclosure.set(WorkflowPanel.of(run).forms[0].group.key, false);
  });

  it("sit under a heading per phase, with its progress, only when there are several", () => {
    const multi = view(MULTI());
    const body = multi.container.querySelector(".workflow-run-body")!;
    expect([...body.children].map((c) => c.className.split(" ")[0])).toEqual([
      "workflow-run-phase",
      "activity-group",
      "workflow-run-phase",
      "activity-group",
      "activity-group",
    ]);
    expect([...body.querySelectorAll(".workflow-run-phase")].map((h) => h.textContent)).toEqual(["Assess1 of 1", "Design1 of 2"]);
    expect(body.querySelector(".workflow-run-phase button")).toBeNull();
    multi.unmount();
    const single = view(SINGLE());
    expect(single.container.querySelector(".workflow-run-phase")).toBeNull();
  });

  it("say it is starting before the first call, open", () => {
    const empty = view(runOf([BEGIN]));
    expect(empty.container.querySelector(".workflow-run-note")?.textContent).toBe("Starting smoke…");
    empty.unmount();
    expect(view(SINGLE()).container.querySelector(".workflow-run-note")).toBeNull();
  });

  it("end in the finish's sentence, the result behind a thought's toggle", () => {
    const run = runOf([
      BEGIN,
      phase("p1", "Only"),
      call("a1", "one"),
      done("a1"),
      ["workflow_completed", { status: "completed", result: { status: "clean" } }],
    ]);
    const { container, getByTestId } = view(run);
    expect(getByTestId("wf-run-done").textContent).toBe("Finished in 4s — clean.");
    expect(getByTestId("wf-run-done").closest(".workflow-run-body")).not.toBeNull();
    const toggle = container.querySelector(".workflow-run-result .thinking-toggle") as HTMLElement;
    expect(container.querySelector(".workflow-run-result-json")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(".workflow-run-result-json")?.textContent).toContain('"status": "clean"');
  });

  it("end in a cancel's sentence", () => {
    const b = view(runOf([BEGIN, ["workflow_failed", { status: "cancelled", error: "x" }]]));
    expect(b.getByTestId("wf-run-cancelled").textContent).toBe("Cancelled after 1s.");
  });

  it("an open call in a cancelled run is a step that never ran, not a live one", () => {
    const run = runOf([BEGIN, phase("p1", "Only"), call("a1", "one"), ["workflow_failed", { status: "cancelled", error: "x" }]]);
    const { container } = view(run);
    expect(forms(container)[0].classList.contains("running")).toBe(false);
    expect(forms(container)[0].querySelector(".activity-live-dot")).toBeNull();
  });
});

describe("the run's actions", () => {
  it("offer Stop in the head from the Button kit while running, and it cancels this run", () => {
    const onCancel = vi.fn();
    const run = SINGLE();
    const { getByTestId, queryByTestId } = view(run, { onCancel, onRerun: vi.fn() }, false);
    const stop = getByTestId("wf-cancel");
    expect(stop.textContent).toBe("Stop");
    expect(stop.className).toBe("button button--secondary button--sm");
    expect(stop.closest(".workflow-run-head")).not.toBeNull();
    fireEvent.click(stop);
    expect(onCancel).toHaveBeenCalledWith(run);
    expect(queryByTestId("wf-rerun")).toBeNull();
  });

  it("offer Re-run in the head once over, however it ended, and it re-runs this run", () => {
    for (const ending of [
      ["workflow_failed", { status: "failed", error: "boom" }],
      ["workflow_failed", { status: "cancelled", error: "x" }],
      ["workflow_completed", { status: "completed" }],
    ] as Line[]) {
      const onRerun = vi.fn();
      const run = runOf([BEGIN, ending]);
      const v = view(run, { onRerun, onCancel: vi.fn() }, false);
      const rerun = v.getByTestId("wf-rerun");
      expect(rerun.textContent).toBe("Re-run");
      expect(rerun.className).toBe("button button--secondary button--sm");
      expect(rerun.closest(".workflow-run-head")).not.toBeNull();
      fireEvent.click(rerun);
      expect(onRerun).toHaveBeenCalledWith(run);
      expect(v.queryByTestId("wf-cancel")).toBeNull();
      v.unmount();
    }
  });

  it("offer nothing without a handler", () => {
    const a = view(SINGLE());
    expect(a.container.querySelector(".workflow-run-actions")).toBeNull();
    a.unmount();
    const b = view(runOf([BEGIN, ["workflow_completed", { status: "completed" }]]), { onCancel: vi.fn() });
    expect(b.container.querySelector(".workflow-run-actions")).toBeNull();
  });

  it("do not toggle the container", () => {
    const { container, getByTestId } = view(SINGLE(), { onCancel: vi.fn() }, false);
    fireEvent.click(getByTestId("wf-cancel"));
    expect(runHead(container).getAttribute("aria-expanded")).toBe("false");
  });
});
