/** One scheduled task's runs in the sidebar: a collapsible header naming
 *  the task and how many runs it keeps, and a row per run — its fire time
 *  and how it stands — drawn as the chat rows are. */

import type { ScheduledRunIndex } from "../chat/scheduledRunIndex";
import { groupMark, runMark, runRowLabel, type RunGroup, type RunMark } from "../chat/scheduledRunGroups";
import { CheckIcon, ChevronIcon, ClockIcon, XIcon } from "./Icons";

/** What each mark says, to a screen reader and in the tooltip. */
export const RUN_MARK_TEXT: Record<RunMark, string> = {
  running: "Working",
  waiting: "Needs you: waiting for your answer",
  succeeded: "Finished",
  failed: "Failed",
  gave_up: "Gave up: nobody answered",
};

function Mark({ mark }: { mark: RunMark }) {
  const text = RUN_MARK_TEXT[mark];
  if (mark === "running") return <span className="session-running" role="img" aria-label={text} title={text} />;
  if (mark === "waiting")
    return (
      <span className="session-waiting" role="img" aria-label={text} title={text}>
        needs you
      </span>
    );
  if (mark === "gave_up")
    return (
      <span className="session-run-gave-up" role="img" aria-label={text} title={text}>
        gave up
      </span>
    );
  return (
    <span className={`session-run-mark session-run-mark--${mark}`} role="img" aria-label={text} title={text}>
      {mark === "succeeded" ? <CheckIcon size={10} /> : <XIcon size={10} />}
    </span>
  );
}

export function RunGroupView({
  group,
  expanded,
  onToggle,
  currentId,
  runs,
  onPick,
}: {
  group: RunGroup;
  expanded: boolean;
  onToggle: () => void;
  currentId: string;
  /** How each run ended; absent, the rows show only what is live. */
  runs?: ScheduledRunIndex;
  onPick: (sessionId: string) => void;
}) {
  const live = expanded ? null : groupMark(group.runs);
  return (
    <div className="session-group session-group--runs">
      <div className="session-group-head">
        <button
          type="button"
          className="session-group-toggle"
          aria-expanded={expanded}
          aria-label={`${group.name}, scheduled task, ${group.runs.length} runs`}
          onClick={onToggle}
        >
          <span className="session-group-chevron" aria-hidden="true">
            <ChevronIcon down={expanded} size={12} />
          </span>
          <span className="session-group-clock" aria-hidden="true">
            <ClockIcon size={12} />
          </span>
          <span className="session-group-name" title={group.name}>
            {group.name}
          </span>
          <span className="session-group-count" aria-hidden="true">
            ({group.runs.length})
          </span>
        </button>
        {live && <Mark mark={live} />}
      </div>
      {expanded &&
        group.runs.map((s) => {
          const current = s.session_id === currentId;
          const mark = runMark(s, runs?.of(s.session_id));
          const unread = !!s.unread && !current && mark !== "running" && mark !== "waiting";
          return (
            <div
              key={s.session_id}
              className={`session-item session-item--run${current ? " current" : ""}${unread ? " unread" : ""}`}
              title={s.name}
              onClick={() => onPick(s.session_id)}
            >
              <span className="session-name">{runRowLabel(s)}</span>
              {mark && <Mark mark={mark} />}
              {unread && (
                <span className="session-unread" role="img" aria-label="New reply" title="Finished — not opened yet" />
              )}
            </div>
          );
        })}
    </div>
  );
}
