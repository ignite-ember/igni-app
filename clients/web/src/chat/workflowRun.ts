/**
 * One workflow run as the renderer sees it, folded from its
 * ``workflow_event`` tape.
 */

import type {
  AgentCompletedEvent,
  AgentStartedEvent,
  ParallelCompletedEvent,
  ParallelStartedEvent,
  PhaseCompletedEvent,
  PhaseStartedEvent,
  WorkflowCompletedEvent,
  WorkflowEvent,
  WorkflowFailedEvent,
  WorkflowStartedEvent,
} from "../protocol/workflowEvents";

export interface WorkflowRunState {
  workflowRunId: string;
  name: string;
  status: "running" | "completed" | "failed" | "cancelled";
  startedAtMs: number;
  endedAtMs?: number;
  phases: WorkflowPhase[];
  /** Every event received, in order, for replay and diagnostics. */
  events: WorkflowEvent[];
  result?: unknown;
  error?: string;
  /** The args the run was started with, which Rerun sends again. */
  args?: Record<string, unknown>;
  /** The ``parallel()`` block open right now: agents that start inside
   *  it join its group. */
  activeParallelGroupId?: string;
  /** Every ``parallel()`` block still open, outermost first: a block
   *  that ends inside another leaves the outer one open. */
  openParallelGroupIds?: string[];
}

/** The phase an agent called outside any ``phase()`` is drawn in. */
export const UNPHASED_ID = "";

export interface WorkflowPhase {
  phaseId: string;
  title: string;
  startedAtMs: number;
  endedAtMs?: number;
  status: "running" | "completed" | "failed" | "cancelled";
  agents: WorkflowAgentRun[];
}

export interface WorkflowAgentRun {
  /** Stable across the run. */
  agentId: string;
  label: string;
  /** The start of the prompt it was given, when the runner sent one. */
  prompt?: string;
  status: "running" | "completed" | "failed" | "timeout";
  startedAtMs: number;
  endedAtMs?: number;
  result?: unknown;
  error?: string;
  /** The ``parallel()`` block it ran in; the renderer lays a group's
   *  agents side by side. Undefined for a serial agent. */
  parallelGroupId?: string;
}

type Handlers = {
  [K in WorkflowEvent["type"]]: (ev: Extract<WorkflowEvent, { type: K }>) => WorkflowRunModel;
};

/** Immutable: ``apply`` returns a new model. */
export class WorkflowRunModel {
  private readonly handlers: Handlers = {
    workflow_started: (ev) => this.onWorkflowStarted(ev),
    phase_started: (ev) => this.onPhaseStarted(ev),
    phase_completed: (ev) => this.onPhaseCompleted(ev),
    parallel_started: (ev) => this.onParallelStarted(ev),
    parallel_completed: (ev) => this.onParallelCompleted(ev),
    agent_started: (ev) => this.onAgentStarted(ev),
    agent_completed: (ev) => this.onAgentCompleted(ev),
    workflow_completed: (ev) => this.onWorkflowCompleted(ev),
    workflow_failed: (ev) => this.onWorkflowFailed(ev),
    unrecognized: () => this,
  };

  constructor(readonly state: WorkflowRunState) {}

  static start(name: string, workflowRunId: string, startedAtMs: number): WorkflowRunModel {
    return new WorkflowRunModel({
      workflowRunId,
      name,
      status: "running",
      startedAtMs,
      phases: [],
      events: [],
    });
  }

  /** The run a persisted tape describes, or ``null`` for no events. */
  static fromEvents(events: WorkflowEvent[]): WorkflowRunModel | null {
    if (events.length === 0) return null;
    const first = events[0];
    return events.reduce(
      (run, ev) => run.apply(ev),
      WorkflowRunModel.start(first.name, first.workflow_run_id, first.ts),
    );
  }

  /** Tape the event, then fold it into the typed state. An event the
   *  tape already holds — the history and the live push both carrying
   *  it across a reload — changes nothing. */
  apply(ev: WorkflowEvent): WorkflowRunModel {
    if (this.state.events.some((seen) => sameEvent(seen, ev))) return this;
    const taped = this.with({ events: [...this.state.events, ev] });
    const handle = taped.handlers[ev.type] as (ev: WorkflowEvent) => WorkflowRunModel;
    return handle(ev);
  }

  /** The last running phase, else the last phase. */
  currentPhase(): WorkflowPhase | null {
    const phases = this.state.phases;
    for (let i = phases.length - 1; i >= 0; i--) {
      if (phases[i].status === "running") return phases[i];
    }
    return phases.at(-1) ?? null;
  }

  private with(patch: Partial<WorkflowRunState>): WorkflowRunModel {
    return new WorkflowRunModel({ ...this.state, ...patch });
  }

  private onWorkflowStarted(ev: WorkflowStartedEvent): WorkflowRunModel {
    const { name, args } = ev.payload;
    return this.with({
      ...(name ? { name } : {}),
      ...(args ? { args } : {}),
    });
  }

  private onPhaseStarted(ev: PhaseStartedEvent): WorkflowRunModel {
    const phase: WorkflowPhase = {
      phaseId: ev.payload.phase_id,
      title: ev.payload.title,
      startedAtMs: ev.ts,
      status: "running",
      agents: [],
    };
    return this.with({ phases: [...this.state.phases, phase] });
  }

  private onPhaseCompleted(ev: PhaseCompletedEvent): WorkflowRunModel {
    const { phase_id, status } = ev.payload;
    return this.with({
      phases: this.state.phases.map((p) =>
        p.phaseId === phase_id ? { ...p, status, endedAtMs: ev.ts } : p,
      ),
    });
  }

  private onParallelStarted(ev: ParallelStartedEvent): WorkflowRunModel {
    const id = ev.payload.group_id;
    if (!id) return this.with({ activeParallelGroupId: undefined });
    return this.withParallel([...(this.state.openParallelGroupIds ?? []), id]);
  }

  private onParallelCompleted(ev: ParallelCompletedEvent): WorkflowRunModel {
    const open = this.state.openParallelGroupIds ?? [];
    const id = ev.payload.group_id;
    return this.withParallel(id ? open.filter((g) => g !== id) : open.slice(0, -1));
  }

  private withParallel(open: string[]): WorkflowRunModel {
    return this.with({ openParallelGroupIds: open, activeParallelGroupId: open.at(-1) });
  }

  /** The phase an agent call belongs in: the one running now, else —
   *  a call made before any ``phase()`` — the run's unphased section. */
  private phaseFor(ev: AgentStartedEvent): { model: WorkflowRunModel; phaseId: string } {
    const current = this.currentPhase();
    if (current) return { model: this, phaseId: current.phaseId };
    const unphased: WorkflowPhase = {
      phaseId: UNPHASED_ID,
      title: "",
      startedAtMs: ev.ts,
      status: "running",
      agents: [],
    };
    return { model: this.with({ phases: [...this.state.phases, unphased] }), phaseId: UNPHASED_ID };
  }

  private onAgentStarted(ev: AgentStartedEvent): WorkflowRunModel {
    const { model, phaseId } = this.phaseFor(ev);
    const agent: WorkflowAgentRun = {
      agentId: ev.payload.id,
      label: ev.payload.label,
      ...(ev.payload.prompt_preview ? { prompt: ev.payload.prompt_preview } : {}),
      status: "running",
      startedAtMs: ev.ts,
      parallelGroupId: this.state.activeParallelGroupId,
    };
    return model.with({
      phases: model.state.phases.map((p) =>
        p.phaseId === phaseId ? { ...p, agents: [...p.agents, agent] } : p,
      ),
    });
  }

  private onAgentCompleted(ev: AgentCompletedEvent): WorkflowRunModel {
    const { id, status, result, error } = ev.payload;
    return this.with({
      phases: this.state.phases.map((p) => ({
        ...p,
        agents: p.agents.map((a) =>
          a.agentId === id ? { ...a, status, endedAtMs: ev.ts, result, error } : a,
        ),
      })),
    });
  }

  private onWorkflowCompleted(ev: WorkflowCompletedEvent): WorkflowRunModel {
    const { status, result } = ev.payload;
    return this.with({ status, endedAtMs: ev.ts, result, phases: this.phasesEndedAs(status, ev.ts) });
  }

  private onWorkflowFailed(ev: WorkflowFailedEvent): WorkflowRunModel {
    const { status, error } = ev.payload;
    return this.with({ status, endedAtMs: ev.ts, error, phases: this.phasesEndedAs(status, ev.ts) });
  }

  /** The phases once the run ended as ``status``: one nobody closed —
   *  the unphased section — ends with it. */
  private phasesEndedAs(status: WorkflowPhase["status"], ts: number): WorkflowPhase[] {
    return this.state.phases.map((p) => (p.status === "running" ? { ...p, status, endedAtMs: ts } : p));
  }
}

/** The same envelope twice: its place in the run, its kind and its content. */
function sameEvent(a: WorkflowEvent, b: WorkflowEvent): boolean {
  return (
    a.seq === b.seq &&
    a.ts === b.ts &&
    a.type === b.type &&
    JSON.stringify(a.payload) === JSON.stringify(b.payload)
  );
}
