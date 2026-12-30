/**
 * What igni's Live Activity shows (`clients/mobile/ios/App/IgniWidgets/
 * RunActivityViews.swift`): one chat's run, on the Lock Screen and in the
 * Dynamic Island, from when it starts running until it finishes.
 *
 * The card follows the newest chat that starts running, or that has just
 * started waiting on the person (one that asks at once is never seen
 * running). While it runs it
 * shows how long and how far through its to-dos; when it waits on the
 * person, what it asks; when it finishes, how it went. Then it lingers a
 * while, until another chat runs.
 *
 * The app tells it what changed only while it is open: no server pushes
 * to it yet. Once the app is closed its timer keeps ticking on its own
 * and the rest says how old it is.
 */

import type { SessionEntry } from "../components/Sidebar";
import {
  ASK_CHARS,
  chatLink,
  chatTitle,
  cut,
  laneOf,
  trimSteps,
  type StatusSources,
  type WidgetSteps,
} from "./widgetStatus";

export type LivePhase = "running" | "waiting" | "done" | "failed";

/** The card, as the app hands it over (`IgniWidgetsPlugin.showRun`). */
export interface LiveRun {
  chat: string;
  /** Where a tap goes: the chat. */
  link: string;
  title: string;
  phase: LivePhase;
  /** When the run started, in milliseconds since the epoch: its timer. */
  since: number;
  /** When it finished, once it has. */
  ended?: number;
  steps?: WidgetSteps;
  /** What it asks the person while it waits on them. */
  ask?: string;
  /** It waits on a tool approval: the card offers Allow once and Reject. */
  approve?: true;
}

/** An answer given on the card (`AnswerRunIntent`): allow what the chat
 *  waits on, once, or reject it. */
export interface LiveAnswer {
  chat: string;
  choice: "allow" | "reject";
  /** When it was given, in milliseconds since the epoch. */
  at: number;
}

/** An answer older than this is not applied: the moment has passed. */
export const ANSWER_MS = 2 * 60_000;

const PHASES = new Set<LivePhase>(["running", "waiting", "done", "failed"]);

/** A chat waiting on the person this long or less gets a card: an older
 *  wait is not news. */
export const FRESH_WAIT_MS = 15 * 60_000;

/** Whether the card still follows its run: running or waiting on the person. */
export function isLive(run: LiveRun | null): run is LiveRun {
  return run !== null && (run.phase === "running" || run.phase === "waiting");
}

/**
 * What the card shows next, from the chats as they are now and what it
 * shows (`shown`): its chat as it stands, or once that run is over, the
 * newest chat that runs. While the chats are not known (not connected, or
 * not listed yet) nothing changes. `null` when there is nothing to show.
 */
export function nextLiveRun(src: StatusSources, shown: LiveRun | null): LiveRun | null {
  if (!src.connected) return shown;
  const chats = new Map<string, SessionEntry>();
  for (const chat of src.chats) if (!chats.has(chat.session_id)) chats.set(chat.session_id, chat);

  if (isLive(shown)) {
    const chat = chats.get(shown.chat);
    // A chat that is gone ends its card; an empty list is one still loading.
    if (!chat) return chats.size > 0 ? null : shown;
    return follow(chat, shown, src);
  }

  let newest: { chat: SessionEntry; since: number } | null = null;
  for (const chat of chats.values()) {
    const where = laneOf(chat, src);
    if (where.lane === "finished") continue;
    const since = Math.min(where.since ?? src.now, src.now);
    if (where.lane === "needs" && src.now - since > FRESH_WAIT_MS) continue;
    if (!newest || since > newest.since) newest = { chat, since };
  }
  if (!newest) return shown;
  const id = newest.chat.session_id;
  return follow(newest.chat, { chat: id, link: chatLink(id), title: "", phase: "running", since: newest.since }, src);
}

/** `chat` as it stands now, on the card that has followed it as `was`. */
function follow(chat: SessionEntry, was: LiveRun, src: StatusSources): LiveRun {
  const id = chat.session_id;
  const where = laneOf(chat, src);
  const card = { chat: id, link: chatLink(id), title: chatTitle(chat), since: was.since };
  if (where.lane === "running") {
    const steps = src.stepsOf?.(id) ?? was.steps;
    return { ...card, phase: "running", ...(steps ? { steps: trimSteps(steps) } : {}) };
  }
  const steps = was.steps ? { steps: was.steps } : {};
  if (where.lane === "needs") {
    // Only what is read now: the card cannot tell one wait from the next
    // (the app may have been closed while the chat went on).
    const ask = src.askOf?.(id);
    const approve = src.canApprove?.(id) ? { approve: true as const } : {};
    return { ...card, phase: "waiting", ...steps, ...(ask ? { ask: cut(ask, ASK_CHARS) } : {}), ...approve };
  }
  const ended = Math.max(was.since, Math.min(where.at ?? src.now, src.now));
  return { ...card, phase: where.ok ? "done" : "failed", ended, ...steps };
}

/** The card the app found showing (`IgniWidgetsPlugin.shownRun`), or `null`. */
export function parseLiveRun(raw: string): LiveRun | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.chat !== "string" || typeof v.link !== "string" || typeof v.title !== "string") return null;
  if (typeof v.phase !== "string" || !PHASES.has(v.phase as LivePhase) || typeof v.since !== "number") return null;
  const run: LiveRun = { chat: v.chat, link: v.link, title: v.title, phase: v.phase as LivePhase, since: v.since };
  if (typeof v.ended === "number") run.ended = v.ended;
  if (typeof v.ask === "string") run.ask = v.ask;
  if (v.approve === true) run.approve = true;
  const steps = v.steps as Record<string, unknown> | undefined;
  if (steps && typeof steps.done === "number" && typeof steps.total === "number") {
    run.steps = typeof steps.now === "string" ? { done: steps.done, total: steps.total, now: steps.now } : { done: steps.done, total: steps.total };
  }
  return run;
}

/** The answer the card handed over (`IgniWidgetsPlugin.takeAnswer`), or
 *  `null` for none, junk or one too old to apply at `now`. */
export function parseLiveAnswer(raw: string, now: number): LiveAnswer | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.chat !== "string" || !v.chat || (v.choice !== "allow" && v.choice !== "reject") || typeof v.at !== "number") return null;
  if (now - v.at > ANSWER_MS || v.at - now > ANSWER_MS) return null;
  return { chat: v.chat, choice: v.choice, at: v.at };
}
