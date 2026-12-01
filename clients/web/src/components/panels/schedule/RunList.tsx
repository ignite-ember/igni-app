/** A scheduled task's runs, newest first: when each fired, how it went,
 *  how long it took and what it spent. A run whose chat is kept opens it;
 *  one whose chat retention dropped stays as a record without a link. */

import { fireTimeLabel } from "../../../chat/scheduledRunGroups";
import type { ScheduledRun } from "../../../protocol/scheduledRuns";
import { HeroChip } from "../../page/HeroChip";
import { OUTCOME_LABEL, clampNote, formatDuration, formatTokens } from "./runView";

function RunFacts({ run }: { run: ScheduledRun }) {
  const clamp = clampNote(run);
  return (
    <>
      <span className="task-run-when">{fireTimeLabel(run.firedAt) || run.title}</span>
      <HeroChip>{OUTCOME_LABEL[run.outcome]}</HeroChip>
      {formatDuration(run.durationSeconds) && (
        <span className="task-run-meta">{formatDuration(run.durationSeconds)}</span>
      )}
      {formatTokens(run.tokens) && <span className="task-run-meta">{formatTokens(run.tokens)}</span>}
      {clamp && <span className="task-run-clamp">{clamp}</span>}
      {run.sessionDeleted && <span className="task-run-meta">chat no longer kept</span>}
    </>
  );
}

export function RunList({
  runs,
  live = true,
  onOpen,
}: {
  runs: readonly ScheduledRun[];
  /** The task will run again. */
  live?: boolean;
  /** Opens a run's chat. */
  onOpen: (sessionId: string) => void;
}) {
  if (runs.length === 0)
    return <p className="detail-note">{live ? "No runs yet — the first fires at its next run time." : "No runs recorded."}</p>;
  return (
    <ul className="task-runs">
      {runs.map((run) => {
        const linked = !run.sessionDeleted && !!run.sessionId;
        return (
          <li key={run.runId} className="task-run">
            {linked ? (
              <button
                type="button"
                className="task-run-row is-link"
                aria-label={`Open run ‘${run.title || fireTimeLabel(run.firedAt)}’`}
                title={run.detail || undefined}
                onClick={() => onOpen(run.sessionId)}
              >
                <RunFacts run={run} />
              </button>
            ) : (
              <div className="task-run-row" title={run.detail || undefined}>
                <RunFacts run={run} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
