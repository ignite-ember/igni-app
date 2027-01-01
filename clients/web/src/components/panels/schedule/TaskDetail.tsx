/** One scheduled task's own page: what it asks, when it runs, how its runs
 *  treat approvals, its runs, and all of what its last run said — however
 *  long. Against a backend without run chats, the mode and the runs are
 *  left out and the page reads as it did. */

import { useEffect, useState } from "react";

import { usePhoneLayout } from "../../../mobile";
import type { IgniClient } from "../../../protocol/client";
import { RUN_MODES, ScheduledRuns, type RunMode, type ScheduledRun } from "../../../protocol/scheduledRuns";
import { ClockIcon, XIcon } from "../../Icons";
import { PlainMarkdown } from "../../markdown/PlainMarkdown";
import { Button } from "../../page/Button";
import { PlayGlyph } from "../../page/CardAction";
import { DetailFacts } from "../../page/DetailFacts";
import { DetailMarkdown } from "../../page/DetailMarkdown";
import { DetailSection } from "../../page/DetailSection";
import { EntityHero } from "../../page/EntityHero";
import { HeroChip } from "../../page/HeroChip";
import { CopyTextButton, MonoBlock } from "../MonoBlock";
import { RunList } from "./RunList";
import { RunModeControl } from "./RunModeControl";
import { TaskEditor } from "./TaskEditor";
import { secretsLabel } from "../../SecretsPicker";
import { modeLabel, policyNote } from "./runView";
import {
  dueOf,
  formatWhen,
  isLive,
  looksLikeMarkdown,
  seriesOf,
  taskName,
  whenLabel,
  type ScheduledTask,
} from "./scheduleView";

/** How often the open task's runs are asked for again. */
export const RUNS_POLL_MS = 5_000;

/** The task's run mode, when the backend keeps one. */
function runModeOf(task: ScheduledTask): RunMode | null {
  return RUN_MODES.find((m) => m === task.permission_mode) ?? null;
}

/** The task's runs, asked for again every {@link RUNS_POLL_MS}; ``null``
 *  while unknown and from a backend that cannot list them. */
function useTaskRuns(client: IgniClient, taskId: string): ScheduledRun[] | null {
  const [runs, setRuns] = useState<ScheduledRun[] | null>(null);
  useEffect(() => {
    if (!taskId) return;
    let alive = true;
    const load = () =>
      void ScheduledRuns.fetch(client, taskId).then((next) => {
        if (alive) setRuns(next);
      });
    load();
    const t = setInterval(load, RUNS_POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [client, taskId]);
  return runs;
}

/** The fact a task's time is: still to come, past, or never reached. */
function whenFact(status: string): string {
  if (isLive(status)) return "Next run";
  return status === "cancelled" ? "Was due" : "Last run";
}

interface RunResult {
  run_id?: string;
  result?: string;
}

/** A run's answer or a task's result: markdown when it is, else mono. */
function Output({ text }: { text: string }) {
  return looksLikeMarkdown(text) ? (
    <DetailMarkdown>
      <PlainMarkdown text={text} />
    </DetailMarkdown>
  ) : (
    <MonoBlock text={text} label="Output" />
  );
}

export function TaskDetail({
  task,
  client,
  onCancel,
  onChanged = async () => {},
  onOpenRun = () => {},
}: {
  task: ScheduledTask;
  client: IgniClient;
  onCancel: () => Promise<void>;
  /** The task changed here: the list asks for it again. */
  onChanged?: () => Promise<void>;
  /** Leaves the page for a run's chat. */
  onOpenRun?: (sessionId: string) => void;
}) {
  const runs = useTaskRuns(client, seriesOf(task));
  const [modeBusy, setModeBusy] = useState(false);
  const [modeError, setModeError] = useState("");
  // The mode just set, until the next poll of the task carries it.
  const [modeSet, setModeSet] = useState<RunMode | null>(null);
  const savedMode = runModeOf(task);
  const mode = modeSet ?? savedMode;

  useEffect(() => {
    if (modeSet !== null && modeSet === savedMode) setModeSet(null);
  }, [modeSet, savedMode]);

  // Only the person sets a mode, here: Auto is never set for them.
  const pickMode = async (next: RunMode) => {
    const id = task.id;
    if (!id) return;
    setModeBusy(true);
    setModeError("");
    try {
      await client.rpc("set_scheduled_task_mode", { task_id: id, permission_mode: next });
      setModeSet(next);
      await onChanged();
    } catch (e) {
      setModeError(e instanceof Error ? e.message : String(e));
    } finally {
      setModeBusy(false);
    }
  };

  const [running, setRunning] = useState(false);
  const [runAnswer, setRunAnswer] = useState<string | null>(null);
  const [runError, setRunError] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [editing, setEditing] = useState(false);
  const phone = usePhoneLayout();
  const status = task.status || "pending";
  const live = isLive(status);
  const result = task.result ?? "";
  const error = task.error ?? "";

  const runNow = async () => {
    if (!task.description) return;
    setRunning(true);
    setRunError("");
    try {
      if (task.workflow) {
        // A workflow task runs its workflow now, as it would at its time.
        const started = await client.rpc<{ workflow_run_id?: string }>("run_workflow", {
          name: task.workflow,
          args: task.workflow_args ?? {},
          ...(task.secrets !== undefined ? { secrets: task.secrets } : {}),
        });
        setRunAnswer(`Started ${task.workflow} (run ${started?.workflow_run_id ?? "?"}); it goes on in this session's chat.`);
        return;
      }
      const r = await client.rpc<RunResult>("execute_scheduled_task", { description: task.description });
      setRunAnswer(r?.result ?? "");
    } catch (e) {
      setRunError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  const cancel = async () => {
    // The phone asks first: nothing is under way while it does.
    if (!phone) setCancelling(true);
    try {
      await onCancel();
    } finally {
      setCancelling(false);
    }
  };

  // Only a task still to run can be changed (``update_scheduled_task``).
  const canEdit = status === "pending" && !!task.id;

  const editor = editing && (
    <TaskEditor
      client={client}
      task={task}
      onCancel={() => setEditing(false)}
      onSaved={() => {
        setEditing(false);
        void onChanged();
      }}
    />
  );
  // On a phone the form is a sheet over the task's page.
  if (editor && !phone)
    return (
      <div className="entity-detail task-detail">
        <DetailSection title="Change the task">{editor}</DetailSection>
      </div>
    );

  return (
    <div className="entity-detail task-detail">
      {editor}
      <EntityHero
        name={taskName(task)}
        icon={
          <span className="entity-glyph" style={{ width: 52, height: 52 }}>
            <ClockIcon size={22} />
          </span>
        }
        meta={
          <>
            <span className="entity-meta">{task.recurrence || "once"}</span>
            {dueOf(task) && (
              <span className="entity-meta">
                {whenLabel(status)} {formatWhen(dueOf(task))}
              </span>
            )}
            {task.time_zone && <span className="entity-meta">{task.time_zone}</span>}
          </>
        }
        chips={<HeroChip>{status}</HeroChip>}
        actions={
          <>
            <Button
              variant="primary"
              icon={<PlayGlyph size={10} />}
              busy={running}
              disabled={!task.description}
              onClick={() => void runNow()}
              title="Run what this task asks, now, in this session"
            >
              Run now
            </Button>
            {canEdit && (
              <Button onClick={() => setEditing(true)} title="Change what it runs, when, and with which secrets">
                Edit
              </Button>
            )}
            {live && task.id && (
              <Button variant="danger" icon={<XIcon size={11} />} busy={cancelling} onClick={() => void cancel()}>
                {/* "Cancel" alone is how iOS backs out of a page. */}
                {phone ? "Cancel task" : "Cancel"}
              </Button>
            )}
          </>
        }
      />
      <DetailSection title="Task">
        <DetailFacts
          facts={[
            !!task.id && { label: "ID", value: task.id, mono: true },
            { label: "Schedule", value: task.recurrence || "Once" },
            !!dueOf(task) && { label: whenFact(status), value: formatWhen(dueOf(task)) },
            !!task.time_zone && { label: "Time zone", value: task.time_zone },
            !!task.workflow && { label: "Workflow", value: task.workflow, mono: true },
            !!task.retries && { label: "Retries", value: String(task.retries) },
            task.secrets !== undefined && { label: "Secrets", value: secretsLabel(task.secrets) },
            !!mode && !live && { label: "Run mode", value: modeLabel(mode) },
            !!task.created_at && { label: "Created", value: formatWhen(task.created_at) },
          ]}
        />
      </DetailSection>
      {mode && live && (
        <DetailSection title="Run mode">
          <RunModeControl
            mode={mode}
            busy={modeBusy}
            error={modeError}
            policy={policyNote(runs ?? [])}
            onPick={(next) => void pickMode(next)}
          />
        </DetailSection>
      )}
      {runs && (
        <DetailSection title="Runs" count={runs.length}>
          <RunList runs={runs} live={live} onOpen={onOpenRun} />
        </DetailSection>
      )}
      {(running || runAnswer !== null || runError) && (
        <DetailSection
          title="Run now"
          actions={runAnswer ? <CopyTextButton text={runAnswer} label="Copy the run's answer" /> : undefined}
        >
          {running && <p className="detail-note">Running…</p>}
          {runError && <MonoBlock text={runError} tone="danger" label="Run error" />}
          {!running && runAnswer !== null && (runAnswer ? <Output text={runAnswer} /> : <p className="detail-note">The run said nothing.</p>)}
        </DetailSection>
      )}
      {error && (
        <DetailSection title="Error" actions={<CopyTextButton text={error} label="Copy the error" />}>
          <MonoBlock text={error} tone="danger" label="Error" />
        </DetailSection>
      )}
      {result ? (
        <DetailSection title="Output" actions={<CopyTextButton text={result} label="Copy the output" />}>
          <Output text={result} />
        </DetailSection>
      ) : (
        !error && (
          <DetailSection title="Output">
            <p className="detail-note">
              {status === "cancelled" ? "Cancelled before it ran." : "No output yet — this task hasn't run."}
            </p>
          </DetailSection>
        )
      )}
    </div>
  );
}
