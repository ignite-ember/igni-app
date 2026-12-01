// @vitest-environment jsdom
/**
 * ``?demo=schedule`` draws from canned fixtures other demos reuse: the
 * fixtures hold together (every run chat has a record, the waiting run
 * waits), and the toasts a run raises name their runs.
 */
import { describe, expect, it } from "vitest";

import { ScheduledRuns } from "../protocol/scheduledRuns";
import { scheduleToasts } from "./ScheduleDemo";
import { NIGHTLY_TASK, RUN_SESSIONS, WAITING_RUN, WEEKLY_TASK, runRows, runTitle } from "./fixtures/scheduledRunsScenario";

describe("the scheduled-runs fixtures", () => {
  it("give every kept run chat a record, and drop the old runs' chats", () => {
    const records = [...ScheduledRuns.listFrom(runRows(NIGHTLY_TASK)), ...ScheduledRuns.listFrom(runRows(WEEKLY_TASK))];
    for (const chat of RUN_SESSIONS) expect(records.some((r) => r.sessionId === chat.session_id)).toBe(true);
    expect(records.filter((r) => r.sessionDeleted).length).toBeGreaterThan(0);
    expect(records.some((r) => r.clamped)).toBe(true);
  });

  it("title runs as igni-core does", () => {
    expect(runTitle("nightly sync", "2026-11-29T02:00:00.000Z")).toBe("nightly sync · 29 Nov 03:00");
    expect(WAITING_RUN.activity).toBe("waiting");
  });

  it("raise the five toasts a run can", () => {
    expect(scheduleToasts().map((t) => [t.text, t.category])).toEqual([
      ["Scheduled run started", "background"],
      ["A scheduled run needs you", "approval"],
      ["Scheduled run finished", "done"],
      ["Scheduled run failed", "failed"],
      ["Scheduled run gave up", "failed"],
    ]);
  });
});
