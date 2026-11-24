// @vitest-environment jsdom
/**
 * The sidebar cat's look: the open chat's run first, then the other
 * chats, with a celebration after a long run and an alarm after a
 * failed one, each gone after its few seconds.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AvatarMoments,
  BLOCKED_MS,
  DONE_MS,
  LONG_RUN_MS,
  avatarLook,
  useBotAvatarLook,
} from "./botAvatarLook";
import type { RunPhase } from "./runPhase";
import { SessionStates } from "./sessionStates";

function states(...rows: [string, string][]): SessionStates {
  const parsed = SessionStates.parse({
    sessions: rows.map(([session_id, state]) => ({ session_id, state, unread: false })),
  });
  if (!parsed) throw new Error("not states");
  return parsed;
}

describe("avatarLook", () => {
  it.each<[RunPhase, string]>([
    ["starting", "thinking"],
    ["streaming", "working"],
    ["finalizing", "working"],
    ["awaiting_approval", "waiting"],
  ])("the open chat's %s shows %s, over the other chats and any moment", (phase, state) => {
    expect(avatarLook(phase, "waiting", "done")).toEqual({ state, mood: "neutral" });
  });

  it("a failed run's alarm outranks a celebration and the other chats", () => {
    expect(avatarLook("idle", "waiting", "blocked")).toEqual({ state: "blocked", mood: "neutral" });
  });

  it("a celebration is done and happy, over the other chats", () => {
    expect(avatarLook("done", "running", "done")).toEqual({ state: "done", mood: "happy" });
  });

  it("with the open chat idle, another chat waiting shows waiting, running shows working", () => {
    expect(avatarLook("idle", "waiting", null).state).toBe("waiting");
    expect(avatarLook("cancelled", "running", null).state).toBe("working");
  });

  it("nothing going on is idle and neutral", () => {
    expect(avatarLook("done", "idle", null)).toEqual({ state: "idle", mood: "neutral" });
  });
});

describe("SessionStates.elsewhere", () => {
  it("ignores the open chat and idle ones", () => {
    const s = states(["a", "running"], ["b", "idle"]);
    expect(s.activeElsewhere("a")).toEqual([]);
    expect(s.elsewhere("a")).toBe("idle");
  });

  it("is waiting when any other chat waits, even beside a running one", () => {
    const s = states(["a", "running"], ["b", "waiting"], ["c", "running"]);
    expect(s.activeElsewhere("x").sort()).toEqual(["a", "b", "c"]);
    expect(s.elsewhere("x")).toBe("waiting");
  });

  it("is running when others only run", () => {
    expect(states(["a", "running"]).elsewhere("x")).toBe("running");
  });
});

describe("AvatarMoments", () => {
  it("celebrates the open chat's run when it lasted the long-run time", () => {
    const m = new AvatarMoments();
    m.phase("starting", 0);
    m.phase("streaming", 1_000);
    m.phase("done", LONG_RUN_MS);
    expect(m.current(LONG_RUN_MS)).toBe("done");
    expect(m.remaining(LONG_RUN_MS)).toBe(DONE_MS);
    expect(m.current(LONG_RUN_MS + DONE_MS - 1)).toBe("done");
    expect(m.current(LONG_RUN_MS + DONE_MS)).toBeNull();
    expect(m.remaining(LONG_RUN_MS + DONE_MS)).toBeNull();
  });

  it("does not celebrate a short run", () => {
    const m = new AvatarMoments();
    m.phase("starting", 0);
    m.phase("done", LONG_RUN_MS - 1);
    expect(m.current(LONG_RUN_MS - 1)).toBeNull();
  });

  it("times the run from its first active phase, not its last", () => {
    const m = new AvatarMoments();
    m.phase("starting", 0);
    m.phase("awaiting_approval", LONG_RUN_MS - 100);
    m.phase("streaming", LONG_RUN_MS - 50);
    m.phase("done", LONG_RUN_MS);
    expect(m.current(LONG_RUN_MS)).toBe("done");
  });

  it("does not celebrate a cancelled run, and a new run starts its own clock", () => {
    const m = new AvatarMoments();
    m.phase("starting", 0);
    m.phase("cancelled", LONG_RUN_MS);
    m.phase("starting", LONG_RUN_MS + 1);
    m.phase("done", LONG_RUN_MS + 2);
    expect(m.current(LONG_RUN_MS + 2)).toBeNull();
  });

  it("a done with no run seen is not celebrated", () => {
    const m = new AvatarMoments();
    m.phase("done", LONG_RUN_MS * 2);
    expect(m.current(LONG_RUN_MS * 2)).toBeNull();
  });

  it("raises the alarm for a failed run, however short, for its few seconds", () => {
    const m = new AvatarMoments();
    m.phase("starting", 0);
    m.phase("errored", 10);
    expect(m.current(10)).toBe("blocked");
    expect(m.current(10 + BLOCKED_MS - 1)).toBe("blocked");
    expect(m.current(10 + BLOCKED_MS)).toBeNull();
  });

  it("a celebration elsewhere does not hide a showing alarm", () => {
    const m = new AvatarMoments();
    m.chats(states(["b", "running"]), "a", 0);
    m.phase("starting", LONG_RUN_MS);
    m.phase("errored", LONG_RUN_MS);
    m.chats(states(["b", "idle"]), "a", LONG_RUN_MS + 1);
    expect(m.current(LONG_RUN_MS + 1)).toBe("blocked");
  });

  it("celebrates a long run another chat finished", () => {
    const m = new AvatarMoments();
    m.chats(states(["b", "running"]), "a", 0);
    m.chats(states(["b", "waiting"]), "a", 5_000);
    m.chats(states(["b", "idle"]), "a", LONG_RUN_MS);
    expect(m.current(LONG_RUN_MS)).toBe("done");
  });

  it("does not celebrate a short run elsewhere", () => {
    const m = new AvatarMoments();
    m.chats(states(["b", "running"]), "a", 0);
    m.chats(states(), "a", LONG_RUN_MS - 1);
    expect(m.current(LONG_RUN_MS - 1)).toBeNull();
  });

  it("does not celebrate a chat that was opened mid-run", () => {
    const m = new AvatarMoments();
    m.chats(states(["b", "running"]), "a", 0);
    m.chats(states(["b", "running"]), "b", LONG_RUN_MS);
    expect(m.current(LONG_RUN_MS)).toBeNull();
  });
});

describe("useBotAvatarLook", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("follows the run, celebrates a long one, and settles back to idle", () => {
    const { result, rerender } = renderHook(
      ({ phase }: { phase: RunPhase }) => useBotAvatarLook(phase, SessionStates.NONE, "a"),
      { initialProps: { phase: "idle" as RunPhase } },
    );
    expect(result.current.state).toBe("idle");

    rerender({ phase: "starting" });
    expect(result.current.state).toBe("thinking");
    rerender({ phase: "streaming" });
    expect(result.current.state).toBe("working");

    act(() => vi.setSystemTime(LONG_RUN_MS));
    rerender({ phase: "done" });
    expect(result.current).toEqual({ state: "done", mood: "happy" });

    act(() => {
      vi.advanceTimersByTime(DONE_MS);
    });
    expect(result.current).toEqual({ state: "idle", mood: "neutral" });
  });

  it("shows another chat's work while the open one is idle", () => {
    const { result, rerender } = renderHook(
      ({ s }: { s: SessionStates }) => useBotAvatarLook("idle", s, "a"),
      { initialProps: { s: SessionStates.NONE } },
    );
    rerender({ s: states(["b", "running"]) });
    expect(result.current.state).toBe("working");
    rerender({ s: states(["b", "waiting"]) });
    expect(result.current.state).toBe("waiting");
  });
});
