import { describe, expect, it } from "vitest";

import type { ChatState } from "../chat/sessionStates";
import type { SessionEntry } from "../components/Sidebar";
import { ListedProcess } from "../components/panels/watcher/processWire";
import type { ScheduledRun } from "../protocol/scheduledRuns";
import { followProcesses, hasWidgets, upcomingFrom } from "./statusWidgets";
import {
  ASK_CHARS,
  LANE_ITEMS,
  TODAY_DOTS,
  askFrom,
  buildWidgetStatus,
  stepsFrom,
  waitFrom,
  askOfRequests,
  chatLink,
  pageLink,
  parseWidgetLink,
  sameStatus,
  type StatusSources,
  type WatchedProcess,
} from "./widgetStatus";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const IDLE: ChatState = { activity: "idle", unread: false };

function run(sessionId: string, outcome: ScheduledRun["outcome"], extra: Partial<ScheduledRun> = {}): ScheduledRun {
  return {
    runId: `r-${sessionId}`,
    taskId: "t-1",
    occurrenceId: "o-1",
    sessionId,
    title: "Nightly tests · 26 Dec 03:00",
    firedAt: "2026-12-26T11:00:00Z",
    endedAt: "",
    outcome,
    detail: "",
    tokens: 0,
    durationSeconds: 0,
    mode: "default",
    effectiveMode: "default",
    clamped: false,
    giveUpAt: "",
    sessionDeleted: false,
    ...extra,
  };
}

function sources(over: Partial<StatusSources> & { states?: Record<string, ChatState>; runs?: Record<string, ScheduledRun> }): StatusSources {
  const { states = {}, runs = {}, ...rest } = over;
  return {
    now: NOW,
    connected: true,
    chats: [],
    stateOf: (id) => states[id] ?? IDLE,
    runOf: (id) => runs[id] ?? null,
    upcoming: [],
    processes: [],
    ...rest,
  };
}

const chat = (id: string, name: string, extra: Partial<SessionEntry> = {}): SessionEntry => ({
  session_id: id,
  name,
  last_message_at: NOW - 60_000,
  ...extra,
});

describe("buildWidgetStatus", () => {
  it("puts a waiting chat under needs, a running one under running, an unread one under done", () => {
    const status = buildWidgetStatus(
      sources({
        chats: [chat("a", "Deploy to staging"), chat("b", "Refactor auth"), chat("c", "Fix login test"), chat("d", "Old chat")],
        states: {
          a: { activity: "waiting", unread: false },
          b: { activity: "running", unread: false },
          c: { activity: "idle", unread: true },
        },
      }),
    );
    expect(status.needs.map((i) => i.title)).toEqual(["Deploy to staging"]);
    expect(status.running.map((i) => i.title)).toEqual(["Refactor auth"]);
    expect(status.done).toEqual([{ kind: "chat", title: "Fix login test", link: chatLink("c"), at: NOW - 60_000, ok: true }]);
    expect(status.counts).toEqual({ needs: 1, running: 1, next: 0, done: 1, failed: 0 });
  });

  it("counts a chat the list repeats once", () => {
    const status = buildWidgetStatus(
      sources({ chats: [chat("a", "Twice"), chat("a", "Twice")], states: { a: { activity: "idle", unread: true } } }),
    );
    expect(status.counts.done).toBe(1);
  });

  it("counts a chat with a paused run as needing the person", () => {
    const status = buildWidgetStatus(sources({ chats: [chat("a", "Release", { has_paused_run: true })] }));
    expect(status.counts.needs).toBe(1);
  });

  it("reads a chat that went on running as running, though the list still says it paused", () => {
    const status = buildWidgetStatus(
      sources({ chats: [chat("a", "Release", { has_paused_run: true })], states: { a: { activity: "running", unread: false } } }),
    );
    expect(status.counts).toMatchObject({ needs: 0, running: 1 });
  });

  it("reads a scheduled run's chat as a job, by its task's name, with how it ended", () => {
    const status = buildWidgetStatus(
      sources({
        chats: [
          chat("j1", "Nightly tests · 26 Dec 03:00", { scheduled_task_id: "t-1" }),
          chat("j2", "Weekly report · 25 Dec 09:00", { scheduled_task_id: "t-2" }),
          chat("j3", "Backup · 26 Dec 01:00", { scheduled_task_id: "t-3" }),
        ],
        states: { j2: { activity: "idle", unread: true } },
        runs: {
          j1: run("j1", "running"),
          j2: run("j2", "failed", { endedAt: "2026-12-26T11:30:00Z" }),
          j3: run("j3", "waiting"),
        },
      }),
    );
    expect(status.running).toEqual([{ kind: "job", title: "Nightly tests", link: chatLink("j1"), since: Date.parse("2026-12-26T11:00:00Z") }]);
    expect(status.done).toEqual([{ kind: "job", title: "Weekly report", link: chatLink("j2"), at: Date.parse("2026-12-26T11:30:00Z"), ok: false }]);
    expect(status.needs.map((i) => i.title)).toEqual(["Backup"]);
    expect(status.counts.failed).toBe(1);
  });

  it("lists running processes, and finished ones only when their end was seen", () => {
    const processes: WatchedProcess[] = [
      { pid: 1, cmd: "npm run dev", running: true, startedAt: NOW - 600_000, exitCode: null },
      { pid: 2, cmd: "pytest -x", running: false, startedAt: NOW - 300_000, exitedAt: NOW - 1_000, exitCode: 1 },
      { pid: 3, cmd: "make old", running: false, startedAt: NOW - 9_000_000, exitCode: 0 },
    ];
    const status = buildWidgetStatus(sources({ processes }));
    expect(status.running).toEqual([{ kind: "watcher", title: "npm run dev", link: pageLink("watcher"), since: NOW - 600_000 }]);
    expect(status.done).toEqual([{ kind: "watcher", title: "pytest -x", link: pageLink("watcher"), at: NOW - 1_000, ok: false }]);
  });

  it("lists what is still to run soonest first, and drops what is overdue", () => {
    const status = buildWidgetStatus(
      sources({
        upcoming: [
          { title: "Later", dueAt: NOW + 3_600_000 },
          { title: "Soon", dueAt: NOW + 60_000 },
          { title: "Missed", dueAt: NOW - 60_000 },
        ],
      }),
    );
    expect(status.next.map((i) => [i.title, i.link])).toEqual([
      ["Soon", pageLink("schedule")],
      ["Later", pageLink("schedule")],
    ]);
  });

  it("orders what waits or runs longest first and what finished last first, and caps each lane", () => {
    const chats = Array.from({ length: 9 }, (_, i) => chat(`c${i}`, `Chat ${i}`, { last_message_at: NOW - i * 1000 }));
    const states = Object.fromEntries(chats.map((c) => [c.session_id, { activity: "running", unread: false } as ChatState]));
    const status = buildWidgetStatus(sources({ chats, states }));
    expect(status.counts.running).toBe(9);
    expect(status.running).toHaveLength(LANE_ITEMS);
    expect(status.running[0].title).toBe("Chat 8");
  });

  it("cuts long titles to one widget line's worth", () => {
    const status = buildWidgetStatus(sources({ chats: [chat("a", "x".repeat(200))], states: { a: { activity: "running", unread: false } } }));
    expect(status.running[0].title).toHaveLength(80);
    expect(status.running[0].title.endsWith("…")).toBe(true);
  });
});

describe("parseWidgetLink", () => {
  it("reads chats and pages, and nothing else", () => {
    expect(parseWidgetLink(chatLink("a b/c"))).toEqual({ chat: "a b/c" });
    expect(parseWidgetLink(pageLink("watcher"))).toEqual({ page: "watcher" });
    expect(parseWidgetLink("igni://")).toBeNull();
    expect(parseWidgetLink("https://igni.sh/chat/a")).toBeNull();
    expect(parseWidgetLink("igni://chat/%E0%A4%A")).toBeNull();
  });
});

describe("sameStatus", () => {
  it("ignores only when it was built", () => {
    const a = buildWidgetStatus(sources({}));
    expect(sameStatus(a, { ...a, at: a.at + 5_000 })).toBe(true);
    expect(sameStatus(a, { ...a, connected: false })).toBe(false);
    expect(sameStatus(null, null)).toBe(true);
    expect(sameStatus(a, null)).toBe(false);
  });
});

describe("the widget hook's helpers", () => {
  it("knows the widgets only inside the app, on either phone", () => {
    const at = (platform: string, native: boolean) =>
      ({ Capacitor: { isNativePlatform: () => native, getPlatform: () => platform } }) as unknown as Window;
    expect(hasWidgets(at("ios", true))).toBe(true);
    expect(hasWidgets(at("android", true))).toBe(true);
    expect(hasWidgets(at("web", false))).toBe(false);
    expect(hasWidgets({} as Window)).toBe(false);
  });

  it("takes pending tasks with a due time", () => {
    expect(
      upcomingFrom([
        { description: "Weekly report", status: "pending", due_at: "2026-12-27T09:00:00Z" },
        { description: "Done one", status: "completed", due_at: "2026-12-25T09:00:00Z" },
        { description: "No time", status: "pending" },
      ]),
    ).toEqual([{ title: "Weekly report", dueAt: Date.parse("2026-12-27T09:00:00Z") }]);
    expect(upcomingFrom(null)).toEqual([]);
  });

  it("gives a process an end time only when it was seen running first", () => {
    const first = followProcesses(
      new Map(),
      [new ListedProcess(1, "npm run dev", 60, true, null), new ListedProcess(2, "make", 5, false, 0)],
      NOW,
    );
    expect(first.get(1)).toMatchObject({ running: true, startedAt: NOW - 60_000 });
    expect(first.get(2)?.exitedAt).toBeUndefined();
    const later = followProcesses(first, [new ListedProcess(1, "npm run dev", 90, false, 0)], NOW + 30_000);
    expect(later.get(1)).toMatchObject({ running: false, startedAt: NOW - 60_000, exitedAt: NOW + 30_000, exitCode: 0 });
    expect(later.has(2)).toBe(false);
  });
});

describe("what a widget says about each chat", () => {
  const DAY = Date.parse("2026-12-26T00:00:00Z");

  it("quotes what a waiting chat asks, cut to fit the bubble", () => {
    const long = "x".repeat(ASK_CHARS + 40);
    const status = buildWidgetStatus(
      sources({
        chats: [chat("a", "Release"), chat("b", "Docs")],
        states: { a: { activity: "waiting", unread: false }, b: { activity: "waiting", unread: false } },
        askOf: (id) => (id === "a" ? "Tests pass. Merge to main?" : long),
      }),
    );
    const byTitle = Object.fromEntries(status.needs.map((i) => [i.title, i.ask]));
    expect(byTitle.Release).toBe("Tests pass. Merge to main?");
    expect(byTitle.Docs).toHaveLength(ASK_CHARS);
    expect(byTitle.Docs?.endsWith("…")).toBe(true);
  });

  it("offers Allow once and Reject for a chat waiting on a tool approval, not a plan", () => {
    const status = buildWidgetStatus(
      sources({
        chats: [chat("a", "Release"), chat("b", "Plan")],
        states: { a: { activity: "waiting", unread: false }, b: { activity: "waiting", unread: false } },
        canApprove: (id) => id === "a",
      }),
    );
    const byTitle = Object.fromEntries(status.needs.map((i) => [i.title, i.approve]));
    expect(byTitle.Release).toBe(true);
    expect(byTitle.Plan).toBeUndefined();
    expect(JSON.stringify(status)).not.toContain('"approve":false');
  });

  it("gives a running chat its steps, and none where it has no list", () => {
    const status = buildWidgetStatus(
      sources({
        chats: [chat("a", "Refactor"), chat("b", "Explore")],
        states: { a: { activity: "running", unread: false }, b: { activity: "running", unread: false } },
        stepsOf: (id) => (id === "a" ? { done: 9, total: 7, now: "Running the tests" } : undefined),
      }),
    );
    const byTitle = Object.fromEntries(status.running.map((i) => [i.title, i.steps]));
    expect(byTitle.Refactor).toEqual({ done: 7, total: 7, now: "Running the tests" });
    expect(byTitle.Explore).toBeUndefined();
    expect(JSON.stringify(status)).not.toContain('"steps":null');
  });

  it("draws a dot for each run that finished today, oldest first, red for a failure", () => {
    const status = buildWidgetStatus(
      sources({
        dayStart: DAY,
        chats: [
          chat("old", "Yesterday", { last_message_at: DAY - 1000 }),
          chat("a", "Morning", { last_message_at: DAY + 3_600_000 }),
          chat("job", "Nightly tests · 26 Dec 03:00", { scheduled_task_id: "t-1", last_message_at: DAY + 100 }),
          chat("busy", "Still going", { last_message_at: DAY + 7_200_000 }),
        ],
        states: { busy: { activity: "running", unread: false } },
        runs: { job: run("job", "failed", { endedAt: new Date(DAY + 2 * 3_600_000).toISOString() }) },
        processes: [{ pid: 1, cmd: "npm test", running: false, startedAt: DAY, exitedAt: DAY + 3 * 3_600_000, exitCode: 0 }],
      }),
    );
    expect(status.today).toEqual([true, false, true]);
  });

  it("keeps the latest dots only", () => {
    const chats = Array.from({ length: TODAY_DOTS + 5 }, (_, i) => chat(`c${i}`, `C${i}`, { last_message_at: DAY + i * 1000 }));
    expect(buildWidgetStatus(sources({ dayStart: DAY, chats })).today).toHaveLength(TODAY_DOTS);
  });
});

describe("askFrom", () => {
  const user = (content: string) => ({ role: "user", content });
  const said = (content: string) => ({ role: "assistant", content });
  const tool = (friendly_name: string, args = "") => ({ role: "tool", tool_name: "x", friendly_name, args, content: "" });

  it("takes igni's last question, with the sentence before it", () => {
    expect(askFrom([user("ship it"), said("I ran the suite. **Tests pass.** Merge to `main`?")])).toBe(
      "Tests pass. Merge to main?",
    );
  });

  it("does not take a call that ran for the one waiting on an approval", () => {
    const todo = { role: "tool", tool_name: "todo_write", args: 'todos=[{"content":"List the files"}]', content: "4 todos" };
    expect(askFrom([user("plan"), todo])).toBeUndefined();
    expect(askFrom([user("deploy"), said("Deploying now."), tool("Shell", "git push origin main")])).toBeUndefined();
  });

  it("takes igni's question over an earlier tool call", () => {
    expect(askFrom([user("fix"), tool("Read", "a.ts"), said("Found it. Should I also fix b.ts?")])).toBe(
      "Found it. Should I also fix b.ts?",
    );
  });

  it("asks about a plan waiting on the person", () => {
    expect(askFrom([user("plan it"), { role: "plan", status: "pending" }])).toBe("Here's my plan. Go ahead?");
  });

  it("asks nothing when igni asked no question, or said nothing since", () => {
    expect(askFrom([user("a"), said("One. Two. Three.")])).toBeUndefined();
    expect(askFrom([said("Earlier question?"), user("new message")])).toBeUndefined();
    expect(askFrom("not a list")).toBeUndefined();
  });
});

describe("stepsFrom", () => {
  it("names the step in plain words, without its Markdown", () => {
    expect(stepsFrom([{ status: "in_progress", activeForm: "Running `sleep 30` in the **shell**" }])?.now).toBe(
      "Running sleep 30 in the shell",
    );
  });

  it("counts the completed to-dos and names the one under way", () => {
    expect(
      stepsFrom([
        { content: "Read", status: "completed", activeForm: "Reading" },
        { content: "Test", status: "in_progress", activeForm: "Running the tests" },
        { content: "Ship", status: "pending", activeForm: "Shipping" },
      ]),
    ).toEqual({ done: 1, total: 3, now: "Running the tests" });
  });

  it("has no steps without a list", () => {
    expect(stepsFrom([])).toBeUndefined();
    expect(stepsFrom(null)).toBeUndefined();
    expect(stepsFrom([{ content: "Ship", status: "pending" }])).toEqual({ done: 0, total: 1 });
  });
});

describe("waitFrom", () => {
  it("says what the chat waits on", () => {
    expect(waitFrom([{ role: "user", content: "go" }, { role: "tool", tool_name: "Shell", args: "ls" }])).toBeUndefined();
    expect(waitFrom([{ role: "user", content: "plan" }, { role: "plan", status: "pending" }])?.kind).toBe("plan");
    expect(waitFrom([{ role: "user", content: "hi" }, { role: "assistant", content: "Which file?" }])).toEqual({ kind: "question", ask: "Which file?" });
    expect(waitFrom([])).toBeUndefined();
  });
});

describe("askOfRequests", () => {
  it("names the call waiting on an approval, with its command cut to fit", () => {
    expect(askOfRequests([{ tool_name: "Bash", friendly_name: "Bash", tool_args: { command: "sleep 15", timeout: 40 } }])).toBe("Can I run Bash: sleep 15?");
    expect(askOfRequests([{ tool_name: "write_file", tool_args: {} }])).toBe("Can I run write file?");
    const long = askOfRequests([{ tool_name: "Bash", tool_args: { command: `ls -la ${"x".repeat(90)}` } }]);
    expect(long?.startsWith("Can I run Bash: ls -la x")).toBe(true);
    expect(long).toContain("…?");
    expect(askOfRequests([{ tool_name: "Bash", tool_args: { command: "x".repeat(90) } }, { tool_name: "Read", tool_args: {} }])?.startsWith("Can I run Bash, and 1 more? xxx")).toBe(true);
    expect(
      askOfRequests([
        { tool_name: "Bash", tool_args: { command: "ls" } },
        { tool_name: "Bash", tool_args: { command: "pwd" } },
      ]),
    ).toBe("Can I run Bash, and 1 more? ls");
    expect(askOfRequests([])).toBeUndefined();
  });
});
