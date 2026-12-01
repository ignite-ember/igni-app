/**
 * Canned scheduled runs (igni-core #89): two tasks, their run chats as the
 * session list tags them, their run records, a run chat's stored history
 * and the pushes a run sends. ``?demo=schedule`` draws them; other demos
 * may reuse them, so everything here is exported.
 */

import type { SessionEntry } from "../../components/Sidebar";
import type { ScheduledTask } from "../../components/panels/schedule/scheduleView";
import type { HITLRequest } from "../../protocol/messages";
import type { SchedulerEvent } from "../../protocol/pushChannels";

/** The nightly task's series id. */
export const NIGHTLY_TASK = "a1b2c3d4";
/** The weekly task's series id. */
export const WEEKLY_TASK = "e5f6a7b8";

/** 03:00 in Amsterdam (CET) on 29 Nov 2026, `days` earlier. */
const nightly = (days: number) => new Date(Date.UTC(2026, 10, 29 - days, 2, 0)).toISOString();
/** Monday 08:30 in Amsterdam, `weeks` earlier. */
const weekly = (weeks: number) => new Date(Date.UTC(2026, 10, 23 - weeks * 7, 7, 30)).toISOString();

const TITLE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Europe/Amsterdam",
});

/** The title igni-core gives a run chat: "<task> · 29 Nov 03:00". */
export function runTitle(task: string, firedAt: string): string {
  const parts = TITLE_FORMAT.formatToParts(new Date(firedAt));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${task} · ${part("day")} ${part("month")} ${part("hour")}:${part("minute")}`;
}

type Outcome = "running" | "succeeded" | "failed" | "waiting" | "gave_up";

interface RunSeed {
  task: string;
  taskName: string;
  firedAt: string;
  outcome: Outcome;
  seconds: number;
  tokens: number;
  detail: string;
  clamped?: boolean;
  deleted?: boolean;
}

const NIGHTLY_OUTCOMES: Outcome[] = ["waiting", "succeeded", "failed", "gave_up", "succeeded", "succeeded", "succeeded", "succeeded", "succeeded", "succeeded", "succeeded", "succeeded"];

const SEEDS: RunSeed[] = [
  ...NIGHTLY_OUTCOMES.map((outcome, i) => ({
    task: NIGHTLY_TASK,
    taskName: "nightly sync",
    firedAt: nightly(i),
    outcome,
    seconds: outcome === "waiting" ? 0 : outcome === "gave_up" ? 86_400 : 70 + i * 13,
    tokens: outcome === "waiting" ? 3_120 : 9_400 + i * 610,
    detail:
      outcome === "failed"
        ? "git pull failed: could not resolve host github.com"
        : outcome === "gave_up"
          ? "Nobody answered the approval in 24 hours."
          : outcome === "waiting"
            ? "Waiting for your approval: git push origin main"
            : "Synced 3 repositories; nothing to merge.",
    deleted: i >= 10,
  })),
  ...[0, 1, 2].map((i) => ({
    task: WEEKLY_TASK,
    taskName: "weekly dependency audit",
    firedAt: weekly(i),
    outcome: (i === 0 ? "running" : "succeeded") as Outcome,
    seconds: i === 0 ? 0 : 212 + i * 9,
    tokens: i === 0 ? 1_800 : 24_300 + i * 1_100,
    detail: i === 0 ? "" : "No new advisories.",
    clamped: i === 0,
  })),
];

const sessionOf = (seed: RunSeed, i: number) => `run-${seed.task.slice(0, 4)}-${i}`;

/** The run chats, as ``list_sessions`` tags them. */
export const RUN_SESSIONS: SessionEntry[] = SEEDS.filter((s) => !s.deleted).map((seed, i) => ({
  session_id: sessionOf(seed, i),
  name: runTitle(seed.taskName, seed.firedAt),
  folder: "",
  last_message_at: Date.parse(seed.firedAt),
  scheduled_task_id: seed.task,
  scheduled_fired_at: seed.firedAt,
  activity: seed.outcome === "running" ? "running" : seed.outcome === "waiting" ? "waiting" : "idle",
  has_paused_run: seed.outcome === "waiting",
  unread: i === 1,
}));

/** The person's own chats, beside the runs. */
export const CHAT_SESSIONS: SessionEntry[] = [
  { session_id: "c-cv", name: "CV review", folder: "/Users/me/igni-app", last_message_at: Date.parse(nightly(0)) + 3_600_000 },
  { session_id: "c-billing", name: "Trace the billing flow", folder: "/Users/me/igni-app", last_message_at: Date.parse(nightly(1)) },
  { session_id: "c-release", name: "Release checklist", folder: "", last_message_at: Date.parse(nightly(3)) },
];

/** The whole session list: chats and runs, as the backend sends it. */
export const SESSIONS: SessionEntry[] = [...CHAT_SESSIONS, ...RUN_SESSIONS];

/** The waiting run's chat. */
export const WAITING_RUN = RUN_SESSIONS[0];

/** ``get_scheduled_task_runs`` rows, by task, newest first. */
export function runRows(task: string): Record<string, unknown>[] {
  return SEEDS.map((seed, i) => ({ seed, i }))
    .filter(({ seed }) => seed.task === task)
    .map(({ seed, i }) => {
      const kept = RUN_SESSIONS.find((s) => s.scheduled_fired_at === seed.firedAt && s.scheduled_task_id === task);
      const ended = seed.outcome === "running" || seed.outcome === "waiting" ? null : new Date(Date.parse(seed.firedAt) + seed.seconds * 1000).toISOString();
      return {
        run_id: `r${i + 1}`,
        task_id: seed.task,
        occurrence_id: `${seed.task.slice(0, 4)}${String(i).padStart(4, "0")}`,
        session_id: kept?.session_id ?? sessionOf(seed, i),
        title: runTitle(seed.taskName, seed.firedAt),
        fired_at: seed.firedAt,
        ended_at: ended,
        outcome: seed.outcome,
        detail: seed.detail,
        input_tokens: Math.round(seed.tokens * 0.8),
        output_tokens: Math.round(seed.tokens * 0.2),
        tokens: seed.tokens,
        duration_seconds: seed.seconds,
        mode: seed.task === WEEKLY_TASK ? "bypassPermissions" : "default",
        effective_mode: seed.clamped ? "default" : seed.task === WEEKLY_TASK ? "bypassPermissions" : "default",
        clamped: !!seed.clamped,
        give_up_at: seed.outcome === "waiting" ? new Date(Date.parse(seed.firedAt) + 86_400_000).toISOString() : null,
        session_deleted: !!seed.deleted,
      };
    });
}

/** ``get_scheduled_tasks``: the two tasks' next occurrences. */
export const TASKS: ScheduledTask[] = [
  {
    id: "f0e1d2c3",
    series_id: NIGHTLY_TASK,
    description: "nightly sync",
    scheduled_at: "2026-11-30T03:00:00",
    due_at: "2026-11-30T02:00:00+00:00",
    time_zone: "Europe/Amsterdam",
    status: "pending",
    recurrence: "daily",
    permission_mode: "default",
    created_at: "2026-11-10T09:12:00+00:00",
  },
  {
    id: "b4c5d6e7",
    series_id: WEEKLY_TASK,
    description: "weekly dependency audit",
    scheduled_at: "2026-11-30T08:30:00",
    due_at: "2026-11-30T07:30:00+00:00",
    time_zone: "Europe/Amsterdam",
    status: "pending",
    recurrence: "weekly",
    permission_mode: "bypassPermissions",
    created_at: "2026-10-26T10:00:00+00:00",
  },
];

/** The waiting run's chat as ``get_chat_history`` stores it: the opening
 *  prompt still wrapped, the way the model saw it. */
export const WAITING_RUN_HISTORY: Record<string, unknown>[] = [
  {
    role: "user",
    run_id: "hist-1",
    content:
      "<system-context>Current datetime: 2026-11-29 03:00 CET</system-context>\n" +
      `<scheduled-run task="${NIGHTLY_TASK}">\n` +
      "This is a scheduled task firing on its own. Nobody is watching and no one will answer a question, " +
      "so do not ask one — make the most reasonable assumption, say which assumption you made, and finish.\n\n" +
      "If the task cannot be completed, report what stopped it. An unfinished report is useful; a question is not.\n\n" +
      "nightly sync: pull igni-app, igni-sdk and igni-core, rebase my open branches on main and push them\n" +
      "</scheduled-run>",
  },
  { role: "assistant", run_id: "hist-1", content: "Pulling the three repositories and rebasing the open branches on main." },
  {
    role: "tool",
    run_id: "hist-1",
    tool_name: "bash",
    friendly_name: "git pull --rebase",
    args: '{"command": "git -C ~/ai_coding/igni-app pull --rebase"}',
    content: "Successfully rebased and updated refs/heads/feat/scheduled-runs-app.",
  },
];

/** The approval the waiting run paused on. */
export const WAITING_APPROVAL: HITLRequest = {
  type: "hitl_request",
  requirement_id: "req-run-1",
  tool_name: "bash",
  friendly_name: "git push",
  tool_args: { command: "git -C ~/ai_coding/igni-app push --force-with-lease origin feat/scheduled-runs-app" },
  details: "",
  agent_path: [],
} as HITLRequest;

/** The pushes a run sends, as the router reads them. */
export const RUN_PUSHES: Record<"started" | "finished" | "failed" | "gaveUp", SchedulerEvent> = {
  started: {
    channel: "scheduler_started",
    description: "weekly dependency audit",
    result: "",
    taskId: WEEKLY_TASK,
    sessionId: RUN_SESSIONS.find((s) => s.scheduled_task_id === WEEKLY_TASK)?.session_id ?? "",
    runId: "r13",
    firedAt: weekly(0),
    outcome: "",
  },
  finished: {
    channel: "scheduler_completed",
    description: "nightly sync",
    result: "Synced 3 repositories; nothing to merge.",
    taskId: NIGHTLY_TASK,
    sessionId: RUN_SESSIONS[1].session_id,
    runId: "r2",
    firedAt: "",
    outcome: "succeeded",
  },
  failed: {
    channel: "scheduler_completed",
    description: "nightly sync",
    result: "git pull failed: could not resolve host github.com",
    taskId: NIGHTLY_TASK,
    sessionId: RUN_SESSIONS[2].session_id,
    runId: "r3",
    firedAt: "",
    outcome: "failed",
  },
  gaveUp: {
    channel: "scheduler_completed",
    description: "nightly sync",
    result: "Nobody answered the approval in 24 hours.",
    taskId: NIGHTLY_TASK,
    sessionId: RUN_SESSIONS[3].session_id,
    runId: "r4",
    firedAt: "",
    outcome: "gave_up",
  },
};
