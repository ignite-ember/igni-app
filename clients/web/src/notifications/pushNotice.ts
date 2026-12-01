/**
 * The notification a project-level push becomes: its title, its body,
 * where clicking it goes and what the host gets back.
 *
 * Background processes and scheduled tasks are not tied to a place in
 * the conversation, so they are notified rather than written into the
 * chat. The text is built here and nowhere else.
 */

import type { BackgroundProcessDone, SchedulerEvent } from "../protocol/pushChannels";
import type { CategoryKey } from "./category";
import type { NotifyInput } from "./notifier";

/** How much of a background command the notification shows. */
export const CMD_PREVIEW_CHARS = 160;
/** How much of a scheduled task's result the notification shows. */
export const RESULT_PREVIEW_CHARS = 240;

const ELLIPSIS = "…";

export class PushNotice {
  constructor(
    readonly title: string,
    readonly body: string,
    readonly data: Record<string, unknown>,
    readonly category: CategoryKey,
    readonly target?: NotifyInput["target"],
  ) {}

  static backgroundProcessDone(ev: BackgroundProcessDone): PushNotice {
    const cmd =
      ev.cmd.length > CMD_PREVIEW_CHARS ? ev.cmd.slice(0, CMD_PREVIEW_CHARS - 1) + ELLIPSIS : ev.cmd;
    const duration =
      typeof ev.durationSeconds === "number" ? ` · ${ev.durationSeconds.toFixed(1)}s` : "";
    const title =
      ev.exitCode === 0
        ? `Background process finished${duration}`
        : `Background process failed (exit ${ev.exitCode})${duration}`;
    return new PushNotice(title, cmd, { channel: ev.channel }, ev.exitCode === 0 ? "background" : "failed");
  }

  static scheduler(ev: SchedulerEvent): PushNotice {
    const description = ev.description || "(no description)";
    const result =
      ev.result.length > RESULT_PREVIEW_CHARS
        ? ev.result.slice(0, RESULT_PREVIEW_CHARS) + ELLIPSIS
        : ev.result;
    const body =
      ev.channel === "scheduler_completed" && result ? `${description}\n\n${result}` : description;
    const data = { channel: ev.channel, task_id: ev.taskId };
    if (!ev.sessionId) {
      // A backend without run chats: the task, on the Scheduled tasks page.
      const title =
        ev.channel === "scheduler_started" ? "Scheduled task started" : "Scheduled task completed";
      return new PushNotice(
        title,
        body,
        data,
        "background",
        // The task by name, so its button says which one it shows.
        { kind: "schedule", label: "Scheduled tasks", ...(ev.description ? { params: { name: ev.description } } : {}) },
      );
    }
    // The run's own chat: its button opens that run, by its title.
    const { title, category } = PushNotice.runHeading(ev);
    return new PushNotice(
      title,
      body,
      { ...data, session_id: ev.sessionId, run_id: ev.runId },
      category,
      { kind: "session", label: description, params: { session_id: ev.sessionId } },
    );
  }

  /** What a run's notification is headed, and where it is sorted: a run
   *  that failed or gave up reads as Failed. */
  private static runHeading(ev: SchedulerEvent): { title: string; category: CategoryKey } {
    if (ev.channel === "scheduler_started") return { title: "Scheduled run started", category: "background" };
    if (ev.outcome === "failed") return { title: "Scheduled run failed", category: "failed" };
    if (ev.outcome === "gave_up") return { title: "Scheduled run gave up", category: "failed" };
    if (ev.outcome === "succeeded") return { title: "Scheduled run finished", category: "done" };
    return { title: "Scheduled run completed", category: "background" };
  }

  toNotify(): NotifyInput {
    return { title: this.title, body: this.body, target: this.target, data: this.data, category: this.category };
  }
}
