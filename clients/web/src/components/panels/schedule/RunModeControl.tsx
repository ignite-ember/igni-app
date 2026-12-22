/** A scheduled task's run mode — Execute, Auto, Don't ask — as the person sets it
 *  on the task's page. Only igni's window may call
 *  ``set_scheduled_task_mode``, so this control is the one way a task's
 *  runs come to go without asking. */

import type { RunMode } from "../../../protocol/scheduledRuns";
import { RUN_MODE_OPTIONS } from "./runView";

export function RunModeControl({
  mode,
  busy = false,
  error = "",
  policy = "",
  onPick,
}: {
  /** The mode the task holds now. */
  mode: RunMode;
  /** A change is on its way. */
  busy?: boolean;
  /** Why the last change failed; empty when it did not. */
  error?: string;
  /** What the organisation's policy did to the latest run; empty for nothing. */
  policy?: string;
  onPick: (mode: RunMode) => void;
}) {
  return (
    <div className="run-mode">
      <div className="backend-switch-control run-mode-control" role="radiogroup" aria-label="Run mode">
        {RUN_MODE_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={mode === o.value}
            className={`backend-switch-option${mode === o.value ? " active" : ""}`}
            title={o.desc}
            disabled={busy}
            onClick={() => {
              if (o.value !== mode) onPick(o.value);
            }}
          >
            {o.label}
          </button>
        ))}
      </div>
      <dl className="run-mode-help">
        {RUN_MODE_OPTIONS.map((o) => (
          <div key={o.value} className={`run-mode-line${mode === o.value ? " is-current" : ""}`}>
            <dt>{o.label}</dt>
            <dd>{o.desc}</dd>
          </div>
        ))}
      </dl>
      {policy && (
        <p className="detail-note run-mode-policy" role="note">
          {policy}
        </p>
      )}
      {error && (
        <p className="detail-note is-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
