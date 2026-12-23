/**
 * A scheduled task's runs, as ``get_scheduled_task_runs`` lists them, and
 * the run modes ``set_scheduled_task_mode`` takes.
 *
 * Each run is a chat of its own (igni-core #89). An older backend has
 * neither RPC: {@link ScheduledRuns.fetch} answers ``null`` there, and the
 * views keep today's behaviour.
 */

import type { IgniClient } from "./client";
import { WirePayload } from "./wirePayload";

/** Where a run stands. */
export const RUN_OUTCOMES = ["running", "succeeded", "failed", "waiting", "gave_up"] as const;
export type RunOutcome = (typeof RUN_OUTCOMES)[number];

/** How a task's runs treat approvals: Execute, Auto, Don't ask. */
export const RUN_MODES = ["default", "bypassPermissions", "dontAsk"] as const;
export type RunMode = (typeof RUN_MODES)[number];

/** One run of a scheduled task. */
export interface ScheduledRun {
  runId: string;
  /** The task's series: every occurrence of a recurring task shares it. */
  taskId: string;
  occurrenceId: string;
  sessionId: string;
  /** The run chat's title: "<task> · 29 Nov 03:00". */
  title: string;
  /** ISO UTC. */
  firedAt: string;
  /** ISO UTC; empty while the run is going. */
  endedAt: string;
  outcome: RunOutcome;
  detail: string;
  tokens: number;
  durationSeconds: number;
  mode: RunMode;
  /** The mode the session actually ran in. */
  effectiveMode: string;
  /** The organisation's policy made the run stricter than its task asks. */
  clamped: boolean;
  /** ISO UTC, while waiting: when the run gives up. Empty otherwise. */
  giveUpAt: string;
  /** Retention dropped the run's chat; its record stays. */
  sessionDeleted: boolean;
}

export class ScheduledRuns {
  /** One run from the wire; ``null`` for a row with no run id. */
  static parse(raw: unknown): ScheduledRun | null {
    const p = new WirePayload(raw);
    const runId = p.text("run_id");
    if (!runId) return null;
    const input = p.number("input_tokens");
    const output = p.number("output_tokens");
    return {
      runId,
      taskId: p.text("task_id"),
      occurrenceId: p.text("occurrence_id"),
      sessionId: p.string("session_id"),
      title: p.string("title"),
      firedAt: p.string("fired_at"),
      endedAt: p.string("ended_at"),
      outcome: p.oneOf("outcome", RUN_OUTCOMES, "running"),
      detail: p.string("detail"),
      tokens: p.optionalNumber("tokens") ?? input + output,
      durationSeconds: p.number("duration_seconds"),
      mode: p.oneOf("mode", RUN_MODES, "default"),
      effectiveMode: p.string("effective_mode"),
      clamped: p.value("clamped") === true,
      giveUpAt: p.string("give_up_at"),
      sessionDeleted: p.value("session_deleted") === true,
    };
  }

  /** The runs of an answer, newest first as the backend lists them. */
  static listFrom(raw: unknown): ScheduledRun[] {
    if (!Array.isArray(raw)) return [];
    return raw.map((row) => ScheduledRuns.parse(row)).filter((run): run is ScheduledRun => run !== null);
  }

  /** The runs of the task `taskId` (any occurrence's id); ``null`` when the
   *  backend cannot list runs (it predates them) or the call failed. */
  static async fetch(client: Pick<IgniClient, "rpc">, taskId: string): Promise<ScheduledRun[] | null> {
    try {
      const raw = await client.rpc<unknown>("get_scheduled_task_runs", { task_id: taskId });
      return Array.isArray(raw) ? ScheduledRuns.listFrom(raw) : null;
    } catch {
      return null;
    }
  }
}
