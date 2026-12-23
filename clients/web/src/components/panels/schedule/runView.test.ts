/**
 * How a task's runs and times read: durations and tokens in short words,
 * the clamp in the organisation's terms, and a task's time taken from its
 * UTC instant once the backend sends one.
 */
import { describe, expect, it } from "vitest";

import { clampNote, formatDuration, formatTokens, modeLabel, policyNote } from "./runView";
import { COMPARE, dueOf, seriesOf } from "./scheduleView";

describe("a run's figures", () => {
  it("reads a duration in seconds, minutes or hours", () => {
    expect(formatDuration(0)).toBe("");
    expect(formatDuration(Number.NaN)).toBe("");
    expect(formatDuration(41.6)).toBe("42s");
    expect(formatDuration(59.4)).toBe("59s");
    expect(formatDuration(60)).toBe("1m 00s");
    expect(formatDuration(125)).toBe("2m 05s");
    expect(formatDuration(3_599)).toBe("59m 59s");
    expect(formatDuration(3_725)).toBe("1h 02m");
    expect(formatDuration(86_400)).toBe("24h 00m");
  });

  it("reads tokens whole under a thousand, else in thousands", () => {
    expect(formatTokens(0)).toBe("");
    expect(formatTokens(999)).toBe("999 tokens");
    expect(formatTokens(1_000)).toBe("1.0k tokens");
    expect(formatTokens(9_940)).toBe("9.9k tokens");
    expect(formatTokens(12_400)).toBe("12k tokens");
  });

  it("names the modes, and an unknown one by itself", () => {
    expect(["default", "bypassPermissions", "dontAsk", "plan"].map(modeLabel)).toEqual(["Execute", "Auto", "Don't ask", "plan"]);
  });

  it("says what a clamped run was held to", () => {
    expect(clampNote({ clamped: false, effectiveMode: "default" })).toBe("");
    expect(clampNote({ clamped: true, effectiveMode: "dontAsk" })).toBe("clamped to Don't ask by your organisation's policy");
    expect(clampNote({ clamped: true, effectiveMode: "" })).toBe("clamped to Execute by your organisation's policy");
  });

  it("states the policy only for the latest run", () => {
    const clamped = { clamped: true, mode: "bypassPermissions" as const, effectiveMode: "default" };
    const free = { clamped: false, mode: "bypassPermissions" as const, effectiveMode: "bypassPermissions" };
    expect(policyNote([clamped, free])).toBe("Your organisation's policy does not allow Auto now, so the last run ran as Execute.");
    expect(policyNote([free, clamped])).toBe("");
    expect(policyNote([])).toBe("");
  });
});

describe("a task's time", () => {
  it("is its UTC instant when sent, else its scheduled time", () => {
    expect(dueOf({ scheduled_at: "2026-11-30T03:00:00", due_at: "2026-11-30T02:00:00+00:00" })).toBe(
      "2026-11-30T02:00:00+00:00",
    );
    expect(dueOf({ scheduled_at: "2026-11-30T02:00:00Z" })).toBe("2026-11-30T02:00:00Z");
    expect(dueOf({})).toBe("");
  });

  it("sorts by the instant, not by wall times in different zones", () => {
    const tokyo = { id: "tokyo", status: "pending", scheduled_at: "2026-11-30T09:00:00", due_at: "2026-11-30T00:00:00+00:00" };
    const ams = { id: "ams", status: "pending", scheduled_at: "2026-11-30T03:00:00", due_at: "2026-11-30T02:00:00+00:00" };
    expect([ams, tokyo].sort(COMPARE.soonest).map((t) => t.id)).toEqual(["tokyo", "ams"]);
    expect([tokyo, ams].sort(COMPARE.live).map((t) => t.id)).toEqual(["ams", "tokyo"]);
  });

  it("keeps its runs under its series, else its own id", () => {
    expect(seriesOf({ id: "occ", series_id: "first" })).toBe("first");
    expect(seriesOf({ id: "occ" })).toBe("occ");
    expect(seriesOf({})).toBe("");
  });
});
