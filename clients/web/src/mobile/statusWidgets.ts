/**
 * Keeps igni's Home Screen widgets current, iOS and Android, and opens what a widget's tap names.
 *
 * Only inside the app (Capacitor's bridge, `IgniWidgetsPlugin`): it
 * builds the widgets' status (`widgetStatus.ts`) from the chats' states,
 * the scheduled runs, the tasks still to run and the watcher's processes,
 * and hands it over whenever what it says changes, and once more as the
 * app goes to the background, so the widgets say when they last heard.
 * A widget is as fresh as the last time the app ran: it cannot ask the
 * backend itself.
 *
 * It also keeps the Live Activity of the chat that runs (`liveActivity.ts`)
 * on the Lock Screen and in the Dynamic Island while the app is open;
 * Android has none, and says it showed none.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ChatState } from "../chat/sessionStates";
import type { PageRoute } from "../chat/pageStack";
import type { SessionEntry } from "../components/Sidebar";
import type { ScheduledTask } from "../components/panels/schedule/scheduleView";
import { ListedProcess } from "../components/panels/watcher/processWire";
import type { IgniClient } from "../protocol/client";
import type { HITLDecision } from "../protocol/clientMessages";
import type { HITLRequest } from "../protocol/messages";
import type { ScheduledRun } from "../protocol/scheduledRuns";
import { noteLiveRun } from "./push";
import { isLive, nextLiveRun, parseLiveAnswer, parseLiveRun, type LiveAnswer, type LiveRun } from "./liveActivity";
import { isNativeApp } from "./mobileApp";
import {
  askOfRequests,
  buildWidgetStatus,
  laneOf,
  parseWidgetLink,
  sameStatus,
  stepsFrom,
  waitFrom,
  type StatusSources,
  type UpcomingTask,
  type WatchedProcess,
  type WidgetItem,
  type WidgetLink,
  type Wait,
  type WidgetStatus,
  type WidgetSteps,
} from "./widgetStatus";

/** How often the tasks and processes are asked again while the app is open. */
export const REFRESH_MS = 60_000;
/** Changes this close together go to the widgets once. */
export const PUBLISH_DEBOUNCE_MS = 800;
/** How often running chats' to-dos are read again while the app is open:
 *  other chats' `todos_updated` pushes do not reach this window. */
export const STEPS_MS = 15_000;
/** How many chats that need the person have their question read, and
 *  how many running chats their to-dos: as many as a widget shows. */
const ASKED = 2;
const STEPPED = 3;
/** How often an unchanged Live Activity is told again while the app is
 *  open, so it does not say it is out of date: it says so ten minutes
 *  after it last heard (`IgniWidgetsPlugin`). */
export const LIVE_KEEP_MS = 4 * 60_000;

/** The pushes after which the tasks or the processes have moved. */
const MOVES = new Set([
  "scheduler_started",
  "scheduler_completed",
  "process_started",
  "process_exited",
  "background_process_done",
]);

/** The pages a widget can open, as the slash commands name them. */
const PAGES: Record<string, PageRoute> = {
  watcher: { kind: "watcher", label: "Watcher" },
  schedule: { kind: "schedule", label: "Scheduled tasks" },
};

interface WidgetsPlugin {
  publish(options: { status: string }): Promise<void>;
  /** Shows, changes or ends the Live Activity: a {@link LiveRun} as JSON,
   *  or "" for none. */
  showRun(options: { run: string }): Promise<{ shown: boolean }>;
  /** The Live Activity showing now, as JSON, or "". */
  shownRun(): Promise<{ run: string }>;
  /** The answer last given on the Live Activity, as JSON, or "": taken,
   *  so it is handed over once. */
  takeAnswer(): Promise<{ answer: string }>;
}

/** True inside the app, where the widgets live. */
export function hasWidgets(w: Window = window): boolean {
  return isNativeApp(w);
}

/** Boxed: a Capacitor plugin answers every property, `then` too, so a
 *  promise must never resolve to one, or awaiting it waits forever. */
let plugin: Promise<{ widgets: WidgetsPlugin }> | null = null;
function widgetsPlugin(): Promise<{ widgets: WidgetsPlugin }> {
  plugin ??= import("@capacitor/core").then(({ registerPlugin }) => ({
    widgets: registerPlugin<WidgetsPlugin>("IgniWidgets"),
  }));
  return plugin;
}

/** The tasks still to run, from `get_scheduled_tasks`. */
export function upcomingFrom(tasks: unknown): UpcomingTask[] {
  if (!Array.isArray(tasks)) return [];
  return (tasks as ScheduledTask[])
    .filter((t) => t.status === "pending" && t.due_at)
    .map((t) => ({ title: t.description || "Scheduled task", dueAt: Date.parse(t.due_at ?? "") }))
    .filter((t) => Number.isFinite(t.dueAt));
}

/** The processes as now listed, with an end time for each this app saw end. */
export function followProcesses(
  before: ReadonlyMap<number, WatchedProcess>,
  listed: readonly ListedProcess[],
  now: number,
): Map<number, WatchedProcess> {
  const next = new Map<number, WatchedProcess>();
  for (const p of listed) {
    const was = before.get(p.pid);
    const exitedAt = p.isRunning ? undefined : (was?.exitedAt ?? (was?.running ? now : undefined));
    next.set(p.pid, {
      pid: p.pid,
      cmd: p.cmd,
      running: p.isRunning,
      startedAt: was?.startedAt ?? now - p.elapsedSeconds * 1000,
      exitedAt,
      exitCode: p.exitCode,
    });
  }
  return next;
}

/** The chats behind a lane's first `n` items, in order. */
function chatsOf(items: readonly WidgetItem[], n: number): string[] {
  const ids: string[] = [];
  for (const item of items) {
    const link = parseWidgetLink(item.link);
    if (link && "chat" in link) ids.push(link.chat);
    if (ids.length === n) break;
  }
  return ids;
}

export interface StatusWidgetSources {
  client: Pick<IgniClient, "rpc" | "rpcInSession" | "onEvent">;
  connected: boolean;
  chats: readonly SessionEntry[];
  states: { of(sessionId: string): ChatState };
  runs: { of(sessionId: string): ScheduledRun | null };
  openChat: (sessionId: string) => void;
  openPage: (route: PageRoute) => void;
  /** The open chat's approvals, and how to answer them: where an answer
   *  given on the Live Activity is applied. */
  approvals?: {
    sessionId: string | null;
    pending: readonly HITLRequest[] | null;
    resolve: (decisions: HITLDecision[]) => void;
  };
}

export function useStatusWidgets(src: StatusWidgetSources): void {
  const native = useMemo(() => hasWidgets(), []);
  const { client, connected } = src;
  const [upcoming, setUpcoming] = useState<UpcomingTask[]>([]);
  const [processes, setProcesses] = useState<ReadonlyMap<number, WatchedProcess>>(new Map());
  const [asks, setAsks] = useState<ReadonlyMap<string, Wait>>(new Map());
  /** What each chat's approval asked when it was last open here, kept
   *  while the chat still waits: nothing else tells it once it is closed. */
  const [requested, setRequested] = useState<ReadonlyMap<string, string>>(new Map());
  const [steps, setSteps] = useState<ReadonlyMap<string, WidgetSteps>>(new Map());
  /** The chat the Live Activity follows and how it stands ("<id> running"),
   *  so its question and steps are read even past what a widget shows. */
  const [following, setFollowing] = useState<string | null>(null);
  /** An answer given on the Live Activity, until its chat's approvals are
   *  open here to apply it to. */
  const [answer, setAnswer] = useState<LiveAnswer | null>(null);

  // The tasks and processes: on connecting, now and then, and after a push that moves them.
  useEffect(() => {
    if (!native || !connected) return;
    let live = true;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      const [tasks, procs] = await Promise.allSettled([
        client.rpc("get_scheduled_tasks", { include_done: false }),
        client.rpc("list_background_processes", {}),
      ]);
      if (!live) return;
      if (tasks.status === "fulfilled") setUpcoming(upcomingFrom(tasks.value));
      if (procs.status === "fulfilled") {
        const listed = ListedProcess.parseList(procs.value);
        setProcesses((before) => followProcesses(before, listed, Date.now()));
      }
    };
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, REFRESH_MS);
    const off = client.onEvent((message) => {
      if (message.type !== "push_notification" || !MOVES.has(message.channel)) return;
      clearTimeout(soon);
      soon = setTimeout(() => void refresh(), 300);
    });
    return () => {
      live = false;
      clearInterval(timer);
      clearTimeout(soon);
      off();
    };
  }, [native, client, connected]);

  // A new object each render: what it holds is what counts.
  const approvals = useRef(src.approvals);
  approvals.current = src.approvals;
  const pendingIds = src.approvals?.pending?.map((r) => r.requirement_id).join(" ") ?? "";
  const approving = pendingIds ? (src.approvals?.sessionId ?? null) : null;
  // A call waiting on an approval is in no history yet: the open chat's
  // request says what it is.
  const requestAsk = approving ? askOfRequests(src.approvals?.pending ?? []) : undefined;
  useEffect(() => {
    if (!approving || !requestAsk) return;
    setRequested((before) => (before.get(approving) === requestAsk ? before : new Map(before).set(approving, requestAsk)));
  }, [approving, requestAsk]);
  // Forgotten once the chat no longer waits: what it asks next is new.
  useEffect(() => {
    setRequested((before) => {
      const kept = [...before].filter(([id]) => {
        const chat = src.chats.find((c) => c.session_id === id);
        return chat && laneOf(chat, { stateOf: (i) => src.states.of(i), runOf: (i) => src.runs.of(i) }).lane === "needs";
      });
      return kept.length === before.size ? before : new Map(kept);
    });
  }, [src.chats, src.states, src.runs]);

  const sources = useMemo<StatusSources | null>(
    () =>
      native
        ? {
            now: Date.now(),
            connected,
            chats: src.chats,
            stateOf: (id) => src.states.of(id),
            runOf: (id) => src.runs.of(id),
            upcoming,
            processes: [...processes.values()],
            askOf: (id) => (id === approving ? requestAsk : undefined) ?? requested.get(id) ?? asks.get(id)?.ask,
            stepsOf: (id) => steps.get(id),
            // A chat waits on the person for an approval: of a call, which
            // the card answers, or of a plan, which wants a look.
            canApprove: (id) => asks.get(id)?.kind !== "plan",
          }
        : null,
    [native, connected, src.chats, src.states, src.runs, approving, requestAsk, requested, upcoming, processes, asks, steps],
  );
  const status = useMemo<WidgetStatus | null>(() => (sources ? buildWidgetStatus(sources) : null), [sources]);
  const [followed, followedPhase] = following?.split(" ") ?? [];

  // What the chats that need the person ask: read from their history
  // when one starts waiting, the first few only, and the Live Activity's.
  const waiting = status ? chatsOf(status.needs, ASKED) : [];
  if (followedPhase === "waiting" && !waiting.includes(followed)) waiting.push(followed);
  const waitingKey = status
    ? [
        ...status.needs.slice(0, ASKED).map((i) => `${i.link}@${i.since ?? 0}`),
        followedPhase === "waiting" ? `live:${followed}` : "",
      ].join(" ")
    : "";
  // Read again soon after (the history may not hold the new request yet)
  // and now and then: a chat can go on to ask something else.
  useEffect(() => {
    if (!native || !connected) return;
    let live = true;
    const read = () =>
      void Promise.all(
        waiting.map(async (id) => {
          try {
            return [id, waitFrom(await client.rpc("get_chat_history", { session_id: id }))] as const;
          } catch {
            return [id, undefined] as const;
          }
        }),
      ).then((found) => {
        if (!live) return;
        const next = new Map<string, Wait>();
        for (const [id, wait] of found) if (wait) next.set(id, wait);
        setAsks((before) => (JSON.stringify([...before]) === JSON.stringify([...next]) ? before : next));
      });
    read();
    if (waiting.length === 0) return;
    const again = setTimeout(read, 2_000);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") read();
    }, STEPS_MS);
    return () => {
      live = false;
      clearTimeout(again);
      clearInterval(timer);
    };
    // The key says when the waiting chats changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native, connected, client, waitingKey]);

  // How far the running chats are through their to-dos: when they start,
  // now and then while they run, and when the open one's list changes.
  const working = status ? chatsOf(status.running, STEPPED) : [];
  if (followedPhase === "running" && !working.includes(followed)) working.push(followed);
  const workingKey = working.join(" ");
  useEffect(() => {
    if (!native || !connected) return;
    let live = true;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const found = await Promise.all(
        working.map(async (id) => {
          try {
            return [id, stepsFrom(await client.rpcInSession(id, "get_todos", {}))] as const;
          } catch {
            return [id, undefined] as const;
          }
        }),
      );
      if (!live) return;
      const next = new Map<string, WidgetSteps>();
      for (const [id, s] of found) if (s) next.set(id, s);
      setSteps((before) => (JSON.stringify([...before]) === JSON.stringify([...next]) ? before : next));
    };
    void read();
    if (working.length === 0) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void read();
    }, STEPS_MS);
    const off = client.onEvent((message) => {
      if (message.type !== "push_notification" || message.channel !== "todos_updated") return;
      clearTimeout(soon);
      soon = setTimeout(() => void read(), 300);
    });
    return () => {
      live = false;
      clearInterval(timer);
      clearTimeout(soon);
      off();
    };
    // The key says when the running chats changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native, connected, client, workingKey]);

  // Handed over when what it says changes, and as the app leaves the screen.
  // The app redraws often with nothing new to say, so the wait restarts
  // only for a status that says something else.
  const published = useRef<WidgetStatus | null>(null);
  const queued = useRef<WidgetStatus | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef<WidgetStatus | null>(null);
  latest.current = status;
  useEffect(() => {
    if (!native || status === null) return;
    if (sameStatus(status, published.current)) {
      clearTimeout(timer.current);
      queued.current = null;
      return;
    }
    if (sameStatus(status, queued.current)) return;
    queued.current = status;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      queued.current = null;
      published.current = status;
      void publish({ ...status, at: Date.now() });
    }, PUBLISH_DEBOUNCE_MS);
  }, [native, status]);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      queued.current = null;
    },
    [],
  );
  useEffect(() => {
    if (!native) return;
    const onHide = () => {
      if (document.visibilityState !== "hidden" || latest.current === null) return;
      published.current = latest.current;
      void publish({ ...latest.current, at: Date.now() });
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [native]);

  // The Live Activity: what it shows next, from the chats as they stand,
  // handed over when that changes and now and then while the app is open.
  // It may already show a run from before the app last closed.
  const shown = useRef<LiveRun | null | undefined>(undefined);
  const sent = useRef<{ json: string; at: number } | null>(null);
  const liveSources = useRef(sources);
  liveSources.current = sources;
  const liveQueue = useRef<Promise<void>>(Promise.resolve());
  const syncLive = useCallback(() => {
    liveQueue.current = liveQueue.current
      .then(async () => {
        const now = liveSources.current;
        if (!now) return;
        const { widgets } = await widgetsPlugin();
        if (shown.current === undefined) {
          shown.current = await widgets.shownRun().then(
            ({ run }) => parseLiveRun(run),
            () => null,
          );
        }
        const next = nextLiveRun({ ...now, now: Date.now() }, shown.current);
        shown.current = next;
        setFollowing(isLive(next) ? `${next.chat} ${next.phase}` : null);
        const json = next ? JSON.stringify(next) : "";
        const last = sent.current;
        if (last && last.json === json && !(isLive(next) && Date.now() - last.at >= LIVE_KEEP_MS)) return;
        sent.current = { json, at: Date.now() };
        const { shown: up } = await widgets.showRun({ run: json });
        // Notifications don't repeat what the card offers (push.ts).
        noteLiveRun(up ? next : null);
        // iOS starts a Live Activity only for an app in front: one asked
        // for as the app left is asked for again when it is back.
        if (isLive(next) && !up) sent.current = null;
      })
      .catch((e) => {
        if (!liveWarned) console.warn("[igni] the Live Activity could not be updated:", e);
        liveWarned = true;
      });
  }, []);
  useEffect(() => {
    if (sources) syncLive();
  }, [sources, syncLive]);
  useEffect(() => {
    if (!native) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") syncLive();
    }, LIVE_KEEP_MS);
    const onShow = () => {
      if (document.visibilityState === "visible") syncLive();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [native, syncLive]);

  // An answer given on the Live Activity: taken as the app comes to the
  // front, its chat opened, and applied to what that chat waits on once
  // its approvals are open here. One that finds nothing to answer in time
  // is dropped: it was answered elsewhere, or the moment has passed.
  const openChat = useRef(src.openChat);
  openChat.current = src.openChat;
  useEffect(() => {
    if (!native) return;
    const take = async () => {
      const { widgets } = await widgetsPlugin();
      const raw = await widgets.takeAnswer().then(
        ({ answer }) => answer,
        () => "",
      );
      const got = parseLiveAnswer(raw, Date.now());
      if (!got) return;
      setAnswer(got);
      openChat.current(got.chat);
    };
    // The system may open the app before the answer is kept: look again.
    const later: ReturnType<typeof setTimeout>[] = [];
    const takeSoon = () => {
      void take();
      later.push(setTimeout(() => void take(), 1_200), setTimeout(() => void take(), 3_500));
    };
    takeSoon();
    const onShow = () => {
      if (document.visibilityState === "visible") takeSoon();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      document.removeEventListener("visibilitychange", onShow);
      later.forEach(clearTimeout);
    };
  }, [native]);
  useEffect(() => {
    if (!answer) return;
    const left = answer.at + ANSWER_WAIT_MS - Date.now();
    if (left <= 0) {
      setAnswer(null);
      return;
    }
    const open = approvals.current;
    if (open && approving === answer.chat && open.pending?.length) {
      setAnswer(null);
      open.resolve(
        open.pending.map((req) =>
          answer.choice === "allow"
            ? { requirement_id: req.requirement_id, action: "confirm", choice: "once" }
            : { requirement_id: req.requirement_id, action: "reject", choice: "" },
        ),
      );
      return;
    }
    const expire = setTimeout(() => setAnswer(null), left);
    return () => clearTimeout(expire);
  }, [answer, approving, pendingIds]);

  useWidgetLinks(native, connected, src.openChat, src.openPage);
}

/** How long an answer from the Live Activity waits for its chat's
 *  approvals to open here. */
const ANSWER_WAIT_MS = 30_000;

let warned = false;
let liveWarned = false;

async function publish(status: WidgetStatus): Promise<void> {
  try {
    const { widgets } = await widgetsPlugin();
    await widgets.publish({ status: JSON.stringify(status) });
  } catch (e) {
    // An app without the plugin, or no app group: the widgets keep what
    // they had. Said once, so a build that lost the plugin is noticed.
    if (!warned) console.warn("[igni] the widgets could not be updated:", e);
    warned = true;
  }
}

/** A widget's tap opens its chat or page: at once while connected,
 *  else as soon as the app is (a tap that launched it). */
function useWidgetLinks(
  native: boolean,
  connected: boolean,
  openChat: (sessionId: string) => void,
  openPage: (route: PageRoute) => void,
): void {
  const pending = useRef<WidgetLink | null>(null);
  const open = useRef<(link: WidgetLink) => void>(() => {});
  open.current = (link) => {
    if (!connected) {
      pending.current = link;
      return;
    }
    pending.current = null;
    if ("chat" in link) openChat(link.chat);
    else if (PAGES[link.page]) openPage(PAGES[link.page]);
  };

  useEffect(() => {
    if (connected && pending.current) open.current(pending.current);
  }, [connected]);

  useEffect(() => {
    if (!native) return;
    let live = true;
    let remove: (() => void) | undefined;
    void import("@capacitor/app").then(async ({ App }) => {
      const launch = await App.getLaunchUrl().catch(() => undefined);
      const handle = await App.addListener("appUrlOpen", ({ url }) => {
        const link = parseWidgetLink(url);
        if (link) open.current(link);
      });
      if (!live) {
        void handle.remove();
        return;
      }
      remove = () => void handle.remove();
      const first = launch?.url ? parseWidgetLink(launch.url) : null;
      if (first) open.current(first);
    });
    return () => {
      live = false;
      remove?.();
    };
  }, [native]);
}
