/**
 * The records of the runs the sidebar lists, by their chat: how each run
 * ended, for the mark on its row.
 *
 * Asked with ``get_scheduled_task_runs`` once per task the session list
 * names, again whenever a run starts or ends. A backend without the call
 * answers nothing, and the rows show only what the chat is doing now.
 */

import { useEffect, useMemo, useState } from "react";

import type { SessionEntry } from "../components/Sidebar";
import type { IgniClient } from "../protocol/client";
import { ScheduledRuns, type ScheduledRun } from "../protocol/scheduledRuns";

/** The pushes after which a run's record has moved. */
const RUN_PUSHES = new Set(["scheduler_started", "scheduler_completed"]);

export class ScheduledRunIndex {
  static readonly NONE = new ScheduledRunIndex([]);

  private readonly bySession: ReadonlyMap<string, ScheduledRun>;

  constructor(runs: readonly ScheduledRun[]) {
    this.bySession = new Map(runs.filter((r) => r.sessionId).map((r) => [r.sessionId, r]));
  }

  /** The run whose chat is `sessionId`, if one is known. */
  of(sessionId: string): ScheduledRun | null {
    return this.bySession.get(sessionId) ?? null;
  }

  /** The task ids the session list names, sorted, so the same tasks are
   *  the same key however the list is ordered. */
  static tasksOf(sessions: readonly Pick<SessionEntry, "scheduled_task_id">[]): string[] {
    const ids = new Set<string>();
    for (const s of sessions) if (s.scheduled_task_id) ids.add(s.scheduled_task_id);
    return [...ids].sort();
  }

  /** Every listed task's runs, in one index; a task whose runs cannot be
   *  read adds none. */
  static async load(client: Pick<IgniClient, "rpc">, taskIds: readonly string[]): Promise<ScheduledRunIndex> {
    const lists = await Promise.all(taskIds.map((id) => ScheduledRuns.fetch(client, id)));
    return new ScheduledRunIndex(lists.flatMap((runs) => runs ?? []));
  }
}

/** The run records behind the sidebar's run chats, kept current. */
export function useScheduledRunIndex(
  client: Pick<IgniClient, "rpc" | "onEvent">,
  connected: boolean,
  sessions: readonly SessionEntry[],
): ScheduledRunIndex {
  const [index, setIndex] = useState<ScheduledRunIndex>(ScheduledRunIndex.NONE);
  const [moved, setMoved] = useState(0);
  const key = ScheduledRunIndex.tasksOf(sessions).join(" ");
  const taskIds = useMemo(() => (key ? key.split(" ") : []), [key]);

  useEffect(() => {
    if (!connected) return;
    return client.onEvent((message) => {
      if (message.type === "push_notification" && RUN_PUSHES.has(message.channel)) setMoved((n) => n + 1);
    });
  }, [client, connected]);

  useEffect(() => {
    if (!connected || taskIds.length === 0) {
      setIndex(ScheduledRunIndex.NONE);
      return;
    }
    let alive = true;
    void ScheduledRunIndex.load(client, taskIds).then((next) => {
      if (alive) setIndex(next);
    });
    return () => {
      alive = false;
    };
  }, [client, connected, taskIds, moved]);

  return index;
}
