/**
 * A scheduled run's notifications: started, finished, failed and gave up
 * each say so, a failure reads as Failed, and the button opens THAT run
 * by its title — while its chat is listed. A backend without run chats
 * keeps today's notice and its Scheduled-tasks button.
 */
import { describe, expect, it, vi } from "vitest";

import type { SchedulerEvent } from "../protocol/pushChannels";
import { NotificationAction } from "./notificationAction";
import { NotificationActions, type ChatEntry } from "./notificationActions";
import { PushNotice } from "./pushNotice";

const event = (over: Partial<SchedulerEvent>): SchedulerEvent => ({
  channel: "scheduler_completed",
  description: "nightly sync",
  result: "",
  taskId: "t1",
  sessionId: "run-1",
  runId: "r1",
  firedAt: "",
  outcome: "succeeded",
  ...over,
});

describe("a run's notice", () => {
  it.each([
    [{ channel: "scheduler_started", outcome: "" } as const, "Scheduled run started", "background"],
    [{ outcome: "succeeded" } as const, "Scheduled run finished", "done"],
    [{ outcome: "failed" } as const, "Scheduled run failed", "failed"],
    [{ outcome: "gave_up" } as const, "Scheduled run gave up", "failed"],
    [{ outcome: "" } as const, "Scheduled run completed", "background"],
  ])("%o reads %s, filed under %s", (over, title, category) => {
    const n = PushNotice.scheduler(event(over));
    expect(n.title).toBe(title);
    expect(n.category).toBe(category);
  });

  it("points at the run's chat and hands its ids back", () => {
    const n = PushNotice.scheduler(event({ result: "Synced." }));
    expect(n.target).toEqual({ kind: "session", label: "nightly sync", params: { session_id: "run-1" } });
    expect(n.data).toEqual({ channel: "scheduler_completed", task_id: "t1", session_id: "run-1", run_id: "r1" });
    expect(n.body).toBe("nightly sync\n\nSynced.");
  });

  it("keeps today's notice for a backend without run chats", () => {
    const n = PushNotice.scheduler(event({ sessionId: "", runId: "", outcome: "failed" }));
    expect(n.title).toBe("Scheduled task completed");
    expect(n.category).toBe("background");
    expect(n.target).toEqual({ kind: "schedule", label: "Scheduled tasks", params: { name: "nightly sync" } });
    expect(n.data).toEqual({ channel: "scheduler_completed", task_id: "t1" });
  });
});

const RUN: ChatEntry = { session_id: "run-1", name: "nightly sync · 29 Nov 03:00", scheduled_task_id: "t1" };

function actions(chats: ChatEntry[], openChat = vi.fn()) {
  return new NotificationActions(
    {
      chats,
      states: { of: () => ({ activity: "idle", unread: false }) },
      currentChat: "other",
      approvals: null,
      pages: { has: (k) => k === "schedule", label: () => "Scheduled tasks", routeLabel: () => "Scheduled tasks" },
      update: null,
    },
    { openChat, openPage: () => {}, showUpdate: () => {} },
  );
}

describe("the run's button", () => {
  it("opens that run, named by its title", () => {
    const openChat = vi.fn();
    const n = PushNotice.scheduler(event({})).toNotify();
    const action = actions([RUN], openChat).forToast({ target: n.target, category: n.category });
    expect(action?.label).toBe("Open run ‘nightly sync · 29 Nov 03:00’");
    expect(action?.decides).toBe(false);
    action?.run();
    expect(openChat).toHaveBeenCalledWith("run-1");
  });

  it("is not there until the run's chat is listed", () => {
    const n = PushNotice.scheduler(event({})).toNotify();
    expect(actions([]).forToast({ target: n.target, category: n.category })).toBeNull();
  });

  it("still says 'Open chat' for a chat the person started", () => {
    const action = actions([{ session_id: "c", name: "CV review" }]).forToast({
      target: { kind: "session", label: "CV review", params: { session_id: "c" } },
    });
    expect(action?.label).toBe("Open chat ‘CV review’");
  });

  it("cuts a long task name and keeps the run's time", () => {
    const long = { ...RUN, name: "weekly dependency audit of every repo · 23 Nov 08:30" };
    const action = actions([long]).forToast({
      target: { kind: "session", label: "x", params: { session_id: "run-1" } },
    });
    expect(action?.label).toBe("Open run ‘weekly dependency audit of every repo · 23 Nov 08:30’");
    expect(action?.text).toBe("Open run ‘weekly depen… · 23 Nov 08:30’");
  });
});

describe("a waiting run's decision button", () => {
  it("keeps the run's time when it cuts a long task name", () => {
    const long = { ...RUN, name: "weekly dependency audit of every repo · 23 Nov 08:30", has_paused_run: true };
    const action = actions([long]).forToast({
      target: { kind: "session", label: "x", params: { session_id: "run-1" } },
    });
    expect(action?.decides).toBe(true);
    expect(action?.text).toBe("Answer the approval in ‘weekly depen… · 23 Nov 08:30’");
  });

  it("cuts a plain chat's long name as before", () => {
    const name = "a chat with a very long name about many things";
    const action = actions([{ session_id: "c", name, has_paused_run: true }]).forToast({
      target: { kind: "session", label: "x", params: { session_id: "c" } },
    });
    expect(action?.text).toBe(`Answer the approval in ‘${NotificationAction.cut(name)}’`);
  });
});

describe("cutting a run title", () => {
  it("leaves a short title whole", () => {
    expect(NotificationAction.cutRun("nightly sync · 29 Nov 03:00")).toBe("nightly sync · 29 Nov 03:00");
  });

  it("cuts in the task's name, at exactly the button's length", () => {
    const cut = NotificationAction.cutRun("weekly dependency audit · 23 Nov 08:30");
    expect(cut).toBe("weekly depen… · 23 Nov 08:30");
    expect(cut).toHaveLength(28);
  });

  it("cuts as any name when there is no time, or no room for the task", () => {
    const plain = "a scheduled run title with no time in it at all";
    expect(NotificationAction.cutRun(plain)).toBe(NotificationAction.cut(plain));
    const tailHeavy = "abc · a very long tail that leaves no room at all";
    expect(NotificationAction.cutRun(tailHeavy)).toBe(NotificationAction.cut(tailHeavy));
    // Room for three characters of the task is not worth keeping.
    const scant = `nightly sync · ${"x".repeat(22)}`;
    expect(NotificationAction.cutRun(scant)).toBe(NotificationAction.cut(scant));
  });
});
