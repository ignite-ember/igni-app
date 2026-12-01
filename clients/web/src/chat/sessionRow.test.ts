import { describe, expect, it } from "vitest";

import { SessionRow } from "./sessionRow";

describe("SessionRow", () => {
  it("reads a row under either id key and either timestamp", () => {
    expect(SessionRow.parse({ session_id: "s1", name: "A", updated_at: 10 })).toEqual(
      new SessionRow("s1", "A", 10),
    );
    expect(SessionRow.parse({ id: "s2", created_at: "20" })).toEqual(new SessionRow("s2", "", 20));
    expect(SessionRow.parse(null)).toEqual(new SessionRow("", "", 0));
  });

  it("lists a wrapped answer and a bare one", () => {
    expect(SessionRow.listFrom({ sessions: [{ id: "a" }] }).map((r) => r.sessionId)).toEqual(["a"]);
    expect(SessionRow.listFrom([{ id: "b" }]).map((r) => r.sessionId)).toEqual(["b"]);
    expect(SessionRow.listFrom(null)).toEqual([]);
    expect(SessionRow.listFrom({ sessions: "nope" })).toEqual([]);
  });

  it("names an entry by its name, else by when it was last used, else by its id", () => {
    expect(new SessionRow("s1", "Named", 0).toEntry()).toEqual({
      session_id: "s1",
      name: "Named",
      detail: "s1",
      has_paused_run: false,
      folder: "",
      last_message_at: 0,
    });
    expect(new SessionRow("s1", "", 0).toEntry().name).toBe("s1");
    const dated = new SessionRow("s1", "", 1_700_000_000).toEntry();
    expect(dated.name).toMatch(/^Chat · /);
    expect(dated.detail).toMatch(/^s1 · /);
  });

  it("reads the flag that says a run is waiting for the person", () => {
    // The backend sends it with every row of ``list_sessions``.
    expect(SessionRow.parse({ session_id: "s1", has_paused_run: true }).hasPausedRun).toBe(true);
    expect(SessionRow.parse({ session_id: "s1", has_paused_run: true }).toEntry().has_paused_run).toBe(
      true,
    );
  });

  it("reads a backend that does not send the flag as no run waiting", () => {
    // Older backends omit it entirely. That is not a session with a
    // paused run; it is a session whose state we do not know.
    expect(SessionRow.parse({ session_id: "s1" }).hasPausedRun).toBe(false);
    expect(SessionRow.parse({ session_id: "s1" }).toEntry().has_paused_run).toBe(false);
    // And a flag that is not a plain true is not a waiting run either.
    expect(SessionRow.parse({ session_id: "s1", has_paused_run: "true" }).hasPausedRun).toBe(false);
    expect(SessionRow.parse({ session_id: "s1", has_paused_run: 1 }).hasPausedRun).toBe(false);
    expect(SessionRow.parse({ session_id: "s1", has_paused_run: null }).hasPausedRun).toBe(false);
  });

  it("places an entry by its last message, else by when it last changed", () => {
    const row = SessionRow.parse({ session_id: "s1", updated_at: 10, last_message_at: 12_345 });
    expect(row.lastMessageAt).toBe(12_345);
    expect(row.toEntry().last_message_at).toBe(12_345);
    // Seconds become milliseconds, so the two orders agree.
    expect(SessionRow.parse({ session_id: "s1", updated_at: 10 }).toEntry().last_message_at).toBe(10_000);
    expect(SessionRow.parse({ session_id: "s1", last_message_at: "soon" }).lastMessageAt).toBe(0);
  });

  it("tags a scheduled run's chat with its task and fire time", () => {
    const entry = SessionRow.parse({
      session_id: "run-1",
      name: "nightly sync · 29 Nov 03:00",
      scheduled_task_id: "a1b2c3d4",
      scheduled_fired_at: "2026-11-29T02:00:00+00:00",
    }).toEntry();
    expect(entry.scheduled_task_id).toBe("a1b2c3d4");
    expect(entry.scheduled_fired_at).toBe("2026-11-29T02:00:00+00:00");
  });

  it("leaves the person's chat, and an older backend's, untagged", () => {
    for (const raw of [{ session_id: "c" }, { session_id: "c", scheduled_task_id: "", scheduled_fired_at: "" }]) {
      const entry = SessionRow.parse(raw).toEntry();
      expect("scheduled_task_id" in entry).toBe(false);
      expect("scheduled_fired_at" in entry).toBe(false);
    }
    expect(SessionRow.parse({ session_id: "c", scheduled_task_id: 7 }).scheduledTaskId).toBe("");
  });
});
