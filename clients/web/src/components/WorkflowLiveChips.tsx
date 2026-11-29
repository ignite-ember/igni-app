/** The workflows still running whose containers are out of view, as
 *  chips just above the composer: a click brings the run into view. */

import type { LiveWorkflowRow } from "../chat/workflowPanel";
import { WorkflowPanel } from "../chat/workflowPanel";
import { Button } from "./page/Button";

/** Whether the run's container shows in the scroller: drawn, and
 *  overlapping it. Before there is a scroller, every run counts as shown. */
export function workflowInView(scroller: HTMLElement | null, workflowRunId: string): boolean {
  if (!scroller) return true;
  const node = [...scroller.querySelectorAll<HTMLElement>(".workflow-run")].find(
    (el) => el.dataset.workflowRun === workflowRunId,
  );
  if (!node) return false;
  const box = node.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  return box.bottom > view.top && box.top < view.bottom;
}

export function WorkflowLiveChips({
  runs,
  onJump,
  raised = false,
}: {
  runs: readonly LiveWorkflowRow[];
  /** Scroll the transcript to the run's row. */
  onJump: (row: number) => void;
  /** The scroll-to-latest button is showing: sit above it. */
  raised?: boolean;
}) {
  if (runs.length === 0) return null;
  return (
    <div className={`workflow-live-chips${raised ? " raised" : ""}`} role="group" aria-label="Running workflows">
      {runs.map(({ row, run }) => {
        const text = WorkflowPanel.of(run).chipText;
        return (
          <Button
            key={run.workflowRunId}
            size="sm"
            className="workflow-live-chip"
            label={`Show ${text}`}
            title={`Show the ${run.name} workflow`}
            onClick={() => onJump(row)}
          >
            {text}
            <span className="activity-live-dot" aria-hidden="true" />
          </Button>
        );
      })}
    </div>
  );
}
