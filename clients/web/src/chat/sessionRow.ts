/**
 * One row of ``list_sessions``, and the sidebar entry it becomes.
 */

import type { SessionEntry } from "../components/Sidebar";
import { WirePayload } from "../protocol/wirePayload";

/** How a session's last activity reads in the sidebar. */
const WHEN_FORMAT: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};

export class SessionRow {
  constructor(
    readonly sessionId: string,
    readonly name: string,
    /** Seconds since the epoch; ``0`` when unknown. */
    readonly updatedAt: number,
    /** True when this session has a run waiting for the person to answer
     *  an approval. A backend that does not send the flag says nothing
     *  about waiting — not that it is waiting — so the flag counts only
     *  when it is a plain ``true``. */
    readonly hasPausedRun: boolean = false,
    /** The project folder this chat is bound to; empty when unknown.
     *  The sidebar groups chats by it. */
    readonly folder: string = "",
    /** When a message last went in or a reply came out, in milliseconds;
     *  ``0`` when the backend has not recorded one. */
    readonly lastMessageAt: number = 0,
    /** The scheduled task whose run this chat is; empty for the person's own. */
    readonly scheduledTaskId: string = "",
    /** When that run fired, ISO UTC; empty for the person's own chat. */
    readonly scheduledFiredAt: string = "",
  ) {}

  static parse(raw: unknown): SessionRow {
    const p = new WirePayload(raw);
    const id = String(p.value("session_id") ?? p.value("id") ?? "");
    const ts = Number(p.value("updated_at") ?? p.value("created_at") ?? 0) || 0;
    return new SessionRow(
      id,
      p.text("name"),
      ts,
      p.value("has_paused_run") === true,
      p.text("project_dir"),
      Number(p.value("last_message_at")) || 0,
      p.string("scheduled_task_id"),
      p.string("scheduled_fired_at"),
    );
  }

  /** The rows of an answer: wrapped (``{sessions: [...]}``, as the
   *  backend sends it) or a bare list. */
  static listFrom(result: unknown): SessionRow[] {
    const rows = Array.isArray(result) ? result : new WirePayload(result).list("sessions");
    return rows.map((row) => SessionRow.parse(row));
  }

  /** Until auto-naming runs after the first turn, a readable time
   *  beats a hex id. */
  toEntry(): SessionEntry {
    const when = this.updatedAt
      ? new Date(this.updatedAt * 1000).toLocaleString([], WHEN_FORMAT)
      : "";
    return {
      session_id: this.sessionId,
      name: this.name || (when ? `Chat · ${when}` : this.sessionId),
      detail: [this.sessionId, when].filter(Boolean).join(" · "),
      has_paused_run: this.hasPausedRun,
      folder: this.folder,
      // The sidebar's order: the last message, else when the chat changed.
      last_message_at: this.lastMessageAt || this.updatedAt * 1000,
      ...(this.scheduledTaskId
        ? { scheduled_task_id: this.scheduledTaskId, scheduled_fired_at: this.scheduledFiredAt }
        : {}),
    };
  }
}
