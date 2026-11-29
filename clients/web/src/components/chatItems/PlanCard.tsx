/**
 * A plan submitted through ``exit_plan_mode``: one quiet card — the
 * plan's title and its state in the header row, the plan's own text,
 * the checklist it ticks off, and, while it waits, the two decisions.
 * Deciding hides the buttons but keeps the plan: it is part of the
 * conversation.
 */

import { memo } from "react";

import type { PlanItem } from "../../chat/chatItem";
import { PlanTaskList, type PlanTask } from "../../chat/planTasks";
import { ListTreeIcon } from "../Icons";
import { PlainMarkdown } from "../markdown/PlainMarkdown";
import { Button } from "../page/Button";
import "./PlanCard.css";

/** A step's own mark: a tick, a dot, an empty ring. */
function taskMarker(status: PlanTask["status"]): string {
  return status === "completed" ? "✓" : status === "in_progress" ? "●" : "○";
}

function PlanTasks({ tasks }: { tasks: PlanTask[] }) {
  return (
    <ul className="plan-card-tasks">
      {tasks.map((task, idx) => (
        <li key={`${task.content}-${idx}`} className={`plan-card-task plan-card-task--${task.status}`}>
          <span className="plan-card-task-marker" aria-hidden="true">
            {taskMarker(task.status)}
          </span>
          <span className="plan-card-task-text">{PlanTaskList.labelOf(task)}</span>
        </li>
      ))}
    </ul>
  );
}

/** The plan's state, as the chip in the header row. A pending plan says
 *  it is waiting; a decided one says what was decided. */
const STATE_TEXT: Record<PlanItem["state"], string> = {
  pending: "Awaiting review",
  approved: "Plan approved",
  dismissed: "Plan dismissed",
};

export const PlanCard = memo(function PlanCard({
  item,
  onApprove,
  onReject,
}: {
  item: PlanItem;
  onApprove: (id: number) => void;
  onReject: (id: number) => void;
}) {
  const isFinal = item.state !== "pending";
  return (
    <div className={`plan-card plan-card--${item.state} plan-panel plan-panel--${item.state}`}>
      <div className="plan-card-head plan-panel-head">
        <span className="plan-card-badge plan-panel-glyph" aria-hidden="true">
          <ListTreeIcon size={13} />
        </span>
        <span className="plan-card-title plan-panel-title">Plan</span>
        {item.state === "pending" ? (
          <span className="plan-card-state plan-panel-chip plan-panel-chip--pending">
            {STATE_TEXT.pending}
          </span>
        ) : (
          <span
            className={`plan-card-footer plan-card-footer--${item.state} plan-panel-chip plan-panel-chip--${item.state}`}
            aria-live="polite"
          >
            {STATE_TEXT[item.state]}
          </span>
        )}
      </div>
      <div className="plan-card-body plan-panel-body">
        <PlainMarkdown text={item.plan} />
      </div>
      {item.tasks.length > 0 ? <PlanTasks tasks={item.tasks} /> : null}
      {item.state === "pending" ? (
        <div className="plan-card-actions plan-panel-actions">
          <Button
            variant="primary"
            className="plan-card-btn plan-card-btn--approve"
            onClick={() => onApprove(item.id)}
            title="Exit plan mode and let the agent execute this plan."
          >
            Approve &amp; exit plan mode
          </Button>
          <Button
            className="plan-card-btn plan-card-btn--reject"
            onClick={() => onReject(item.id)}
            title="Dismiss this plan. Stay in plan mode — type your feedback to ask for revisions."
          >
            Refine
          </Button>
        </div>
      ) : null}
      {isFinal ? null : (
        <div className="plan-card-hint plan-panel-hint">
          The agent is paused. Approve to exit plan mode and execute, or refine to keep iterating.
        </div>
      )}
    </div>
  );
});
