/** A scheduled task, made or changed in place on the Scheduled tasks
 *  page: what it runs (a prompt, or a workflow with its input), when (in
 *  words as ``/schedule`` reads them, or cron), in which time zone, how
 *  many times a failed run is tried again, how its runs treat approvals,
 *  and which of the VM's secrets they may use.
 *
 *  A program can schedule Execute or Don't ask only; Auto is the person's, set
 *  here through ``set_scheduled_task_mode`` once the task is saved. */

import { useEffect, useId, useState } from "react";
import "./TaskEditor.css";

import { PhoneTaskForm, usePhoneLayout } from "../../../mobile";
import type { IgniClient } from "../../../protocol/client";
import type { RunMode } from "../../../protocol/scheduledRuns";
import { WirePayload } from "../../../protocol/wirePayload";
import { Button } from "../../page/Button";
import { SecretsPicker, useSecretNames, type SecretChoice } from "../../SecretsPicker";
import { TimeZonePicker, localTimeZone } from "../../TimeZonePicker";
import { RUN_MODE_OPTIONS } from "./runView";
import type { ScheduledTask } from "./scheduleView";

/** The most retries igni takes. */
export const MAX_RETRIES = 5;

export interface TaskDraft {
  runs: "prompt" | "workflow";
  /** The prompt; for a workflow, the name the task is listed under. */
  description: string;
  workflow: string;
  /** The workflow's input, as JSON text. */
  workflowArgs: string;
  whenKind: "words" | "cron";
  when: string;
  cron: string;
  timeZone: string;
  retries: number;
  mode: RunMode;
  secrets: SecretChoice;
}

/** ``recurrence`` reads ``cron 0 9 * * 1-5`` for a cron task. */
const CRON_RECURRENCE = /^cron\s+(.+)$/;

/** A draft for ``task``, or an empty one for a new task. */
export function draftOf(task?: ScheduledTask): TaskDraft {
  const cron = CRON_RECURRENCE.exec(task?.recurrence ?? "")?.[1] ?? "";
  const mode = (RUN_MODE_OPTIONS.find((o) => o.value === task?.permission_mode)?.value ?? "default") as RunMode;
  return {
    runs: task?.workflow ? "workflow" : "prompt",
    description: task?.description ?? "",
    workflow: task?.workflow ?? "",
    workflowArgs: task?.workflow_args && Object.keys(task.workflow_args).length ? JSON.stringify(task.workflow_args, null, 2) : "{}",
    whenKind: cron ? "cron" : "words",
    when: cron ? "" : task?.recurrence || task?.scheduled_at || "",
    cron,
    timeZone: task?.time_zone || localTimeZone(),
    retries: task?.retries ?? 0,
    mode,
    secrets: task?.secrets ?? null,
  };
}

/** What stops the draft from being saved, or ``""``. */
export function problemOf(d: TaskDraft): string {
  if (d.runs === "prompt" && !d.description.trim()) return "Say what the task should do.";
  if (d.runs === "workflow" && !d.workflow) return "Pick a workflow.";
  if (d.runs === "workflow") {
    try {
      if (!WirePayload.isRecord(JSON.parse(d.workflowArgs || "{}"))) return "The workflow's input must be a JSON object.";
    } catch {
      return "The workflow's input is not valid JSON.";
    }
  }
  if (d.whenKind === "words" && !d.when.trim()) return "Say when it runs.";
  if (d.whenKind === "cron" && d.cron.trim().split(/\s+/).length !== 5)
    return "A cron expression has five fields: minute, hour, day, month, weekday.";
  return "";
}

/** The ``create_scheduled_task`` / ``update_scheduled_task`` arguments,
 *  every field given (an update replaces the task's). Auto goes as Execute:
 *  it is set after, by the window. */
export function argsOf(d: TaskDraft): Record<string, unknown> {
  const workflow = d.runs === "workflow";
  return {
    description: d.description.trim() || (workflow ? d.workflow : ""),
    when: d.whenKind === "words" ? d.when.trim() : "",
    cron: d.whenKind === "cron" ? d.cron.trim().replace(/\s+/g, " ") : "",
    time_zone: d.timeZone,
    retries: d.retries,
    secrets: d.secrets,
    workflow: workflow ? d.workflow : "",
    workflow_args: workflow ? (JSON.parse(d.workflowArgs || "{}") as Record<string, unknown>) : {},
    permission_mode: d.mode === "bypassPermissions" ? "default" : d.mode,
  };
}

/** The workflows the project has, by name; ``[]`` when it cannot list them. */
function useWorkflowNames(client: Pick<IgniClient, "rpc">): string[] {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    client
      .rpc<unknown>("list_workflows")
      .then((r) => {
        if (!alive || !Array.isArray(r)) return;
        setNames(
          r.flatMap((w) => (WirePayload.isRecord(w) && typeof w.name === "string" ? [w.name] : [])).sort(),
        );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [client]);
  return names;
}

/** A row of choices drawn as igni's segmented control. */
function Choice<K extends string | number>({
  label,
  options,
  current,
  onPick,
}: {
  label: string;
  options: readonly { key: K; label: string; title?: string }[];
  current: K;
  onPick: (key: K) => void;
}) {
  return (
    <div className="backend-switch-control task-editor-choice" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.key)}
          type="button"
          role="radio"
          aria-checked={current === o.key}
          title={o.title}
          className={`backend-switch-option${current === o.key ? " active" : ""}`}
          onClick={() => onPick(o.key)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function TaskEditor({
  client,
  task,
  onSaved,
  onCancel,
}: {
  client: Pick<IgniClient, "rpc">;
  /** The task changed; left out, a new task is made. */
  task?: ScheduledTask;
  onSaved: (task: ScheduledTask) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<TaskDraft>(() => draftOf(task));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tried, setTried] = useState(false);
  const secretNames = useSecretNames(client);
  const workflows = useWorkflowNames(client);
  const id = useId();
  const set = <K extends keyof TaskDraft>(key: K, value: TaskDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const problem = problemOf(draft);
  const editing = !!task?.id;
  const phone = usePhoneLayout();

  const save = async () => {
    setTried(true);
    if (problem) return;
    setBusy(true);
    setError("");
    try {
      const args = argsOf(draft);
      if (editing && draft.mode === (task?.permission_mode ?? "default")) args.permission_mode = null;
      // An older backend refuses fields it does not know: leave out what
      // this draft does not use.
      if (secretNames === undefined) delete args.secrets;
      const saved = await client.rpc<ScheduledTask>(
        editing ? "update_scheduled_task" : "create_scheduled_task",
        editing ? { task_id: task?.id, ...args } : args,
      );
      let done = saved;
      if (draft.mode === "bypassPermissions" && saved?.permission_mode !== "bypassPermissions" && saved?.id)
        done = await client.rpc<ScheduledTask>("set_scheduled_task_mode", {
          task_id: saved.id,
          permission_mode: "bypassPermissions",
        });
      onSaved(done ?? saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (phone)
    return (
      <PhoneTaskForm
        draft={draft}
        onChange={set}
        workflows={workflows}
        secretNames={secretNames}
        maxRetries={MAX_RETRIES}
        editing={editing}
        busy={busy}
        problem={error || (tried ? problem : "")}
        onSave={() => void save()}
        onCancel={onCancel}
      />
    );

  return (
    <form
      className="task-editor"
      aria-label={editing ? "Change the task" : "New task"}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="task-editor-field">
        <span className="task-editor-label" id={`${id}-runs`}>
          It runs
        </span>
        <Choice
          label="It runs"
          options={[
            { key: "prompt", label: "A prompt" },
            { key: "workflow", label: "A workflow" },
          ]}
          current={draft.runs}
          onPick={(v) => set("runs", v)}
        />
      </div>

      {draft.runs === "prompt" ? (
        <label className="task-editor-field">
          <span className="task-editor-label">What to do</span>
          <textarea
            className="task-editor-input task-editor-area"
            rows={3}
            value={draft.description}
            placeholder="Summarise new vendor findings for the risk team"
            onChange={(e) => set("description", e.currentTarget.value)}
          />
        </label>
      ) : (
        <>
          <label className="task-editor-field">
            <span className="task-editor-label">Workflow</span>
            <span className="task-editor-select">
              <select
                className="task-editor-input"
                value={draft.workflow}
                onChange={(e) => set("workflow", e.currentTarget.value)}
              >
                <option value="">Pick a workflow</option>
                {[...new Set([...workflows, ...(draft.workflow ? [draft.workflow] : [])])].map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </span>
          </label>
          <label className="task-editor-field">
            <span className="task-editor-label">Its input (JSON)</span>
            <textarea
              className="task-editor-input task-editor-area is-mono"
              rows={3}
              spellCheck={false}
              value={draft.workflowArgs}
              onChange={(e) => set("workflowArgs", e.currentTarget.value)}
            />
          </label>
          <label className="task-editor-field">
            <span className="task-editor-label">Listed as</span>
            <input
              className="task-editor-input"
              value={draft.description}
              placeholder={draft.workflow || "The workflow's name"}
              onChange={(e) => set("description", e.currentTarget.value)}
            />
          </label>
        </>
      )}

      <div className="task-editor-field">
        <span className="task-editor-label">When</span>
        <Choice
          label="When"
          options={[
            { key: "words", label: "In words" },
            { key: "cron", label: "Cron" },
          ]}
          current={draft.whenKind}
          onPick={(v) => set("whenKind", v)}
        />
        {draft.whenKind === "words" ? (
          <input
            className="task-editor-input"
            aria-label="When, in words"
            value={draft.when}
            placeholder="every weekday at 9am, in 30 minutes…"
            onChange={(e) => set("when", e.currentTarget.value)}
          />
        ) : (
          <input
            className="task-editor-input is-mono"
            aria-label="Cron expression"
            value={draft.cron}
            placeholder="0 9 * * 1-5"
            spellCheck={false}
            onChange={(e) => set("cron", e.currentTarget.value)}
          />
        )}
      </div>

      <div className="task-editor-field">
        <label className="task-editor-label" htmlFor={`${id}-tz`}>
          Time zone
        </label>
        <TimeZonePicker id={`${id}-tz`} value={draft.timeZone} onChange={(z) => set("timeZone", z)} />
      </div>

      <div className="task-editor-field">
        <span className="task-editor-label">Retries after a failed run</span>
        <Choice
          label="Retries after a failed run"
          options={Array.from({ length: MAX_RETRIES + 1 }, (_, n) => ({ key: n, label: String(n) }))}
          current={draft.retries}
          onPick={(v) => set("retries", v)}
        />
      </div>

      <div className="task-editor-field">
        <span className="task-editor-label">Approvals</span>
        <Choice
          label="Approvals"
          options={RUN_MODE_OPTIONS.map((o) => ({ key: o.value, label: o.label, title: o.desc }))}
          current={draft.mode}
          onPick={(v) => set("mode", v)}
        />
      </div>

      {secretNames !== undefined && (
        <div className="task-editor-field">
          <span className="task-editor-label">Secrets its runs may use</span>
          <SecretsPicker
            names={secretNames}
            value={draft.secrets}
            onChange={(v) => set("secrets", v)}
            label="Secrets its runs may use"
          />
        </div>
      )}

      {(tried && problem) || error ? (
        <p className="detail-note is-danger" role="alert">
          {error || problem}
        </p>
      ) : null}

      <div className="task-editor-actions">
        <Button variant="primary" type="submit" busy={busy}>
          {editing ? "Save" : "Schedule"}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
