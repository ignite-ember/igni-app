/**
 * A workflow run in the transcript: one container, in the activity
 * form's own surface, because the run is a job of its own beside the
 * conversation rather than a part of a turn.
 *
 * Its head names the workflow, the phase it is in and how far that has
 * got, its time, and how it is going in the form's vocabulary — the
 * live dot, then the chips, the red "N failed" chip — with Stop or
 * Re-run beside it. Collapsed, one line under the head: the call
 * working now, or how the run ended. Open, the calls' forms, each the
 * conversation's own ``ActivityGroupView`` (see ``chat/workflowPanel.ts``),
 * under a quiet line per phase when there are several, and the ending.
 */

import { memo, useId, useState } from "react";

import { activityDisclosure, useActivityOpen, type ActivityDisclosure } from "../chat/activityDisclosure";
import type { WorkflowRunState } from "../chat/workflowRun";
import { WorkflowPanel, type WorkflowPhaseSection, type WorkflowStepForm } from "../chat/workflowPanel";
import { formatElapsed } from "../lib/duration";
import { ActivityGroupView, useTicking } from "./chatItems/ActivityGroupView";
import { AgentIcon, CheckIcon, ChevronIcon, XIcon } from "./Icons";
import { Button } from "./page/Button";

/** One agent call's form: the chat's activity group, clocked by the
 *  runner's own timestamps. */
function WorkflowStep({ form }: { form: WorkflowStepForm }) {
  return (
    <ActivityGroupView
      group={form.group}
      running={form.running}
      startedAt={form.startedAt}
      endedAt={form.endedAt}
    />
  );
}

/** A phase: its heading when the run has several, then its forms. */
function PhaseForms({ section, headed }: { section: WorkflowPhaseSection; headed: boolean }) {
  return (
    <>
      {headed && (
        <p className="workflow-run-phase">
          {section.title}
          <span className="workflow-run-phase-progress">{section.progress}</span>
        </p>
      )}
      {section.forms.map((form) => (
        <WorkflowStep key={form.agent.agentId} form={form} />
      ))}
    </>
  );
}

/** The run's return value, behind the same toggle a thought has. */
function RunResult({ result }: { result: unknown }) {
  const [resultOpen, setResultOpen] = useState(false);
  return (
    <div className="workflow-run-result">
      <button
        type="button"
        className="thinking-toggle"
        aria-expanded={resultOpen}
        onClick={() => setResultOpen(!resultOpen)}
      >
        <ChevronIcon size={9} down={resultOpen} /> Result
      </button>
      {resultOpen && <pre className="workflow-run-result-json">{JSON.stringify(result, null, 2)}</pre>}
    </div>
  );
}

/** A call's label, as the forms' first chip draws it. */
function CallChip({ label }: { label: string }) {
  return (
    <span className="activity-chip chip-agent glyph-agent activity-agent-chip">
      <AgentIcon size={11} />
      <span className="activity-chip-count">{label}</span>
    </span>
  );
}

/** The head's mark, in the steps' own states. */
const HEAD_STATES: Record<WorkflowRunState["status"], string> = {
  running: "live",
  completed: "done",
  failed: "failed",
  cancelled: "rejected",
};

/** How the run is going, in the head: live, or the chips once over. */
function HeadStatus({ panel }: { panel: WorkflowPanel }) {
  const { run } = panel;
  const live = run.status === "running";
  const section = panel.currentSection;
  const calls = panel.forms.length;
  const failed = panel.failedCount;
  return (
    <span className="activity-label">
      <span className={`activity-status state-${HEAD_STATES[run.status]}`} aria-hidden="true">
        {live ? <span className="activity-live-dot" /> : run.status === "completed" ? <CheckIcon size={11} /> : <XIcon size={11} />}
      </span>
      <span className="activity-tool-name workflow-run-name">{run.name}</span>
      {live && section && (
        <span className="activity-step-tail workflow-run-progress">
          · {section.title} · {section.progress}
        </span>
      )}
      <span className="activity-chips">
        {failed > 0 && (
          <span className="activity-chip activity-failed">
            <XIcon size={9} />
            {failed} failed
          </span>
        )}
        {!live && calls > 0 && (
          <span className="activity-chip chip-agent glyph-agent">
            <AgentIcon size={11} />
            <span className="activity-chip-count">{calls}</span>
            <span className="activity-chip-word">{calls === 1 ? "agent" : "agents"}</span>
          </span>
        )}
      </span>
    </span>
  );
}

/** The line under a collapsed head: the call working now, or the ending. */
function Preview({ panel, outcome }: { panel: WorkflowPanel; outcome: string | null }) {
  if (outcome) {
    return (
      <p className="workflow-run-preview workflow-run-outcome" data-testid={OUTCOME_IDS[panel.run.status]}>
        {outcome}
      </p>
    );
  }
  const live = panel.liveForms;
  const latest = live.at(-1);
  if (!latest) return <p className="workflow-run-preview">Starting {panel.run.name}…</p>;
  return (
    <p className="workflow-run-preview">
      <CallChip label={latest.agent.label} />
      <span className="workflow-run-preview-text">{latest.agent.prompt ?? "Working…"}</span>
      {live.length > 1 && <span className="workflow-run-preview-more">+{live.length - 1} more</span>}
    </p>
  );
}

/** Which ending the closing sentence tells, for tests and specs. */
const OUTCOME_IDS: Record<WorkflowRunState["status"], string> = {
  running: "wf-run-live",
  completed: "wf-run-done",
  failed: "wf-run-error",
  cancelled: "wf-run-cancelled",
};

export const WorkflowRun = memo(function WorkflowRun({
  run,
  onRerun,
  onCancel,
  store = activityDisclosure,
}: {
  run: WorkflowRunState;
  /** Start the same workflow again with the same args. */
  onRerun?: (run: WorkflowRunState) => void;
  /** Send ``cancel_workflow``: the runner rejects the open agent calls
   *  and the workflow winds down. */
  onCancel?: (run: WorkflowRunState) => void;
  store?: ActivityDisclosure;
}) {
  const panel = WorkflowPanel.of(run);
  const [open, setOpen] = useActivityOpen(panel.key, store);
  const bodyId = useId();
  const live = run.status === "running";
  const now = useTicking(live);
  const end = run.endedAtMs ?? (live ? now : null);
  const elapsed = end === null ? null : formatElapsed(end - run.startedAtMs);
  const outcome = panel.outcome;
  const rerun = panel.canRerun ? onRerun : undefined;
  const cancel = panel.canCancel ? onCancel : undefined;
  return (
    <div
      className={`activity-group workflow-run${live ? " running" : ""}${panel.failedCount > 0 ? " failed" : ""}${open ? " open" : ""}`}
      data-status={run.status}
      data-workflow-run={run.workflowRunId}
    >
      <div className="workflow-run-head">
        <button
          type="button"
          className="activity-head"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
        >
          <HeadStatus panel={panel} />
          {elapsed && <span className="activity-meta">{elapsed}</span>}
          <span className="activity-chevron" aria-hidden="true">
            <ChevronIcon size={10} down={open} />
          </span>
        </button>
        {(rerun || cancel) && (
          <span className="workflow-run-actions">
            {cancel && (
              <Button size="sm" data-testid="wf-cancel" title="Stop the workflow" onClick={() => cancel(run)}>
                Stop
              </Button>
            )}
            {rerun && (
              <Button size="sm" data-testid="wf-rerun" title="Run it again with the same args" onClick={() => rerun(run)}>
                Re-run
              </Button>
            )}
          </span>
        )}
      </div>
      {!open && <Preview panel={panel} outcome={outcome} />}
      <div id={bodyId} className="workflow-run-body" hidden={!open}>
        {open && (
          <>
            {panel.sections.map((section) => (
              <PhaseForms key={section.phase.phaseId} section={section} headed={panel.headed} />
            ))}
            {panel.forms.length === 0 && live && <p className="workflow-run-note">Starting {run.name}…</p>}
            {outcome && (
              <p className="workflow-run-note workflow-run-outcome" data-testid={OUTCOME_IDS[run.status]}>
                {outcome}
              </p>
            )}
            {run.result !== undefined && <RunResult result={run.result} />}
          </>
        )}
      </div>
    </div>
  );
});
