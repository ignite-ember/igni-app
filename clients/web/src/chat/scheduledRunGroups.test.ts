/**
 * The sidebar's split: a scheduled run's chat goes under its task, never
 * among the person's chats; groups and runs are newest first; a row says
 * when its run fired and how it stands, the live state over the record.
 * A backend that tags no session leaves the list exactly as it was.
 */
import { describe, expect, it } from "vitest";

import type { SessionEntry } from "../components/Sidebar";
import {
  fireTimeLabel,
  groupMark,
  runMark,
  runRowLabel,
  splitScheduledRuns,
  taskNameOf,
} from "./scheduledRunGroups";

const run = (id: string, task: string, firedAt: string, extra: Partial<SessionEntry> = {}): SessionEntry => ({
  session_id: id,
  name: `${task === "t-n" ? "nightly sync" : "weekly audit"} · title time`,
  scheduled_task_id: task,
  scheduled_fired_at: firedAt,
  ...extra,
});

const chat = (id: string, name: string): SessionEntry => ({ session_id: id, name });

describe("splitting the session list", () => {
  it("keeps every chat a chat when the backend tags no session", () => {
    const sessions = [chat("a", "Alpha"), chat("b", "Beta")];
    const split = splitScheduledRuns(sessions);
    expect(split.chats).toEqual(sessions);
    expect(split.groups).toEqual([]);
  });

  it("takes run chats out of the chat list and groups them under their task", () => {
    const sessions = [
      chat("a", "Alpha"),
      run("n1", "t-n", "2026-11-28T02:00:00Z"),
      chat("b", "Beta"),
      run("w1", "t-w", "2026-11-23T07:30:00Z"),
      run("n2", "t-n", "2026-11-29T02:00:00Z"),
    ];
    const split = splitScheduledRuns(sessions);
    expect(split.chats.map((c) => c.session_id)).toEqual(["a", "b"]);
    expect(split.groups.map((g) => [g.taskId, g.name, g.runs.map((r) => r.session_id)])).toEqual([
      ["t-n", "nightly sync", ["n2", "n1"]],
      ["t-w", "weekly audit", ["w1"]],
    ]);
  });

  it("puts the task with the newest run first", () => {
    const split = splitScheduledRuns([
      run("n1", "t-n", "2026-11-20T02:00:00Z"),
      run("w1", "t-w", "2026-11-23T07:30:00Z"),
    ]);
    expect(split.groups.map((g) => g.taskId)).toEqual(["t-w", "t-n"]);
  });

  it("orders by the last message when a run carries no fire time", () => {
    const split = splitScheduledRuns([
      run("old", "t-n", "", { last_message_at: 1_000 }),
      run("new", "t-n", "", { last_message_at: 2_000 }),
    ]);
    expect(split.groups[0].runs.map((r) => r.session_id)).toEqual(["new", "old"]);
  });
});

describe("a run's names", () => {
  it("reads the task's name off the run title, before its last ' · '", () => {
    expect(taskNameOf("nightly sync · 29 Nov 03:00")).toBe("nightly sync");
    expect(taskNameOf("sync · repos · 29 Nov 03:00")).toBe("sync · repos");
    expect(taskNameOf("untitled")).toBe("untitled");
    expect(taskNameOf("")).toBe("Scheduled task");
    expect(taskNameOf(" · 29 Nov 03:00")).toBe("· 29 Nov 03:00");
  });

  it("formats the fire time as the title does, in a given zone", () => {
    expect(fireTimeLabel("2026-11-29T02:00:00Z", "Europe/Amsterdam")).toBe("29 Nov 03:00");
    expect(fireTimeLabel("2026-07-01T22:05:00Z", "Europe/Amsterdam")).toBe("2 Jul 00:05");
    expect(fireTimeLabel("2026-11-29T15:30:00Z", "UTC")).toBe("29 Nov 15:30");
    expect(fireTimeLabel("", "UTC")).toBe("");
    expect(fireTimeLabel(undefined)).toBe("");
    expect(fireTimeLabel("not a date")).toBe("");
  });

  it("labels a row by its fire time, else by the time in its title", () => {
    expect(runRowLabel(run("x", "t-n", "2026-11-29T02:00:00Z"))).toBe(fireTimeLabel("2026-11-29T02:00:00Z"));
    expect(runRowLabel({ session_id: "y", name: "nightly sync · 29 Nov 03:00" })).toBe("29 Nov 03:00");
    expect(runRowLabel({ session_id: "z", name: "bare" })).toBe("bare");
  });
});

describe("a run's mark", () => {
  const entry = (extra: Partial<SessionEntry>) => run("r", "t-n", "2026-11-29T02:00:00Z", extra);

  it("says what the chat is doing now before what the record says", () => {
    expect(runMark(entry({ activity: "running" }), { outcome: "succeeded" })).toBe("running");
    expect(runMark(entry({ activity: "waiting" }), { outcome: "running" })).toBe("waiting");
    expect(runMark(entry({ has_paused_run: true }), { outcome: "succeeded" })).toBe("waiting");
    expect(runMark(entry({ activity: "running", has_paused_run: true }), null)).toBe("running");
  });

  it("falls back to the record, and to nothing", () => {
    for (const outcome of ["succeeded", "failed", "gave_up", "waiting", "running"] as const) {
      expect(runMark(entry({ activity: "idle" }), { outcome })).toBe(outcome);
    }
    expect(runMark(entry({}), null)).toBeNull();
    expect(runMark(entry({}), undefined)).toBeNull();
  });

  it("lights a collapsed group with a waiting run first, then a running one", () => {
    expect(groupMark([entry({ activity: "running" }), entry({ activity: "waiting" })])).toBe("waiting");
    expect(groupMark([entry({}), entry({ activity: "running" })])).toBe("running");
    expect(groupMark([entry({}), entry({ activity: "idle" })])).toBeNull();
    expect(groupMark([])).toBeNull();
  });
});
