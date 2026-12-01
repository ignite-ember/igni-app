/**
 * The sidebar's scheduled runs: each run is a chat of its own, tagged with
 * its task (``scheduled_task_id``), and they are grouped under that task
 * rather than mixed into the chats the person started.
 *
 * A backend that predates run chats tags no session, so every entry stays
 * a chat and no group is drawn.
 */

import type { SessionEntry } from "../components/Sidebar";
import type { RunOutcome, ScheduledRun } from "../protocol/scheduledRuns";

/** What a run's row says about it. */
export type RunMark = RunOutcome;

/** One task's runs, newest first. */
export interface RunGroup {
  /** The task's series id. */
  taskId: string;
  /** The task's name: the run title before its " · <time>". */
  name: string;
  runs: SessionEntry[];
}

/** The sidebar's list split in two. */
export interface SidebarSplit {
  /** The chats the person started, in the order given. */
  chats: SessionEntry[];
  /** The tasks with runs, the one with the newest run first. */
  groups: RunGroup[];
}

/** What a run title and its time are joined with (igni-core's title). */
const TITLE_JOIN = " · ";
const UNNAMED_TASK = "Scheduled task";

/** "29 Nov 03:00": the fire time as the run's title writes it, in the
 *  viewer's zone (or `timeZone`); empty for no date. */
export function fireTimeLabel(iso: string | undefined, timeZone?: string): string {
  const at = Date.parse(iso || "");
  if (Number.isNaN(at)) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    ...(timeZone ? { timeZone } : {}),
  }).formatToParts(new Date(at));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("day")} ${part("month")} ${part("hour")}:${part("minute")}`;
}

/** The task a run title names: the part before its last " · ". */
export function taskNameOf(title: string): string {
  const cut = title.lastIndexOf(TITLE_JOIN);
  return (cut > 0 ? title.slice(0, cut) : title).trim() || UNNAMED_TASK;
}

/** The run's own words for its row: its fire time, else its title's time. */
export function runRowLabel(entry: SessionEntry): string {
  const when = fireTimeLabel(entry.scheduled_fired_at);
  if (when) return when;
  const cut = entry.name.lastIndexOf(TITLE_JOIN);
  return cut > 0 ? entry.name.slice(cut + TITLE_JOIN.length) : entry.name;
}

/** Where a run stands: what the chat is doing now wins over the record,
 *  which may lag a push behind; ``null`` when nothing is known. */
export function runMark(entry: SessionEntry, run: Pick<ScheduledRun, "outcome"> | null | undefined): RunMark | null {
  if (entry.activity === "running") return "running";
  if (entry.activity === "waiting" || entry.has_paused_run) return "waiting";
  return run?.outcome ?? null;
}

const firedAt = (entry: SessionEntry) =>
  Date.parse(entry.scheduled_fired_at || "") || entry.last_message_at || 0;

/** `sessions` as the sidebar draws them: run chats under their task. */
export function splitScheduledRuns(sessions: readonly SessionEntry[]): SidebarSplit {
  const chats: SessionEntry[] = [];
  const byTask = new Map<string, SessionEntry[]>();
  for (const entry of sessions) {
    const task = entry.scheduled_task_id;
    if (!task) {
      chats.push(entry);
      continue;
    }
    const runs = byTask.get(task);
    if (runs) runs.push(entry);
    else byTask.set(task, [entry]);
  }
  const groups = [...byTask].map(([taskId, runs]) => {
    const ordered = [...runs].sort((a, b) => firedAt(b) - firedAt(a));
    return { taskId, name: taskNameOf(ordered[0].name), runs: ordered };
  });
  groups.sort((a, b) => firedAt(b.runs[0]) - firedAt(a.runs[0]));
  return { chats, groups };
}

/** What a collapsed group's header says: waiting when any run waits on
 *  the person, else running when any runs, else nothing. */
export function groupMark(runs: readonly SessionEntry[]): "waiting" | "running" | null {
  const marks = runs.map((r) => runMark(r, null));
  if (marks.includes("waiting")) return "waiting";
  return marks.includes("running") ? "running" : null;
}
