// @vitest-environment jsdom
/**
 * A scheduled run that pauses asks the person: one "Needs you" toast per
 * pause, not for the chat on screen, and its button opens the run's
 * approval only while the run still waits.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";

import type { SessionEntry } from "../components/Sidebar";
import type { NotifyInput } from "../notifications/notifier";
import { NotificationActions } from "../notifications/notificationActions";
import { RunApprovalNotices, useRunApprovalNotices } from "./runApprovalNotices";
import type { ChatActivity } from "./sessionStates";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const RUN: SessionEntry = { session_id: "run-1", name: "nightly sync · 29 Nov 03:00", scheduled_task_id: "t" };
const CHAT: SessionEntry = { session_id: "chat-1", name: "CV review" };

const statesOf = (byId: Record<string, ChatActivity>) => ({
  of: (id: string) => ({ activity: byId[id] ?? ("idle" as ChatActivity), unread: false }),
});

describe("which runs wait", () => {
  it("counts a run chat waiting by its state or its paused flag, never a plain chat", () => {
    const flagged = { ...RUN, session_id: "run-2", has_paused_run: true };
    const waiting = RunApprovalNotices.waiting(
      [RUN, CHAT, flagged, { ...RUN, session_id: "run-3" }],
      statesOf({ "run-1": "waiting", "chat-1": "waiting", "run-3": "running" }),
    );
    expect(waiting.map((s) => s.session_id)).toEqual(["run-1", "run-2"]);
  });
});

describe("what to raise", () => {
  it("raises a run once while it waits, again when it waits anew", () => {
    let step = RunApprovalNotices.step(new Set(), [RUN], "");
    expect(step.raise).toEqual([RUN]);
    step = RunApprovalNotices.step(step.told, [RUN], "");
    expect(step.raise).toEqual([]);
    step = RunApprovalNotices.step(step.told, [], "");
    expect(step.told.size).toBe(0);
    step = RunApprovalNotices.step(step.told, [RUN], "");
    expect(step.raise).toEqual([RUN]);
  });

  it("does not raise the run on screen, nor later when the person leaves it", () => {
    let step = RunApprovalNotices.step(new Set(), [RUN], RUN.session_id);
    expect(step.raise).toEqual([]);
    step = RunApprovalNotices.step(step.told, [RUN], "chat-1");
    expect(step.raise).toEqual([]);
  });

  it("names the run, its chat and the decision category", () => {
    expect(RunApprovalNotices.toast(RUN)).toEqual({
      title: "A scheduled run needs you",
      body: "nightly sync · 29 Nov 03:00 is waiting for your approval.",
      target: { kind: "session", label: RUN.name, params: { session_id: "run-1" } },
      category: "approval",
    });
    expect(RunApprovalNotices.toast({ session_id: "x", name: "" }).body).toBe(
      "A scheduled run is waiting for your approval.",
    );
  });

  it("gets a button that opens the approval only while the run waits", () => {
    const toast = RunApprovalNotices.toast(RUN);
    const openChat = vi.fn();
    const world = (activity: ChatActivity) =>
      new NotificationActions(
        {
          chats: [RUN],
          states: statesOf({ "run-1": activity }),
          currentChat: "chat-1",
          approvals: null,
          pages: { has: () => false, label: () => null, routeLabel: () => null },
          update: null,
        },
        { openChat, openPage: () => {}, showUpdate: () => {} },
      );
    const action = world("waiting").forToast({ target: toast.target, category: toast.category });
    expect(action?.decides).toBe(true);
    expect(action?.label).toBe("Answer the approval in ‘nightly sync · 29 Nov 03:00’");
    action?.run();
    expect(openChat).toHaveBeenCalledWith("run-1");
    // Answered: no decision is left, so the toast settles (Toasts drops an
    // approval toast whose action no longer decides).
    expect(world("idle").forToast({ target: toast.target, category: toast.category })?.decides).toBe(false);
  });
});

describe("useRunApprovalNotices", () => {
  it("toasts when a run starts waiting, once", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const notifier = { toast: vi.fn(), notify: vi.fn(async (_notice: NotifyInput) => {}) };
    let states = statesOf({});
    const { rerender } = renderHook(() => useRunApprovalNotices(notifier, [RUN, CHAT], states, "chat-1"));
    expect(notifier.toast).not.toHaveBeenCalled();
    states = statesOf({ "run-1": "waiting" });
    rerender();
    expect(notifier.toast).toHaveBeenCalledTimes(1);
    expect(notifier.toast.mock.calls[0][0].target.params.session_id).toBe("run-1");
    states = statesOf({ "run-1": "waiting" });
    rerender();
    expect(notifier.toast).toHaveBeenCalledTimes(1);
    expect(notifier.notify).not.toHaveBeenCalled();
  });

  it("tells the OS instead while igni is not in front", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const notifier = { toast: vi.fn(), notify: vi.fn(async (_notice: NotifyInput) => {}) };
    let states = statesOf({});
    const { rerender } = renderHook(() => useRunApprovalNotices(notifier, [RUN, CHAT], states, "chat-1"));
    states = statesOf({ "run-1": "waiting" });
    rerender();
    expect(notifier.toast).not.toHaveBeenCalled();
    expect(notifier.notify).toHaveBeenCalledTimes(1);
    expect(notifier.notify.mock.calls[0]?.[0]).toMatchObject({
      title: "A scheduled run needs you",
      category: "approval",
      data: { session_id: "run-1" },
    });
  });
});
