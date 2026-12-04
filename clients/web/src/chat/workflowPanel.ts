/**
 * A workflow run as the chat draws it: one form per agent call, stacked
 * in the order they started, under a quiet heading per phase.
 *
 * The run state owns the events; this reads it and hands the view a
 * model to draw. Each agent call's form is the group the chat draws for
 * one agent's turn — the same shape a team's sub-agents get — so a
 * workflow reads as a list of the same thing.
 */

import { formatElapsed } from "../lib/duration";
import type { ActivityGroup, TranscriptRow } from "./activityGroups";
import type { ChatItem, ToolStatus } from "./chatItem";
import type { WorkflowAgentRun, WorkflowPhase, WorkflowRunState } from "./workflowRun";

/** The ids of a form's items: the brief, the call, what it answered. */
const TASK_ID = -1;
const CALL_ID = -2;
const ANSWER_ID = -3;

/** The tool the call is drawn as: the workflow started an agent. */
const CALL_TOOL = "agent";

/** How an agent call went, as the conversation's tool status. A call
 *  still open once the run is over never ran to the end. */
function callStatus(agent: WorkflowAgentRun, runLive: boolean): ToolStatus {
  if (agent.status === "running") return runLive ? "running" : "rejected";
  return agent.status === "completed" ? "done" : "error";
}

/** A result that is not an answer, as text: a structured one as JSON. */
function resultText(result: unknown): string {
  if (result === undefined || result === null || typeof result === "string") return "";
  return JSON.stringify(result, null, 2);
}

/** One agent call's form in the run. */
export class WorkflowStepForm {
  constructor(
    readonly agent: WorkflowAgentRun,
    private readonly run: WorkflowRunState,
  ) {}

  /** The call is still working: its form is live, the way the
   *  conversation's own turn is live while it runs. */
  get running(): boolean {
    return this.agent.status === "running" && this.run.status === "running";
  }

  /** When the call started and ended, by the runner's clock; an open
   *  call ends with its run, and has no end while the run goes on. */
  get startedAt(): number {
    return this.agent.startedAtMs;
  }

  get endedAt(): number | null {
    return this.agent.endedAtMs ?? this.run.endedAtMs ?? null;
  }

  /** The group the conversation draws for this call: the brief it was
   *  given, the call itself, and what it answered, under its label. */
  get group(): ActivityGroup {
    const { agent } = this;
    const status = callStatus(agent, this.run.status === "running");
    const answer = typeof agent.result === "string" ? agent.result.trim() : "";
    const items: ChatItem[] = [];
    if (agent.prompt) items.push({ kind: "thinking", id: TASK_ID, text: agent.prompt, title: "Task" });
    items.push({
      kind: "tool",
      id: CALL_ID,
      runId: this.run.workflowRunId,
      name: CALL_TOOL,
      args: "",
      status,
      result: status === "error" ? (agent.error ?? agent.status) : resultText(agent.result),
      isError: status === "error",
      diffRows: null,
    });
    if (answer) items.push({ kind: "thinking", id: ANSWER_ID, text: answer });
    return {
      key: `workflow:${this.run.workflowRunId}:${agent.agentId}`,
      items,
      start: 0,
      tail: this.running,
      agent: agent.label,
    };
  }
}

/** A phase as the run draws it: its heading, then its forms. */
export class WorkflowPhaseSection {
  constructor(
    readonly phase: WorkflowPhase,
    readonly forms: readonly WorkflowStepForm[],
  ) {}

  get title(): string {
    return this.phase.title;
  }

  /** How far the phase has got: its finished calls of those started. */
  get progress(): string {
    return `${this.done} of ${this.phase.agents.length}`;
  }

  /** The same, short, for the chip above the composer. */
  get shortProgress(): string {
    return `${this.done}/${this.phase.agents.length}`;
  }

  /** Where the phase is, after its title when it has one: the calls
   *  made outside any ``phase()`` have none. */
  get label(): string {
    return this.title ? `${this.title} · ${this.progress}` : this.progress;
  }

  private get done(): number {
    return this.phase.agents.filter((a) => a.status !== "running").length;
  }
}

/** The result's headline fields, in a line: what it ended as. */
export function resultSummary(result: unknown): string | null {
  if (result === null || result === undefined) return null;
  if (typeof result !== "object") return String(result);
  const r = result as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof r.status === "string") parts.push(r.status);
  if (typeof r.chosen_design === "string") parts.push(`design: ${r.chosen_design}`);
  const v = r.verification;
  if (v && typeof v === "object") {
    const ver = v as Record<string, unknown>;
    if (typeof ver.tests_passed === "number") {
      const t = ver.tests_passed;
      const f = typeof ver.tests_failed === "number" ? ver.tests_failed : 0;
      parts.push(f === 0 ? `${t} tests passed` : `${t} passed, ${f} failed`);
    }
  }
  return parts.length === 0 ? null : parts.join(" · ");
}

/** The run: its phases' forms, and how it ended, as the chat says it. */
export class WorkflowPanel {
  private constructor(
    readonly run: WorkflowRunState,
    readonly sections: readonly WorkflowPhaseSection[],
  ) {}

  static of(run: WorkflowRunState): WorkflowPanel {
    return new WorkflowPanel(
      run,
      run.phases.map(
        (phase) => new WorkflowPhaseSection(phase, phase.agents.map((agent) => new WorkflowStepForm(agent, run))),
      ),
    );
  }

  /** Every form, in order. */
  get forms(): WorkflowStepForm[] {
    return this.sections.flatMap((s) => s.forms);
  }

  /** A heading per phase only when there is more than one. */
  get headed(): boolean {
    return this.sections.length > 1;
  }

  /** The run's own key, for its container's open state. */
  get key(): string {
    return `workflow:${this.run.workflowRunId}`;
  }

  /** The phase the run is in: the last running one, else the last. */
  get currentSection(): WorkflowPhaseSection | null {
    for (let i = this.sections.length - 1; i >= 0; i--) {
      if (this.sections[i].phase.status === "running") return this.sections[i];
    }
    return this.sections.at(-1) ?? null;
  }

  /** The calls still working, the latest started last. */
  get liveForms(): WorkflowStepForm[] {
    return this.forms.filter((f) => f.running);
  }

  /** Calls that failed or timed out. */
  get failedCount(): number {
    return this.forms.filter((f) => f.agent.status === "failed" || f.agent.status === "timeout").length;
  }

  /** The run in a few words, for the chip above the composer: its name
   *  and where it is. */
  get chipText(): string {
    const section = this.currentSection;
    if (!section) return this.run.name;
    const where = section.title ? `${section.title} ${section.shortProgress}` : section.shortProgress;
    return `${this.run.name} · ${where}`;
  }

  /** The run can be started again with the same args, once it is over. */
  get canRerun(): boolean {
    return this.run.status !== "running";
  }

  get canCancel(): boolean {
    return this.run.status === "running";
  }

  /** How the run ended, in a sentence; ``null`` while it runs. */
  get outcome(): string | null {
    const { run } = this;
    if (run.status === "running") return null;
    const took = run.endedAtMs === undefined ? "" : ` ${formatElapsed(run.endedAtMs - run.startedAtMs)}`;
    if (run.status === "completed") {
      const summary = resultSummary(run.result);
      return `Finished${took ? ` in${took}` : ""}${summary ? ` — ${summary}` : ""}.`;
    }
    if (run.status === "cancelled") return `Cancelled${took ? ` after${took}` : ""}.`;
    return `Failed${took ? ` after${took}` : ""}${run.error ? `: ${run.error}` : "."}`;
  }
}

/** A running workflow's row in the transcript. */
export interface LiveWorkflowRow {
  row: number;
  run: WorkflowRunState;
}

/** The running workflows ``inView`` says are not in view, by row. */
export function liveWorkflowsOutOfView(
  rows: readonly TranscriptRow[],
  inView: (workflowRunId: string) => boolean,
): LiveWorkflowRow[] {
  const out: LiveWorkflowRow[] = [];
  rows.forEach((row, index) => {
    if (row.kind !== "item" || row.item.kind !== "workflow" || row.item.run.status !== "running") return;
    if (!inView(row.item.run.workflowRunId)) out.push({ row: index, run: row.item.run });
  });
  return out;
}
