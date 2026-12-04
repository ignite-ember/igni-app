import { beforeEach, describe, expect, it } from "vitest";
import { formatStats } from "../components/statsLine";
import type { ServerMessage } from "../protocol/messages";
import type { ChatItem, StatsItem, UserItem } from "./chatItem";
import { ChatItemFactory } from "./chatItemFactory";
import { ChatItemIds } from "./chatItemIds";
import { ChatTranscript } from "./chatTranscript";

const delta = (text: string, is_thinking = false): ServerMessage =>
  ({ type: "content_delta", text, is_thinking }) as ServerMessage;

const toolStarted: ServerMessage = {
  type: "tool_started",
  tool_name: "read_file",
  friendly_name: "Read",
  args_summary: "settings.py",
  run_id: "r1",
} as ServerMessage;

const toolCompleted: ServerMessage = {
  type: "tool_completed",
  summary: "ok",
  full_result: "content",
  run_id: "r1",
  has_markup: false,
  diff_rows: null,
  is_error: false,
} as ServerMessage;

let factory: ChatItemFactory;
beforeEach(() => {
  factory = new ChatItemFactory(new ChatItemIds());
});

const transcript = (items: ChatItem[] = []) => new ChatTranscript(items, factory);

function play(events: ServerMessage[], items: ChatItem[] = []): ChatItem[] {
  return events.reduce((t, e) => t.applyServerMessage(e), transcript(items)).items;
}

describe("ChatTranscript#applyServerMessage", () => {
  it("routes content_delta by is_thinking flag (BE does the parse)", () => {
    const items = play([delta("hidden", true), delta("the answer")]);
    expect(items.map((i) => i.kind)).toEqual(["thinking", "assistant"]);
    expect((items[0] as { text: string }).text).toBe("hidden");
    expect((items[1] as { text: string }).text).toBe("the answer");
  });

  it("BE pre-classifies chunks; the FE routes by is_thinking", () => {
    const items = play([
      delta("thinking chunk", true),
      delta("visible chunk with <think> literal", false),
    ]);
    expect(items.map((i) => i.kind)).toEqual(["thinking", "assistant"]);
    expect((items[0] as { text: string }).text).toBe("thinking chunk");
    expect((items[1] as { text: string }).text).toBe("visible chunk with <think> literal");
  });

  it("merges consecutive same-kind deltas into one item", () => {
    const items = play([delta("Hello "), delta("world")]);
    expect(items).toHaveLength(1);
    expect((items[0] as { text: string }).text).toBe("Hello world");
  });

  it("respects the is_thinking flag from Agno reasoning events", () => {
    const items = play([delta("native reasoning", true), delta("answer")]);
    expect(items.map((i) => i.kind)).toEqual(["thinking", "assistant"]);
  });

  it("BE already split reasoning: deltas arrive pre-classified", () => {
    // The BE routes thinking-mode chunks as is_thinking=true and
    // visible-mode chunks as is_thinking=false across one run; the
    // FE just appends to the right bubble by is_thinking.
    const items = play([
      delta("before tool", false),
      toolStarted,
      delta("post tool", false),
    ]);
    expect(items.map((i) => i.kind)).toEqual(["assistant", "tool", "assistant"]);
  });

  it("updates the running tool card on completion", () => {
    const items = play([toolStarted, toolCompleted]);
    const tool = items[0] as Extract<ChatItem, { kind: "tool" }>;
    expect(tool.status).toBe("done");
    expect(tool.result).toBe("content");
  });

  it("shows a tool's output without the wrapper igni puts round it for the model", () => {
    const items = play([
      toolStarted,
      { ...toolCompleted, full_result: "<untrusted_tool_output nonce=6ad364b6>\nls out\n</untrusted_tool_output nonce=6ad364b6>" } as ServerMessage,
    ]);
    expect((items[0] as Extract<ChatItem, { kind: "tool" }>).result).toBe("ls out");
  });

  it("marks failed tools as errors", () => {
    const items = play([
      toolStarted,
      { ...toolCompleted, is_error: true } as ServerMessage,
    ]);
    const tool = items[0] as Extract<ChatItem, { kind: "tool" }>;
    expect(tool.status).toBe("error");
  });

  it("shows a call rejected in the approval dialog as rejected, not done or failed", () => {
    const items = play([
      toolStarted,
      {
        ...toolCompleted,
        full_result: "Not run: the user rejected this call when asked to approve it.",
        is_rejected: true,
      } as ServerMessage,
    ]);
    const tool = items[0] as Extract<ChatItem, { kind: "tool" }>;
    expect(tool.status).toBe("rejected");
  });

  // ── tool_error event (separate from tool_completed{is_error}) ──
  // ``tool_error`` is the dedicated error event the BE emits when
  // a tool raises rather than returning a result. Walks back the
  // items list to find the most recent ``running`` tool card and
  // patches it with the error. If no running tool is found, falls
  // through to a standalone error item (defensive — tool_error
  // arriving with no prior tool_started shouldn't disappear).

  it("tool_error patches the running tool card with the error message", () => {
    const items = play([
      toolStarted,
      {
        type: "tool_error",
        error: "permission denied",
        run_id: "r1",
      } as ServerMessage,
    ]);
    expect(items).toHaveLength(1);
    const tool = items[0] as Extract<ChatItem, { kind: "tool" }>;
    expect(tool.kind).toBe("tool");
    expect(tool.status).toBe("error");
    expect(tool.result).toBe("permission denied");
    expect(tool.isError).toBe(true);
  });

  it("tool_error only patches a RUNNING tool (skips already-completed)", () => {
    // Defensive — if a stale tool_error arrives after the tool
    // completed normally, don't reopen the closed card. The
    // walk-back skips any non-running tool.
    const items = play([
      toolStarted,
      toolCompleted,
      {
        type: "tool_error",
        error: "ghost error",
        run_id: "r1",
      } as ServerMessage,
    ]);
    // The completed tool stays done; the error spawns a
    // standalone error item.
    const tool = items[0] as Extract<ChatItem, { kind: "tool" }>;
    expect(tool.status).toBe("done");
    // And the error landed as a separate item.
    expect(items.at(-1)?.kind).toBe("error");
  });

  it("tool_error with no prior tool_started spawns a standalone error item", () => {
    // The fallback at the end of the case branch — don't
    // silently drop the error.
    const items = play([
      {
        type: "tool_error",
        error: "out-of-band failure",
        run_id: "x",
      } as ServerMessage,
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("error");
    expect((items[0] as { text: string }).text).toBe("out-of-band failure");
  });

  it("tool_error patches its run's OLDEST running tool (multiple cards)", () => {
    // Two concurrent tool cards both running. Agno starts a turn's
    // parallel calls together and reports them in the order it
    // started them, so the error is the oldest one's.
    const second: ServerMessage = {
      ...toolStarted,
      tool_name: "edit_file",
      friendly_name: "Edit",
      run_id: "r1",
    } as ServerMessage;
    const items = play([
      toolStarted,
      second,
      {
        type: "tool_error",
        error: "edit failed",
        run_id: "r1",
      } as ServerMessage,
    ]);
    const first = items[0] as Extract<ChatItem, { kind: "tool" }>;
    const last = items[1] as Extract<ChatItem, { kind: "tool" }>;
    // Second tool still running.
    expect(last.status).toBe("running");
    // First tool got the error.
    expect(first.status).toBe("error");
    expect(first.result).toBe("edit failed");
  });

  // ── run_error / error / info top-level events ─────────────

  it("run_error appends an error item", () => {
    const items = play([
      { type: "run_error", error: "model timed out" } as ServerMessage,
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("error");
    expect((items[0] as { text: string }).text).toBe("model timed out");
  });

  it("error event appends an error item", () => {
    // The plain ``error`` event (vs ``run_error`` which carries
    // a run_id) — same shape, same handling.
    const items = play([
      { type: "error", text: "connection lost" } as ServerMessage,
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("error");
    expect((items[0] as { text: string }).text).toBe("connection lost");
  });

  it("info event appends an info item", () => {
    // Info events surface BE-side notifications (e.g. "Artifacts
    // sync loaded 5 entries"). Distinct from error styling.
    const items = play([
      { type: "info", text: "artifacts sync complete" } as ServerMessage,
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("info");
    expect((items[0] as { text: string }).text).toBe("artifacts sync complete");
  });

  it("unknown event types fall through (default branch — no-op)", () => {
    // Forward-compat — if the BE adds a new event type the FE
    // doesn't recognise, items pass through unchanged rather
    // than crashing.
    const items = play([
      delta("existing content"),
      { type: "some_future_event", payload: { x: 1 } } as unknown as ServerMessage,
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("assistant");
  });

  it("returns the same list for a message type it does not handle", () => {
    const items = play([delta("existing content")]);
    expect(play([{ type: "some_future_event" } as unknown as ServerMessage], items)).toBe(items);
    expect(
      play(
        [{ type: "model_completed", input_tokens: 1, output_tokens: 1, run_id: "r1", parent_run_id: null }],
        items,
      ),
    ).toBe(items);
  });

  it("returns the same list for an empty content_delta", () => {
    const items = play([delta("x")]);
    expect(play([delta("")], items)).toBe(items);
  });

  it("returns the same list when tool_completed finds no running tool", () => {
    const items = play([delta("x")]);
    expect(play([toolCompleted], items)).toBe(items);
  });

  it("marks a sub-agent run with an arrow and its name", () => {
    const items = play([
      { type: "run_started", agent_name: "researcher", run_id: "s1", parent_run_id: "r1", model: "m" },
    ]);
    expect(items).toMatchObject([{ kind: "agent", text: "→ researcher" }]);
  });

  it("drops the sub-agent marker while a streaming orchestrate card is last", () => {
    const card: ChatItem = { kind: "orchestrate", id: 1, cardId: "c", agents: {}, order: [], streaming: true };
    const items = [card];
    expect(
      play([{ type: "run_started", agent_name: "x", run_id: "s1", parent_run_id: "r1", model: "m" }], items),
    ).toBe(items);
  });

  it("stamps a top-level run's id on the newest untagged user message", () => {
    const user: UserItem = { kind: "user", id: 1, text: "hi" };
    const items = play(
      [{ type: "run_started", agent_name: "igni", run_id: "r9", parent_run_id: null, model: "m" }],
      [user],
    );
    expect(items[0]).toMatchObject({ kind: "user", runId: "r9" });
    expect(typeof (items[0] as UserItem).startedAt).toBe("number");
  });

  it("returns the same list when streaming_done matches no user message", () => {
    const items: ChatItem[] = [{ kind: "user", id: 1, text: "hi", runId: "other" }];
    expect(play([{ type: "streaming_done", run_id: "r1" }], items)).toBe(items);
  });
});

describe("run stats line", () => {
  const modelCompleted = (input: number, output: number): ServerMessage =>
    ({ type: "model_completed", input_tokens: input, output_tokens: output, run_id: "r1", parent_run_id: "" }) as ServerMessage;
  const runCompleted = (
    input: number,
    output: number,
    duration: number,
    parent = "",
    reasoning = 0,
  ): ServerMessage =>
    ({
      type: "run_completed",
      input_tokens: input,
      output_tokens: output,
      reasoning_tokens: reasoning,
      duration,
      run_id: "r1",
      parent_run_id: parent,
    }) as ServerMessage;

  // Stats items render via formatStats — exercise that path here so
  // the tests pin the visible string the chat shows.
  const statsItem = (item: ChatItem): StatsItem => {
    if (item.kind !== "stats") throw new Error("not a stats item: " + item.kind);
    return item;
  };
  const statsText = (item: ChatItem) => formatStats(statsItem(item));

  // 'out' / 'think' now count chars-of-rendered-text/4. Build helpers
  // that emit deltas of the right size so we can assert clean counts.
  const reply = (tokens: number) => delta("a".repeat(tokens * 4));      // visible
  const think = (tokens: number) => delta("a".repeat(tokens * 4), true); // reasoning
  const lastStats = (items: ChatItem[]) =>
    items.filter((i) => i.kind === "stats").at(-1) as ChatItem;

  it("does not render per-step model_completed badges", () => {
    expect(
      play([modelCompleted(14000, 90), modelCompleted(15000, 80)]).filter(
        (i) => i.kind === "stats",
      ),
    ).toHaveLength(0);
  });

  it("renders one roll-up line with duration on run_completed", () => {
    const items = play([reply(240), runCompleted(27400, 240, 12.4)]);
    expect(statsText(lastStats(items))).toBe("✦ 27.4k in · 240 out · 12.4s");
  });

  it("formats minute-scale durations and skips zero duration", () => {
    expect(
      statsText(lastStats(play([reply(1), runCompleted(1000, 1, 75)]))),
    ).toContain("1m 15s");
    expect(
      statsText(lastStats(play([reply(1), runCompleted(1000, 1, 0)]))),
    ).toBe("✦ 1.0k in · 1 out");
  });

  it("ignores sub-agent run_completed events", () => {
    expect(
      play([runCompleted(5000, 50, 3, "parent-run")]).filter(
        (i) => i.kind === "stats",
      ),
    ).toHaveLength(0);
  });

  it("splits visible thinking and visible reply into separate segments", () => {
    // Reasoning model: 280 tokens of thinking, 50 tokens of visible
    // reply. Agno billed it as 330 output total (280 reasoning) — we
    // don't read those for display; we count what we rendered.
    const items = play([think(280), reply(50), runCompleted(22000, 330, 16, "", 280)]);
    expect(statsText(lastStats(items))).toBe("✦ 22.0k in · 280 think · 50 out · 16.0s");
  });

  it("correctStats replaces input with count_context_tokens", () => {
    const items = play([think(280), reply(50), runCompleted(22000, 330, 16, "", 280)]);
    const fixed = transcript(items).correctStats("r1", 13900).items;
    expect(statsText(lastStats(fixed))).toBe(
      "✦ 13.9k in · 280 think · 50 out · 16.0s",
    );
    // Other stats items (different runId) shouldn't move.
    const otherRun = transcript(items).correctStats("r2", 9999).items;
    expect(statsText(lastStats(otherRun))).toBe(
      "✦ 22.0k in · 280 think · 50 out · 16.0s",
    );
  });

  it("lands the stats line just before the next user turn", () => {
    const items = play([
      { type: "run_started", agent_name: "igni", run_id: "r1", parent_run_id: null, model: "m" },
    ], [{ kind: "user", id: 100, text: "first" }]);
    const withReply = play([reply(10)], items);
    const withNext: ChatItem[] = [...withReply, { kind: "user", id: 101, text: "second" }];
    const done = play([runCompleted(1000, 10, 1)], withNext);
    expect(done.map((i) => i.kind)).toEqual(["user", "assistant", "stats", "user"]);
  });

  it("settles the turn's streaming orchestrate card on run_completed", () => {
    const card: ChatItem = { kind: "orchestrate", id: 1, cardId: "c", agents: {}, order: [], streaming: true };
    const items = play([runCompleted(0, 0, 1)], [card]);
    expect(items[0]).toMatchObject({ kind: "orchestrate", streaming: false });
  });

  it("returns the same list for a sub-agent run_completed", () => {
    const items = play([reply(1)]);
    expect(play([runCompleted(5000, 50, 3, "parent-run")], items)).toBe(items);
  });
});

describe("a message queued behind a run in flight (R645)", () => {
  const runStarted = (run_id: string): ServerMessage =>
    ({ type: "run_started", run_id, parent_run_id: "", agent_name: "igni" }) as ServerMessage;
  const runCompleted = (run_id: string): ServerMessage =>
    ({
      type: "run_completed",
      input_tokens: 20500,
      output_tokens: 146,
      reasoning_tokens: 0,
      duration: 51.6,
      run_id,
      parent_run_id: "",
    }) as ServerMessage;

  it("waits below the streaming reply, then runs as its own turn", () => {
    let t = transcript([factory.user("Write a story")]);
    t = t.applyServerMessage(runStarted("r1")).applyServerMessage(delta("Once upon "));
    // Queued while the story streams.
    t = t.append(factory.queuedUser("Then say BANANA")).append(factory.queuedNote("Queued"));
    t = t.applyServerMessage(delta("a time.")).applyServerMessage(runCompleted("r1"));

    // The story stays one block, its stats under it, the queued message below.
    expect(t.items.map((i) => i.kind)).toEqual(["user", "assistant", "stats", "user", "info"]);
    expect((t.items[1] as Extract<ChatItem, { kind: "assistant" }>).text).toBe("Once upon a time.");

    // The queued run starts: the note goes and the reply is a new block.
    t = t.applyServerMessage(runStarted("r2")).applyServerMessage(delta("BANANA-QUEUE"));
    expect(t.items.map((i) => i.kind)).toEqual(["user", "assistant", "stats", "user", "assistant"]);
    expect(t.items[3]).toMatchObject({ text: "Then say BANANA", runId: "r2" });
    expect(t.items[3]).not.toHaveProperty("queued", true);
    expect((t.items[4] as Extract<ChatItem, { kind: "assistant" }>).text).toBe("BANANA-QUEUE");
  });

  it("is not started by the running turn's own run_started", () => {
    let t = transcript([factory.user("first")]);
    // Queued before the first run_started arrived.
    t = t.append(factory.queuedUser("second")).append(factory.queuedNote("Queued"));
    t = t.applyServerMessage(runStarted("r1"));
    expect(t.items[0]).toMatchObject({ text: "first", runId: "r1" });
    expect(t.items.slice(1).map((i) => (i as { queued?: boolean }).queued)).toEqual([true, true]);
    // A resumed run re-announcing itself does not start it either.
    t = t.applyServerMessage(runStarted("r1"));
    expect(t.hasQueued).toBe(true);
  });

  it("settles into ordinary messages when nothing runs any more", () => {
    const t = transcript([factory.user("a"), factory.queuedUser("b"), factory.queuedNote("Queued")]);
    const settled = t.settleQueued();
    expect(settled.items.map((i) => i.kind)).toEqual(["user", "user"]);
    expect(settled.hasQueued).toBe(false);
  });
});

describe("a queued message the working turn takes in at a tool call (F10)", () => {
  const runStarted = (run_id: string): ServerMessage =>
    ({ type: "run_started", run_id, parent_run_id: "", agent_name: "igni" }) as ServerMessage;
  const runCompleted = (run_id: string): ServerMessage =>
    ({
      type: "run_completed",
      input_tokens: 1000,
      output_tokens: 40,
      reasoning_tokens: 0,
      duration: 9,
      run_id,
      parent_run_id: "",
    }) as ServerMessage;
  const tool = (full_result: string, summary = "ok"): ServerMessage[] => [
    toolStarted,
    { ...toolCompleted, full_result, summary } as ServerMessage,
  ];
  const carrying = (result: string, ...texts: string[]) =>
    `${result}\n\n[USER MESSAGE WHILE YOU WERE WORKING]\n${texts.map((x) => `- ${x}`).join("\n")}\n[END USER MESSAGE]`;
  const texts = (items: ChatItem[]) =>
    items.map((i) => `${i.kind}:${"text" in i ? i.text : ""}${"queued" in i && i.queued ? " (queued)" : ""}`);
  const queue = (t: ChatTranscript, text: string) =>
    t.append(factory.queuedUser(text)).append(factory.queuedNote("Queued"));

  it("stays queued below the turn until a tool call carries it, then is sent right after that call", () => {
    let t = transcript([factory.user("Who gave the dream speech?")]);
    t = t.applyServerMessage(runStarted("r1")).applyServerMessage(delta("Let me look."));
    t = queue(t, "No, search the internet");
    // The turn runs a tool the message did not reach yet.
    for (const e of tool("12 files")) t = t.applyServerMessage(e);
    expect(texts(t.items).slice(-2)).toEqual(["user:No, search the internet (queued)", "info:Queued (queued)"]);
    // The next call carries it to the model.
    for (const e of tool(carrying("results", "No, search the internet"))) t = t.applyServerMessage(e);
    t = t.applyServerMessage(delta("Searching the web instead.")).applyServerMessage(runCompleted("r1"));
    expect(texts(t.items)).toEqual([
      "user:Who gave the dream speech?",
      "assistant:Let me look.",
      "tool:",
      "tool:",
      "user:No, search the internet",
      "assistant:Searching the web instead.",
      "stats:",
    ]);
    expect(t.items[4]).toMatchObject({ runId: "r1" });
    expect(t.hasQueued).toBe(false);
  });

  it("keeps two quick follow-ups in the order they were typed", () => {
    let t = transcript([factory.user("ask")]).applyServerMessage(runStarted("r1"));
    t = queue(queue(t, "first"), "second");
    for (const e of tool(carrying("out", "first", "second"))) t = t.applyServerMessage(e);
    expect(texts(t.items)).toEqual(["user:ask", "tool:", "user:first", "user:second"]);
  });

  it("takes only what the call carried; the rest waits for its own turn, in order", () => {
    let t = transcript([factory.user("ask")]).applyServerMessage(runStarted("r1"));
    t = queue(t, "first");
    for (const e of tool(carrying("out", "first"))) t = t.applyServerMessage(e);
    t = queue(t, "second");
    t = t.applyServerMessage(runCompleted("r1"));
    expect(texts(t.items).slice(-3)).toEqual(["stats:", "user:second (queued)", "info:Queued (queued)"]);
    t = t.applyServerMessage(runStarted("r2"));
    expect(texts(t.items)).toEqual(["user:ask", "tool:", "user:first", "stats:", "user:second"]);
    expect(t.items[4]).toMatchObject({ runId: "r2" });
  });

  it("reads the summary when a diff left the full result empty", () => {
    let t = transcript([factory.user("ask")]).applyServerMessage(runStarted("r1"));
    t = queue(t, "first");
    for (const e of tool("", carrying("Edited", "first"))) t = t.applyServerMessage(e);
    expect(texts(t.items)).toEqual(["user:ask", "tool:", "user:first"]);
  });

  it("leaves the queue alone for a note that names other messages", () => {
    let t = transcript([factory.user("ask")]).applyServerMessage(runStarted("r1"));
    t = queue(t, "mine");
    for (const e of tool(carrying("out", "someone else's"))) t = t.applyServerMessage(e);
    expect(t.queuedTexts).toEqual(["mine"]);
  });

  it("the run's stats and timing stay its first message's", () => {
    let t = transcript([factory.user("ask")]).applyServerMessage(runStarted("r1"));
    t = t.applyServerMessage(delta("aaaa"));
    t = queue(t, "first");
    for (const e of tool(carrying("out", "first"))) t = t.applyServerMessage(e);
    t = t.applyServerMessage(delta("bbbbbbbb"));
    t = t.applyServerMessage({ type: "streaming_done", run_id: "r1" } as ServerMessage);
    t = t.applyServerMessage(runCompleted("r1"));
    expect((t.items[0] as UserItem).streamingEndedAt).toBeDefined();
    expect(t.items[3]).toMatchObject({ kind: "user", text: "first" });
    expect((t.items[3] as UserItem).streamingEndedAt).toBeUndefined();
    // Both replies count, and the line closes the whole turn.
    expect(texts(t.items).at(-1)).toBe("stats:");
    expect((t.items.at(-1) as StatsItem).visibleOutTokens).toBe(3);
    expect(t.markRunPersisted("r1").items.filter((i) => i.kind === "user").map((i) => (i as UserItem).persisted)).toEqual([
      true,
      true,
    ]);
  });
});
