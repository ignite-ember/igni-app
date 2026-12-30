/**
 * A scheduled run that pauses on an approval asks the person: a "Needs
 * you" toast whose button opens the run's chat at its approval, or, while
 * igni is not in front, an OS notification ({@link AskNotices.inFront}).
 *
 * Raised once each time a run starts waiting, and not for the chat on
 * screen, whose approval is already in front of the person. The toast's
 * button is resolved against the run's state, so it leaves as soon as the
 * approval is answered ({@link NotificationActions}).
 */

import { useEffect, useRef } from "react";

import type { SessionEntry } from "../components/Sidebar";
import type { Notifier, ToastInput } from "../notifications/notifier";
import { AskNotices } from "./askNotices";
import type { SessionStates } from "./sessionStates";

export class RunApprovalNotices {
  /** The run chats waiting on the person now. */
  static waiting(sessions: readonly SessionEntry[], states: Pick<SessionStates, "of">): SessionEntry[] {
    return sessions.filter(
      (s) => !!s.scheduled_task_id && (states.of(s.session_id).activity === "waiting" || s.has_paused_run === true),
    );
  }

  /** The toast a waiting run raises. */
  static toast(run: Pick<SessionEntry, "session_id" | "name">): ToastInput {
    const name = run.name || "A scheduled run";
    return {
      title: "A scheduled run needs you",
      body: `${name} is waiting for your approval.`,
      target: { kind: "session", label: name, params: { session_id: run.session_id } },
      category: "approval",
    };
  }

  /** What to raise now, and the runs told about from here on: those still
   *  waiting that were told before, the chat on screen, and the new ones. */
  static step(
    told: ReadonlySet<string>,
    waiting: readonly SessionEntry[],
    currentId: string,
  ): { raise: SessionEntry[]; told: Set<string> } {
    const raise = waiting.filter((s) => !told.has(s.session_id) && s.session_id !== currentId);
    return { raise, told: new Set(waiting.map((s) => s.session_id)) };
  }
}

/** Raises a "Needs you" toast for each scheduled run that pauses, or an
 *  OS notification while igni is not in front. */
export function useRunApprovalNotices(
  notifier: Pick<Notifier, "toast" | "notify">,
  sessions: readonly SessionEntry[],
  states: Pick<SessionStates, "of">,
  currentId: string,
): void {
  const told = useRef<Set<string>>(new Set());
  useEffect(() => {
    const next = RunApprovalNotices.step(told.current, RunApprovalNotices.waiting(sessions, states), currentId);
    told.current = next.told;
    const inFront = AskNotices.inFront();
    for (const run of next.raise) {
      const toast = RunApprovalNotices.toast(run);
      if (inFront) notifier.toast(toast);
      else void notifier.notify({ ...toast, data: { session_id: run.session_id } });
    }
  }, [notifier, sessions, states, currentId]);
}
