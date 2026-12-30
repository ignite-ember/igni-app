import { describe, expect, it } from "vitest";

import type { ChatState } from "../chat/sessionStates";
import type { SessionEntry } from "../components/Sidebar";
import type { ScheduledRun } from "../protocol/scheduledRuns";
import { ANSWER_MS, isLive, nextLiveRun, parseLiveAnswer, parseLiveRun, type LiveRun } from "./liveActivity";
import type { StatusSources, WidgetSteps } from "./widgetStatus";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const MIN = 60_000;
const IDLE: ChatState = { activity: "idle", unread: false };
const RUNNING: ChatState = { activity: "running", unread: false };
const WAITING: ChatState = { activity: "waiting", unread: false };

const chat = (id: string, name: string, extra: Partial<SessionEntry> = {}): SessionEntry => ({
  session_id: id,
  name,
  last_message_at: NOW - MIN,
  ...extra,
});

function sources(over: {
  chats?: SessionEntry[];
  states?: Record<string, ChatState>;
  runs?: Record<string, ScheduledRun>;
  steps?: Record<string, WidgetSteps>;
  asks?: Record<string, string>;
  approvable?: string[];
  connected?: boolean;
}): StatusSources {
  return {
    now: NOW,
    connected: over.connected ?? true,
    chats: over.chats ?? [],
    stateOf: (id) => over.states?.[id] ?? IDLE,
    runOf: (id) => over.runs?.[id] ?? null,
    upcoming: [],
    processes: [],
    askOf: (id) => over.asks?.[id],
    stepsOf: (id) => over.steps?.[id],
    canApprove: (id) => over.approvable?.includes(id) ?? false,
  };
}

const shown = (over: Partial<LiveRun> = {}): LiveRun => ({
  chat: "a",
  link: "igni://chat/a",
  title: "Refactor auth",
  phase: "running",
  since: NOW - 10 * MIN,
  ...over,
});

describe("nextLiveRun", () => {
  it("follows the chat that started running last, with its steps", () => {
    const run = nextLiveRun(
      sources({
        chats: [chat("old", "Old run", { last_message_at: NOW - 30 * MIN }), chat("new", "New run", { last_message_at: NOW - 2 * MIN }), chat("idle", "Idle")],
        states: { old: RUNNING, new: RUNNING },
        steps: { new: { done: 3, total: 7, now: "Running the tests" } },
      }),
      null,
    );
    expect(run).toEqual({
      chat: "new",
      link: "igni://chat/new",
      title: "New run",
      phase: "running",
      since: NOW - 2 * MIN,
      steps: { done: 3, total: 7, now: "Running the tests" },
    });
  });

  it("shows nothing when nothing runs", () => {
    expect(nextLiveRun(sources({ chats: [chat("a", "A")] }), null)).toBeNull();
  });

  it("starts a card for a chat that has just started waiting, not for an old wait", () => {
    const run = nextLiveRun(
      sources({ chats: [chat("a", "Asks at once", { last_message_at: NOW - MIN })], states: { a: WAITING }, asks: { a: "Can I run Shell: ls?" } }),
      null,
    );
    expect(run).toMatchObject({ chat: "a", phase: "waiting", ask: "Can I run Shell: ls?", since: NOW - MIN });
    const old = chat("a", "Old question", { last_message_at: NOW - 16 * MIN });
    expect(nextLiveRun(sources({ chats: [old], states: { a: WAITING } }), null)).toBeNull();
  });

  it("keeps its chat and its timer while another starts running", () => {
    const run = nextLiveRun(
      sources({
        chats: [chat("a", "Refactor auth", { last_message_at: NOW - MIN }), chat("b", "Newer", { last_message_at: NOW })],
        states: { a: RUNNING, b: RUNNING },
      }),
      shown(),
    );
    expect(run).toMatchObject({ chat: "a", phase: "running", since: NOW - 10 * MIN });
  });

  it("asks what the chat asks once it waits on the person, keeping how far it got", () => {
    const run = nextLiveRun(
      sources({ chats: [chat("a", "Refactor auth")], states: { a: WAITING }, asks: { a: "Tests pass. Merge to main?" } }),
      shown({ steps: { done: 6, total: 7 } }),
    );
    expect(run).toMatchObject({ phase: "waiting", ask: "Tests pass. Merge to main?", steps: { done: 6, total: 7 }, since: NOW - 10 * MIN });
  });

  it("offers Allow once and Reject only for a tool approval", () => {
    const src = (approvable: string[]) => sources({ chats: [chat("a", "Refactor auth")], states: { a: WAITING }, approvable });
    expect(nextLiveRun(src(["a"]), shown())?.approve).toBe(true);
    expect(nextLiveRun(src([]), shown())).not.toHaveProperty("approve");
    expect(nextLiveRun(sources({ chats: [chat("a", "Refactor auth")], states: { a: RUNNING }, approvable: ["a"] }), shown())).not.toHaveProperty("approve");
  });

  it("asks only what is read now, not what an earlier wait asked", () => {
    const src = sources({ chats: [chat("a", "Refactor auth")], states: { a: WAITING } });
    expect(nextLiveRun(src, shown({ phase: "waiting", ask: "Can I run Bash: sleep 40?" }))).not.toHaveProperty("ask");
  });

  it("says done when the run finishes, and failed for a scheduled run that failed", () => {
    expect(nextLiveRun(sources({ chats: [chat("a", "Refactor auth")] }), shown())).toMatchObject({ phase: "done", ended: NOW - MIN });
    const job = chat("a", "Nightly · 26 Dec 03:00", { scheduled_task_id: "t-1" });
    const failed = { outcome: "failed", firedAt: "", endedAt: new Date(NOW - 2 * MIN).toISOString() } as ScheduledRun;
    expect(nextLiveRun(sources({ chats: [job], runs: { a: failed } }), shown())).toMatchObject({ phase: "failed", title: "Nightly", ended: NOW - 2 * MIN });
  });

  it("changes nothing while the chats are not known", () => {
    const card = shown();
    expect(nextLiveRun(sources({ connected: false }), card)).toBe(card);
    expect(nextLiveRun(sources({ chats: [] }), card)).toBe(card);
  });

  it("ends the card when its chat is gone", () => {
    expect(nextLiveRun(sources({ chats: [chat("b", "Other")] }), shown())).toBeNull();
  });

  it("once a run is over, keeps it until another chat runs", () => {
    const over = shown({ phase: "done", ended: NOW - MIN });
    expect(nextLiveRun(sources({ chats: [chat("a", "Refactor auth")] }), over)).toBe(over);
    expect(nextLiveRun(sources({ chats: [chat("a", "Refactor auth"), chat("b", "Docs")], states: { b: RUNNING } }), over)).toMatchObject({
      chat: "b",
      phase: "running",
    });
  });
});

describe("parseLiveRun", () => {
  it("reads back the card it was given", () => {
    const card = shown({ phase: "waiting", ask: "Merge?", steps: { done: 1, total: 2, now: "Testing" } });
    expect(parseLiveRun(JSON.stringify(card))).toEqual(card);
    expect(isLive(card)).toBe(true);
    expect(isLive(shown({ phase: "done" }))).toBe(false);
  });

  it("has no card for nothing or for junk", () => {
    expect(parseLiveRun("")).toBeNull();
    expect(parseLiveRun("{")).toBeNull();
    expect(parseLiveRun(JSON.stringify({ chat: "a", link: "x", title: "t", phase: "sleeping", since: 1 }))).toBeNull();
  });
});

describe("parseLiveAnswer", () => {
  it("reads an answer given just now", () => {
    expect(parseLiveAnswer(JSON.stringify({ chat: "a", choice: "allow", at: NOW - 5_000 }), NOW)).toEqual({ chat: "a", choice: "allow", at: NOW - 5_000 });
    expect(parseLiveAnswer(JSON.stringify({ chat: "a", choice: "reject", at: NOW }), NOW)?.choice).toBe("reject");
  });

  it("drops an old answer, junk, or none", () => {
    expect(parseLiveAnswer(JSON.stringify({ chat: "a", choice: "allow", at: NOW - ANSWER_MS - 1 }), NOW)).toBeNull();
    expect(parseLiveAnswer(JSON.stringify({ chat: "a", choice: "always", at: NOW }), NOW)).toBeNull();
    expect(parseLiveAnswer(JSON.stringify({ chat: "", choice: "allow", at: NOW }), NOW)).toBeNull();
    expect(parseLiveAnswer("", NOW)).toBeNull();
    expect(parseLiveAnswer("nope", NOW)).toBeNull();
  });
});
