/**
 * ``get_scheduled_task_runs`` read into runs: every field the views use,
 * a lenient fallback for each, and ``null`` from a backend that cannot
 * list runs — so the task page keeps today's shape there.
 */
import { describe, expect, it, vi } from "vitest";

import { ScheduledRuns } from "./scheduledRuns";

const ROW = {
  run_id: "r1",
  task_id: "series",
  occurrence_id: "occ1",
  session_id: "s1",
  title: "nightly sync · 29 Nov 03:00",
  fired_at: "2026-11-29T02:00:00+00:00",
  ended_at: "2026-11-29T02:01:10+00:00",
  outcome: "succeeded",
  detail: "Synced.",
  input_tokens: 800,
  output_tokens: 200,
  tokens: 1000,
  duration_seconds: 70,
  mode: "bypassPermissions",
  effective_mode: "default",
  clamped: true,
  give_up_at: null,
  session_deleted: false,
};

describe("a run from the wire", () => {
  it("reads every field", () => {
    expect(ScheduledRuns.parse(ROW)).toEqual({
      runId: "r1",
      taskId: "series",
      occurrenceId: "occ1",
      sessionId: "s1",
      title: "nightly sync · 29 Nov 03:00",
      firedAt: "2026-11-29T02:00:00+00:00",
      endedAt: "2026-11-29T02:01:10+00:00",
      outcome: "succeeded",
      detail: "Synced.",
      tokens: 1000,
      durationSeconds: 70,
      mode: "bypassPermissions",
      effectiveMode: "default",
      clamped: true,
      giveUpAt: "",
      sessionDeleted: false,
    });
  });

  it("adds the two token counts when the total is missing", () => {
    expect(ScheduledRuns.parse({ ...ROW, tokens: undefined })?.tokens).toBe(1000);
  });

  it("reads a waiting run's give-up time and a dropped chat", () => {
    const run = ScheduledRuns.parse({ ...ROW, outcome: "waiting", give_up_at: "2026-11-30T02:00:00Z", session_deleted: true });
    expect(run?.outcome).toBe("waiting");
    expect(run?.giveUpAt).toBe("2026-11-30T02:00:00Z");
    expect(run?.sessionDeleted).toBe(true);
  });

  it("never reads a truthy string as clamped or deleted", () => {
    const run = ScheduledRuns.parse({ ...ROW, clamped: "yes", session_deleted: 1 });
    expect(run?.clamped).toBe(false);
    expect(run?.sessionDeleted).toBe(false);
  });

  it("falls back on an unknown outcome and mode", () => {
    const run = ScheduledRuns.parse({ ...ROW, outcome: "exploded", mode: "plan" });
    expect(run?.outcome).toBe("running");
    expect(run?.mode).toBe("default");
  });

  it("drops a row without a run id", () => {
    expect(ScheduledRuns.parse({ ...ROW, run_id: "" })).toBeNull();
    expect(ScheduledRuns.parse(null)).toBeNull();
    expect(ScheduledRuns.listFrom([ROW, { run_id: "" }, { ...ROW, run_id: "r2" }]).map((r) => r.runId)).toEqual([
      "r1",
      "r2",
    ]);
    expect(ScheduledRuns.listFrom({ runs: [ROW] })).toEqual([]);
  });
});

describe("asking for a task's runs", () => {
  it("asks by the task id and keeps the backend's order", async () => {
    const rpc = vi.fn(async () => [ROW, { ...ROW, run_id: "r0" }]);
    const runs = await ScheduledRuns.fetch({ rpc } as never, "series");
    expect(rpc).toHaveBeenCalledWith("get_scheduled_task_runs", { task_id: "series" });
    expect(runs?.map((r) => r.runId)).toEqual(["r1", "r0"]);
  });

  it("answers null from a backend without the call", async () => {
    const rpc = vi.fn(async () => {
      throw new Error("unknown method get_scheduled_task_runs");
    });
    expect(await ScheduledRuns.fetch({ rpc } as never, "series")).toBeNull();
  });

  it("answers null for an answer that is not a list", async () => {
    expect(await ScheduledRuns.fetch({ rpc: async () => ({ ok: true }) } as never, "series")).toBeNull();
    expect(await ScheduledRuns.fetch({ rpc: async () => [] } as never, "series")).toEqual([]);
  });
});
