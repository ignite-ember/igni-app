/**
 * What igni's widgets show (`clients/mobile/ios/App/IgniWidgets`, and
 * `IgniStatusWidget.java` on Android): the
 * chats, scheduled jobs and watched processes that need the person, are
 * running, are coming up, or are done. Built from what the app already
 * knows, as one small JSON the widgets decode (`IgniStatus.swift`), and
 * kept by the app (`IgniWidgetsPlugin.swift`) for when it is closed.
 */

import type { ChatState } from "../chat/sessionStates";
import type { SessionEntry } from "../components/Sidebar";
import type { ScheduledRun } from "../protocol/scheduledRuns";

export type WidgetItemKind = "chat" | "job" | "watcher";

export interface WidgetItem {
  kind: WidgetItemKind;
  title: string;
  /** Where a tap on it goes: {@link chatLink} or {@link pageLink}. */
  link: string;
  /** Milliseconds since the epoch: when it started waiting or running. */
  since?: number;
  /** When it is due to run. */
  due?: number;
  /** When it finished. */
  at?: number;
  /** How it finished: false for a failed run or a non-zero exit. */
  ok?: boolean;
  /** What it asks the person, for one that needs them: igni's question,
   *  or the action waiting on an approval. */
  ask?: string;
  /** It waits on a tool approval, which the widget's Allow once and
   *  Reject answer (they open igni, which sends it). */
  approve?: true;
  /** How far a running chat is through its to-do list. */
  steps?: WidgetSteps;
}

/** A running chat's to-dos: `done` of `total`, and what it is on now. */
export interface WidgetSteps {
  done: number;
  total: number;
  now?: string;
}

export interface WidgetCounts {
  needs: number;
  running: number;
  next: number;
  done: number;
  /** Of `done`, how many failed. */
  failed: number;
}

export interface WidgetStatus {
  v: 1;
  /** When the app built it; the widgets say how old it is. */
  at: number;
  connected: boolean;
  counts: WidgetCounts;
  needs: WidgetItem[];
  running: WidgetItem[];
  next: WidgetItem[];
  done: WidgetItem[];
  /** Every run that finished today, oldest first: true when it went
   *  well, false when it failed. The widgets draw a dot for each. */
  today: boolean[];
}

/** The most items a lane carries: the large widget shows seven rows in all. */
export const LANE_ITEMS = 6;
/** Titles are cut to this; a widget shows one line of each. */
export const TITLE_CHARS = 80;
/** A question is cut to this: the cat's bubble holds two or three lines. */
export const ASK_CHARS = 120;
/** A tool's arguments longer than this stay out of its question. */
const TOOL_ARGS_CHARS = 60;
/** What a running chat is on now is cut to this. */
export const STEP_CHARS = 60;
/** The most dots the day's row keeps: the latest ones. */
export const TODAY_DOTS = 24;

/** A scheduled task still to run (`get_scheduled_tasks`, pending). */
export interface UpcomingTask {
  title: string;
  dueAt: number;
}

/** A background process the watcher lists, with when it started and,
 *  once it is seen to end, when it ended. */
export interface WatchedProcess {
  pid: number;
  cmd: string;
  running: boolean;
  startedAt: number;
  /** Set only for an end this app saw: an old exit has no time to show. */
  exitedAt?: number;
  exitCode: number | null;
}

export interface StatusSources {
  now: number;
  connected: boolean;
  chats: readonly SessionEntry[];
  stateOf: (sessionId: string) => ChatState;
  runOf: (sessionId: string) => ScheduledRun | null;
  upcoming: readonly UpcomingTask[];
  processes: readonly WatchedProcess[];
  /** What a chat that needs the person asks them, where it is known. */
  askOf?: (sessionId: string) => string | undefined;
  /** How far a running chat is through its to-dos, where it is known. */
  stepsOf?: (sessionId: string) => WidgetSteps | undefined;
  /** Whether a chat that needs the person waits on a tool approval, which
   *  the Live Activity and the widgets can answer. */
  canApprove?: (sessionId: string) => boolean;
  /** When today began, in milliseconds since the epoch; local midnight
   *  when left out. */
  dayStart?: number;
}

export const chatLink = (sessionId: string): string => `igni://chat/${encodeURIComponent(sessionId)}`;
export const pageLink = (kind: string): string => `igni://page/${encodeURIComponent(kind)}`;

/** Where a widget's link goes, or `null` when it only opens the app. */
export type WidgetLink = { chat: string } | { page: string };

export function parseWidgetLink(url: string): WidgetLink | null {
  const match = /^igni:\/\/(chat|page)\/([^/?#]+)/.exec(url);
  if (!match) return null;
  let value: string;
  try {
    value = decodeURIComponent(match[2]);
  } catch {
    return null;
  }
  return match[1] === "chat" ? { chat: value } : { page: value };
}

/** `text` on one line, cut to `chars` with an ellipsis. */
export function cut(text: string, chars: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > chars ? `${flat.slice(0, chars - 1).trimEnd()}…` : flat;
}

function title(text: string): string {
  return cut(text, TITLE_CHARS);
}

function localMidnight(now: number): number {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/** A scheduled run's chat is named "<task> · 29 Nov 03:00": the task is enough. */
export function chatTitle(chat: SessionEntry): string {
  const name = chat.name || "Chat";
  return title(chat.scheduled_task_id ? (name.split(" · ")[0] ?? name) : name);
}

function msOf(iso: string | undefined): number | undefined {
  if (!iso) return undefined;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : undefined;
}

const FAILED_RUNS = new Set(["failed", "gave_up"]);

/** Where a chat stands: waiting on the person or running, since when, or
 *  finished, when and how. */
export type ChatLane =
  | { lane: "needs"; since?: number }
  | { lane: "running"; since?: number }
  | { lane: "finished"; at?: number; ok: boolean };

export function laneOf(chat: SessionEntry, src: Pick<StatusSources, "stateOf" | "runOf">): ChatLane {
  const state = src.stateOf(chat.session_id);
  const run = chat.scheduled_task_id ? src.runOf(chat.session_id) : null;
  const since = msOf(run?.firedAt) ?? chat.last_message_at;
  // Live activity first: the list's paused flag stays set until it is
  // read again, after the run went on (as the sidebar reads it).
  if (state.activity === "running") return { lane: "running", since };
  if (state.activity === "waiting" || run?.outcome === "waiting" || chat.has_paused_run === true) return { lane: "needs", since };
  if (run?.outcome === "running") return { lane: "running", since };
  return { lane: "finished", at: msOf(run?.endedAt) ?? chat.last_message_at, ok: !(run && FAILED_RUNS.has(run.outcome)) };
}

export function buildWidgetStatus(src: StatusSources): WidgetStatus {
  const needs: WidgetItem[] = [];
  const running: WidgetItem[] = [];
  const done: WidgetItem[] = [];
  const dayStart = src.dayStart ?? localMidnight(src.now);
  const today: { at: number; ok: boolean }[] = [];
  const finished = (at: number | undefined, ok: boolean) => {
    if (at !== undefined && at >= dayStart && at <= src.now) today.push({ at, ok });
  };

  // A chat listed twice (the backend's list can repeat one) counts once.
  const seen = new Set<string>();
  for (const chat of src.chats) {
    if (seen.has(chat.session_id)) continue;
    seen.add(chat.session_id);
    const kind: WidgetItemKind = chat.scheduled_task_id ? "job" : "chat";
    const base = { kind, title: chatTitle(chat), link: chatLink(chat.session_id) };
    const where = laneOf(chat, src);
    if (where.lane === "needs") {
      const ask = src.askOf?.(chat.session_id);
      const approve = src.canApprove?.(chat.session_id) ? { approve: true as const } : {};
      needs.push({ ...base, since: where.since, ...(ask ? { ask: cut(ask, ASK_CHARS) } : {}), ...approve });
    } else if (where.lane === "running") {
      const steps = src.stepsOf?.(chat.session_id);
      running.push({ ...base, since: where.since, ...(steps ? { steps: trimSteps(steps) } : {}) });
    } else {
      finished(where.at, where.ok);
      if (src.stateOf(chat.session_id).unread) done.push({ ...base, at: where.at, ok: where.ok });
    }
  }

  for (const p of src.processes) {
    const base = { kind: "watcher" as const, title: title(p.cmd), link: pageLink("watcher") };
    if (p.running) running.push({ ...base, since: p.startedAt });
    else if (p.exitedAt !== undefined) {
      done.push({ ...base, at: p.exitedAt, ok: p.exitCode === 0 });
      finished(p.exitedAt, p.exitCode === 0);
    }
  }

  const next: WidgetItem[] = src.upcoming
    .filter((t) => t.dueAt > src.now)
    .sort((a, b) => a.dueAt - b.dueAt)
    .map((t) => ({ kind: "job", title: title(t.title), link: pageLink("schedule"), due: t.dueAt }));

  // What has waited or run longest first; what finished last first.
  const oldest = (a: WidgetItem, b: WidgetItem) => (a.since ?? src.now) - (b.since ?? src.now);
  needs.sort(oldest);
  running.sort(oldest);
  done.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));

  return {
    v: 1,
    at: src.now,
    connected: src.connected,
    counts: {
      needs: needs.length,
      running: running.length,
      next: next.length,
      done: done.length,
      failed: done.filter((d) => d.ok === false).length,
    },
    needs: needs.slice(0, LANE_ITEMS),
    running: running.slice(0, LANE_ITEMS),
    next: next.slice(0, LANE_ITEMS),
    done: done.slice(0, LANE_ITEMS),
    today: today
      .sort((a, b) => a.at - b.at)
      .slice(-TODAY_DOTS)
      .map((d) => d.ok),
  };
}

/** Steps that make sense, with what it is on now cut to fit. */
export function trimSteps(steps: WidgetSteps): WidgetSteps {
  const done = Math.max(0, Math.min(steps.done, steps.total));
  return steps.now ? { done, total: steps.total, now: cut(steps.now, STEP_CHARS) } : { done, total: steps.total };
}

/** A chat's to-dos (`get_todos`) as steps: how many are completed of
 *  how many, and the one in progress as it reads while under way; none
 *  for a chat with no list. */
export function stepsFrom(todos: unknown): WidgetSteps | undefined {
  if (!Array.isArray(todos) || todos.length === 0) return undefined;
  const items = todos.filter((t): t is { status?: unknown; content?: unknown; activeForm?: unknown } => !!t && typeof t === "object");
  if (items.length === 0) return undefined;
  const done = items.filter((t) => t.status === "completed").length;
  const current = items.find((t) => t.status === "in_progress");
  // Plain words: a step's Markdown (`sleep 30`) would show its marks.
  const now = current ? plain(String(current.activeForm || current.content || "")) : "";
  return now ? { done, total: items.length, now } : { done, total: items.length };
}

/** Markdown as one plain line: no code blocks, marks, links' targets. */
function plain(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+[.)]|>)\s+/gm, "")
    .replace(/(\*\*|__|\*|_|~~)(?=\S)([^*_~]+?)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim();
}

/** The sentences of `text`, each with its end mark: a mark ends one only
 *  before a space or the end, so `b.ts` and `v1.2` stay whole. */
function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?…])\s+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

type Turn = { role?: unknown; content?: unknown; friendly_name?: unknown; tool_name?: unknown; args?: unknown; status?: unknown };

/** What a waiting chat waits on, as far as its history tells: its plan,
 *  or igni's question; and what it asks, as the cat says it. A tool call
 *  waiting on an approval is in no history until it is answered (the open
 *  chat's request says what it is: {@link askOfRequests}). */
export interface Wait {
  kind: "plan" | "question";
  ask: string;
}

/** What a waiting chat asks the person, from its history
 *  (`get_chat_history`), after their last message: the plan waiting on
 *  them; else igni's last question, with the sentence before it for
 *  context. Nothing when it asked none: the calls in the history are the
 *  ones that ran, not the one waiting on an approval. */
export function askFrom(history: unknown): string | undefined {
  return waitFrom(history)?.ask;
}

/** What a waiting chat waits on and asks ({@link askFrom}). */
export function waitFrom(history: unknown): Wait | undefined {
  if (!Array.isArray(history)) return undefined;
  const turns = history as Turn[];
  let from = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i]?.role === "user") {
      from = i + 1;
      break;
    }
  }
  let said = -1;
  for (let i = from; i < turns.length; i++) {
    const role = turns[i]?.role;
    if (role === "assistant" && String(turns[i].content ?? "").trim()) said = i;
    else if (role === "plan" && turns[i].status === "pending") return { kind: "plan", ask: "Here's my plan. Go ahead?" };
  }
  if (said === -1) return undefined;
  const all = sentences(plain(String(turns[said].content)));
  if (all.length === 0) return undefined;
  const q = all.map((x, i) => [x, i] as const).filter(([x]) => x.endsWith("?")).pop();
  if (q) {
    const [question, i] = q;
    const before = i > 0 ? all[i - 1] : "";
    const ask = before && before.length + question.length + 1 <= ASK_CHARS ? `${before} ${question}` : question;
    return { kind: "question", ask };
  }
  return undefined;
}

/** What an approval the open chat waits on asks (`hitl_request`): the
 *  call by name, with its command (cut to fit), and how many more wait
 *  with it, said before the command. */
export function askOfRequests(requests: readonly { tool_name?: string; friendly_name?: string; tool_args?: Record<string, unknown> }[]): string | undefined {
  const first = requests[0];
  if (!first) return undefined;
  const name = String(first.friendly_name || first.tool_name || "").replace(/_/g, " ").trim();
  if (!name) return undefined;
  const args = first.tool_args ?? {};
  const command = typeof args.command === "string" ? args.command : Object.values(args).find((v): v is string => typeof v === "string");
  const shown = command ? command.replace(/\s+/g, " ").trim() : "";
  // A long command is cut, not left out: its start says what it does.
  const shownCommand = shown ? cut(shown, TOOL_ARGS_CHARS) : "";
  if (requests.length === 1) return shownCommand ? `Can I run ${name}: ${shownCommand}?` : `Can I run ${name}?`;
  // The count before the command: a bubble that cuts the end keeps it.
  const more = `Can I run ${name}, and ${requests.length - 1} more?`;
  return shownCommand ? `${more} ${shownCommand}` : more;
}

/** Two statuses that differ only in when they were built say the same. */
export function sameStatus(a: WidgetStatus | null, b: WidgetStatus | null): boolean {
  if (a === null || b === null) return a === b;
  return JSON.stringify({ ...a, at: 0 }) === JSON.stringify({ ...b, at: 0 });
}
