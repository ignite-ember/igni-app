/**
 * A workflow run in the transcript: one agent call's form after
 * another, stacked the way consecutive activity groups are, with a
 * quiet line per phase when there is more than one, and how the run
 * ended in a sentence under them.
 *
 * Each form is the conversation's own ``ActivityGroupView`` fed that
 * call's steps (see ``chat/workflowPanel.ts``), so a workflow reads as
 * the same thing a single agent's turn and a team's sub-agents do.
 */

import { memo, useState } from "react";

import type { WorkflowRunState } from "../chat/workflowRun";
import { WorkflowPanel, type WorkflowPhaseSection, type WorkflowStepForm } from "../chat/workflowPanel";
import { ActivityGroupView } from "./chatItems/ActivityGroupView";
import { ChevronIcon } from "./Icons";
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
}: {
  run: WorkflowRunState;
  /** Start the same workflow again with the same args. */
  onRerun?: (run: WorkflowRunState) => void;
  /** Send ``cancel_workflow``: the runner rejects the open agent calls
   *  and the workflow winds down. */
  onCancel?: (run: WorkflowRunState) => void;
}) {
  const panel = WorkflowPanel.of(run);
  const outcome = panel.outcome;
  const rerun = panel.canRerun ? onRerun : undefined;
  const cancel = panel.canCancel ? onCancel : undefined;
  return (
    <div className="workflow-run" data-status={run.status}>
      <p className="workflow-run-name">
        Workflow <span className="workflow-run-name-text">{run.name}</span>
      </p>
      {panel.sections.map((section) => (
        <PhaseForms key={section.phase.phaseId} section={section} headed={panel.headed} />
      ))}
      {panel.forms.length === 0 && run.status === "running" && <p className="workflow-run-note">Starting…</p>}
      {outcome && (
        <p className="workflow-run-note" data-testid={OUTCOME_IDS[run.status]}>
          {outcome}
        </p>
      )}
      {run.result !== undefined && <RunResult result={run.result} />}
      {(rerun || cancel) && (
        <div className="workflow-run-actions">
          {rerun && (
            <Button size="sm" data-testid="wf-rerun" title="Run it again with the same args" onClick={() => rerun(run)}>
              Re-run
            </Button>
          )}
          {cancel && (
            <Button size="sm" data-testid="wf-cancel" onClick={() => cancel(run)}>
              Cancel
            </Button>
          )}
        </div>
      )}
    </div>
  );
});
