import { describe, expect, it, vi } from "vitest";

import type { ServerMessage } from "../protocol/messages";
import { HitlRequests, type OpenApprovals } from "./hitlRequests";
import { MirrorEventRouter } from "./mirrorEventRouter";
import type { RunPhase } from "./runPhase";
import { StreamEventRouter } from "./streamEventRouter";
import { ArrayTranscript } from "./transcriptView.test.util";

function phase(initial: RunPhase = "idle") {
  const ref = { current: initial };
  return {
    runPhaseRef: ref,
    setRunPhase: vi.fn((p: RunPhase) => {
      ref.current = p;
    }),
    autoAcceptForRunRef: { current: false },
  };
}

function approvals() {
  let open: OpenApprovals = null;
  const requests = new HitlRequests((next) => {
    open = typeof next === "function" ? next(open) : next;
  });
  return { requests, open: () => open };
}

const req = (id: string) => ({ requirement_id: id }) as never;

describe("StreamEventRouter", () => {
  function setup(ctx: unknown = 900) {
    const t = new ArrayTranscript();
    const run = phase("streaming");
    const hitl = approvals();
    const shell = {
      setStatus: vi.fn(),
      refreshStatus: vi.fn(async () => {}),
      refreshSessions: vi.fn(async () => {}),
    };
    const revertAutoAccept = vi.fn();
    const client = { rpc: vi.fn(async () => ctx) };
    const router = new StreamEventRouter({ client: client as never, view: t.view, hitl: hitl.requests, run, shell, revertAutoAccept });
    return { t, run, hitl, shell, revertAutoAccept, client, router };
  }

  it("finalizes when content ends, and turns this run's auto-accept back off", () => {
    const s = setup();
    s.run.autoAcceptForRunRef.current = true;
    s.router.route({ type: "streaming_done", run_id: "r" } as ServerMessage);
    expect(s.run.runPhaseRef.current).toBe("finalizing");
    expect(s.revertAutoAccept).toHaveBeenCalledTimes(1);
    expect(s.run.autoAcceptForRunRef.current).toBe(false);
  });

  it("opens and details the approvals a run pauses on", () => {
    const s = setup();
    s.router.route({ type: "run_paused", run_id: "r", requirements: [req("a")] } as ServerMessage);
    s.router.route({ type: "requirement_details", requirement_id: "a", details: "why" } as ServerMessage);
    expect(s.hitl.open()).toEqual([{ requirement_id: "a", details: "why", details_pending: false }]);
  });

  // A team run: core sent 6 approvals in 5 run_paused within 0.1 s, one
  // per member that paused; the app showed only the last batch.
  it("five pauses carrying six approvals leave all six open", () => {
    const s = setup();
    const batches = [["a"], ["b"], ["c", "d"], ["e"], ["f"]];
    batches.forEach((ids, i) =>
      s.router.route({ type: "run_paused", run_id: `r${i}`, requirements: ids.map(req) } as ServerMessage),
    );
    expect(s.hitl.open()?.map((r) => r.requirement_id)).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("a pause naming an open approval again replaces it, not stacks it", () => {
    const s = setup();
    const a1 = { requirement_id: "a", details: "first" } as never;
    const a2 = { requirement_id: "a", details: "second" } as never;
    s.router.route({ type: "run_paused", run_id: "r1", requirements: [a1, req("b")] } as ServerMessage);
    s.router.route({ type: "run_paused", run_id: "r1", requirements: [a2] } as ServerMessage);
    expect(s.hitl.open()).toEqual([a2, req("b")]);
  });

  it("a run that pauses is waiting for the person, not finalizing", () => {
    // The core ends a paused stream with streaming_done first, then
    // run_paused (runStreamer / igni-core's pause path).
    const s = setup();
    s.router.route({ type: "streaming_done", run_id: "r" } as ServerMessage);
    s.router.route({ type: "run_paused", run_id: "r", requirements: [req("a")] } as ServerMessage);
    expect(s.run.runPhaseRef.current).toBe("awaiting_approval");
  });

  // Session 6fa3e09e: each pause the permission policy answered by itself
  // sent streaming_done, then the run went on — the view sat at
  // "finalizing", with Send and no Stop, and a new message started a
  // second run instead of queueing.
  it.each([
    ["content_delta", { type: "content_delta", text: "more", is_thinking: false }],
    ["tool_started", { type: "tool_started", tool_name: "run_shell_command", friendly_name: "Bash", args_summary: "ls", run_id: "r" }],
    ["reasoning_started", { type: "reasoning_started" }],
  ] as const)("a run working again after streaming_done is streaming (%s)", (_, frame) => {
    const s = setup();
    s.router.route({ type: "streaming_done", run_id: "r" } as ServerMessage);
    s.router.route(frame as unknown as ServerMessage);
    expect(s.run.runPhaseRef.current).toBe("streaming");
  });

  it("a run still working after another run completed is streaming", () => {
    const s = setup();
    s.run.runPhaseRef.current = "done";
    s.router.route({ type: "content_delta", text: "more", is_thinking: false } as ServerMessage);
    expect(s.run.runPhaseRef.current).toBe("streaming");
    expect(s.t.kinds()).toContain("assistant");
  });

  it.each(["cancelled", "errored", "awaiting_approval"] as const)(
    "a late frame leaves phase %s as it is",
    (p) => {
      const s = setup();
      s.run.runPhaseRef.current = p;
      s.router.route({ type: "content_delta", text: "late", is_thinking: false } as ServerMessage);
      expect(s.run.runPhaseRef.current).toBe(p);
    },
  );

  it("a streaming_done after the pause leaves it paused", () => {
    const s = setup();
    s.router.route({ type: "run_paused", run_id: "r", requirements: [req("a")] } as ServerMessage);
    s.router.route({ type: "streaming_done", run_id: "r" } as ServerMessage);
    expect(s.run.runPhaseRef.current).toBe("awaiting_approval");
  });

  // A mode change to Auto releases the waiting approvals on the run's
  // own stream: each requirement_resolved closes its banner.
  it("a requirement_resolved on the run stream closes that approval", () => {
    const s = setup();
    s.router.route({ type: "run_paused", run_id: "r1", requirements: [req("a")] } as ServerMessage);
    s.router.route({ type: "run_paused", run_id: "r2", requirements: [req("b")] } as ServerMessage);
    s.router.route({ type: "requirement_resolved", requirement_id: "a" } as ServerMessage);
    expect(s.hitl.open()).toEqual([req("b")]);
    expect(s.run.runPhaseRef.current).toBe("awaiting_approval");
    s.router.route({ type: "requirement_resolved", requirement_id: "b" } as ServerMessage);
    expect(s.hitl.open()).toBeNull();
    expect(s.run.runPhaseRef.current).toBe("streaming");
    expect(s.t.items).toEqual([]);
  });

  it("a new top-level run clears the approvals the backend dropped to start it", () => {
    const s = setup();
    s.router.route({ type: "run_paused", run_id: "r1", requirements: [req("a"), req("b")] } as ServerMessage);
    s.router.route({ type: "run_started", run_id: "r2", parent_run_id: null } as ServerMessage);
    expect(s.hitl.open()).toBeNull();
    expect(s.run.runPhaseRef.current).toBe("streaming");
  });

  it("a sub-agent's run starting leaves the approvals open", () => {
    const s = setup();
    s.router.route({ type: "run_paused", run_id: "r1", requirements: [req("a")] } as ServerMessage);
    s.router.route({ type: "run_started", run_id: "r2", parent_run_id: "r1" } as ServerMessage);
    expect(s.hitl.open()).toEqual([req("a")]);
  });

  it("shows a command's result, as an error when it is one", () => {
    const s = setup();
    s.router.route({ type: "command_result", kind: "error", content: "bad", display_content: "" } as ServerMessage);
    s.router.route({ type: "command_result", kind: "markdown", content: "", display_content: "" } as ServerMessage);
    expect(s.t.kinds()).toEqual(["error"]);
  });

  it("finishes a top-level run: done, persisted, and the real context count", async () => {
    const s = setup();
    s.router.route({ type: "status_update" } as ServerMessage);
    expect(s.shell.setStatus).toHaveBeenCalled();
    s.router.route({ type: "run_started", run_id: "r1", parent_run_id: null } as ServerMessage);
    s.router.route({ type: "run_completed", run_id: "r1", parent_run_id: null } as ServerMessage);
    expect(s.run.runPhaseRef.current).toBe("done");
    expect(s.shell.refreshSessions).toHaveBeenCalled();
    await vi.waitFor(() => expect(s.shell.refreshStatus).toHaveBeenCalled());
  });

  it("leaves the phase alone for a sub-agent's run", () => {
    const s = setup();
    s.router.route({ type: "run_completed", run_id: "r2", parent_run_id: "r1" } as ServerMessage);
    expect(s.run.runPhaseRef.current).toBe("streaming");
  });
});

describe("MirrorEventRouter", () => {
  function setup() {
    const t = new ArrayTranscript();
    const run = phase();
    const hitl = approvals();
    const shell = { setStatus: vi.fn() };
    const pushRouter = { route: vi.fn() };
    const sent = { echoed: vi.fn() };
    const router = new MirrorEventRouter({
      client: { clientId: "me" },
      view: t.view,
      hitl: hitl.requests,
      run,
      shell,
      pushRouter,
      sent,
    });
    return { t, run, hitl, shell, pushRouter, router, sent };
  }

  it("hands this view's own echo to what it sent, painting nothing", () => {
    const s = setup();
    const mine = { type: "user_message_received", text: "mine", client_id: "me", queued: true } as ServerMessage;
    s.router.route(mine);
    expect(s.sent.echoed).toHaveBeenCalledWith(mine);
    expect(s.t.items).toEqual([]);
  });

  it("does not hand another view's or an extension's message to what it sent", () => {
    const s = setup();
    s.router.route({ type: "user_message_received", text: "x", client_id: "you", queued: true } as ServerMessage);
    s.router.route({
      type: "user_message_received",
      text: "e",
      client_id: "me",
      queued: false,
      extension_id: "x",
    } as ServerMessage);
    expect(s.sent.echoed).not.toHaveBeenCalled();
  });

  it("a sub-agent finishing leaves another view's turn working, so a message is still queued", () => {
    const s = setup();
    s.router.route({ type: "run_started", run_id: "r", parent_run_id: null, agent_name: "a", model: "m" } as ServerMessage);
    s.router.route({ type: "streaming_done", run_id: "r" } as ServerMessage);
    s.router.route({ type: "run_completed", run_id: "s", parent_run_id: "r" } as ServerMessage);
    expect(s.run.runPhaseRef.current).toBe("finalizing");
    s.router.route({ type: "run_completed", run_id: "r", parent_run_id: null } as ServerMessage);
    expect(s.run.runPhaseRef.current).toBe("done");
  });

  it("paints other views' messages, not this view's echo", () => {
    const s = setup();
    s.router.route({ type: "user_message_received", text: "mine", client_id: "me", queued: false } as ServerMessage);
    s.router.route({ type: "user_message_received", text: "theirs", client_id: "you", queued: true } as ServerMessage);
    s.router.route({
      type: "user_message_received",
      text: "ext",
      client_id: "me",
      queued: false,
      extension_id: "x",
    } as ServerMessage);
    // The queued one waits below with its note until a message runs
    // straight away, which means nothing is in flight: it settles.
    expect(s.t.kinds()).toEqual(["user", "user"]);
    expect(s.t.items[0]).toMatchObject({ text: "theirs" });
    expect(s.t.items[0]).not.toHaveProperty("queued", true);
    expect(s.t.items[1]).toMatchObject({ fromExtension: "x" });
  });

  // A team run: core sent 6 approvals in 5 run_paused within 0.1 s, one
  // per member that paused; the app showed only the last batch.
  it("five pauses another view hears of leave all six open", () => {
    const s = setup();
    const batches = [["a"], ["b"], ["c", "d"], ["e"], ["f"]];
    batches.forEach((ids, i) =>
      s.router.route({ type: "run_paused", run_id: `r${i}`, requirements: ids.map(req) } as ServerMessage),
    );
    expect(s.hitl.open()?.map((r) => r.requirement_id)).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("a pause it hears of again replaces the open approval, not stacks it", () => {
    const s = setup();
    const a1 = { requirement_id: "a", details: "first" } as never;
    const a2 = { requirement_id: "a", details: "second" } as never;
    s.router.route({ type: "run_paused", run_id: "r1", requirements: [a1, req("b")] } as ServerMessage);
    s.router.route({ type: "run_paused", run_id: "r1", requirements: [a2] } as ServerMessage);
    expect(s.hitl.open()).toEqual([a2, req("b")]);
  });

  it("a mode change's requirement_resolved closes one of several runs' approvals", () => {
    const s = setup();
    s.router.route({ type: "run_paused", run_id: "r1", requirements: [req("a")] } as ServerMessage);
    s.router.route({ type: "run_paused", run_id: "r2", requirements: [req("b")] } as ServerMessage);
    s.router.route({ type: "requirement_resolved", requirement_id: "b" } as ServerMessage);
    expect(s.hitl.open()).toEqual([req("a")]);
  });

  it("drops an approval another view answered", () => {
    const s = setup();
    s.router.route({ type: "run_paused", run_id: "r", requirements: [req("a"), req("b")] } as ServerMessage);
    s.router.route({ type: "requirement_resolved", requirement_id: "a" } as ServerMessage);
    expect(s.hitl.open()).toEqual([req("b")]);
    s.router.route({ type: "requirement_resolved", requirement_id: "b" } as ServerMessage);
    expect(s.hitl.open()).toBeNull();
  });

  it("a pause it hears of (an attach's replay, another view's run) is waiting for the person", () => {
    const s = setup();
    s.router.route({ type: "streaming_done", run_id: "r" } as ServerMessage);
    s.router.route({ type: "run_paused", run_id: "r", requirements: [req("a")] } as ServerMessage);
    expect(s.run.runPhaseRef.current).toBe("awaiting_approval");
    // The paused stream's terminator is not the run ending.
    s.router.route({ type: "stream_end" } as ServerMessage);
    expect(s.run.runPhaseRef.current).toBe("awaiting_approval");
  });

  it("follows the run again once another view answered the last approval", () => {
    const s = setup();
    s.router.route({ type: "run_paused", run_id: "r", requirements: [req("a"), req("b")] } as ServerMessage);
    s.router.route({ type: "requirement_resolved", requirement_id: "a" } as ServerMessage);
    expect(s.run.runPhaseRef.current).toBe("awaiting_approval");
    s.router.route({ type: "requirement_resolved", requirement_id: "b" } as ServerMessage);
    expect(s.run.runPhaseRef.current).toBe("streaming");
  });

  it("an answer elsewhere leaves a phase that was not paused alone", () => {
    const s = setup();
    s.router.route({ type: "requirement_resolved", requirement_id: "a" } as ServerMessage);
    expect(s.run.setRunPhase).not.toHaveBeenCalled();
  });

  it("a new top-level run clears an approval the backend dropped to start it", () => {
    const s = setup();
    s.router.route({ type: "run_paused", run_id: "r1", requirements: [req("a")] } as ServerMessage);
    s.router.route({ type: "run_started", run_id: "r2", parent_run_id: null, agent_name: "a", model: "m" } as ServerMessage);
    expect(s.hitl.open()).toBeNull();
    expect(s.run.runPhaseRef.current).toBe("streaming");
  });

  it("a sub-agent's run starting leaves the approval open", () => {
    const s = setup();
    s.router.route({ type: "run_paused", run_id: "r1", requirements: [req("a")] } as ServerMessage);
    s.router.route({ type: "run_started", run_id: "r2", parent_run_id: "r1", agent_name: "a", model: "m" } as ServerMessage);
    expect(s.hitl.open()).toEqual([req("a")]);
  });

  it("ignores welcome and typing, and routes pushes", () => {
    const s = setup();
    s.router.route({ type: "welcome", client_id: "me" } as ServerMessage);
    s.router.route({ type: "typing", text: "x", client_id: "you" } as ServerMessage);
    s.router.route({ type: "push_notification", channel: "session_named", payload: {} } as ServerMessage);
    expect(s.t.items).toEqual([]);
    expect(s.pushRouter.route).toHaveBeenCalled();
  });

  it("follows another view's run as busy, and renders it", () => {
    const s = setup();
    s.router.route({ type: "run_started", run_id: "r", parent_run_id: null, agent_name: "a", model: "m" } as ServerMessage);
    expect(s.run.runPhaseRef.current).not.toBe("idle");
    s.router.route({ type: "content_delta", text: "hi", is_thinking: false } as ServerMessage);
    expect(s.t.kinds()).toContain("assistant");
  });
});

describe("StreamEventRouter — a call allowed with changes", () => {
  function setup() {
    const t = new ArrayTranscript();
    const run = phase("streaming");
    const hitl = approvals();
    const shell = { setStatus: vi.fn(), refreshStatus: vi.fn(async () => {}), refreshSessions: vi.fn(async () => {}) };
    const router = new StreamEventRouter({
      client: { rpc: vi.fn() } as never,
      view: t.view,
      hitl: hitl.requests,
      run,
      shell,
      revertAutoAccept: vi.fn(),
    });
    return { t, run, hitl, router };
  }
  const asked = { requirement_id: "a", tool_name: "docchain_update", friendly_name: "Update document", tool_args: { owner: "x" } } as never;

  it("edit_refused opens the answered approvals again and the run waits on them", () => {
    const s = setup();
    s.hitl.requests.show([asked]);
    s.hitl.requests.answer([{ requirement_id: "a", action: "confirm", choice: "once", edited_args: { owner: "y" } }]);
    s.router.route({ type: "error", code: "edit_refused", text: "owner: not an email" } as ServerMessage);
    expect(s.hitl.open()?.[0]).toMatchObject({ requirement_id: "a", edit_refused: "owner: not an email", edit_draft: { owner: "y" } });
    expect(s.run.runPhaseRef.current).toBe("awaiting_approval");
    expect(s.t.items).toEqual([]);
  });

  it("signature_required opens the answered approval again, and the run waits for the phone", () => {
    const s = setup();
    const signing = { ...(asked as object), tier: 2, signed_from_tier: 2 } as never;
    s.hitl.requests.show([signing]);
    s.hitl.requests.answer([{ requirement_id: "a", action: "confirm", choice: "once" }]);
    s.router.route({ type: "error", code: "signature_required", text: "needs a phone" } as ServerMessage);
    expect(s.hitl.open()?.[0]).toMatchObject({ requirement_id: "a", tier: 2, signed_from_tier: 2 });
    expect(s.run.runPhaseRef.current).toBe("awaiting_approval");
    expect(s.t.items).toEqual([]);
  });

  it("any other error, or an edit_refused with nothing answered, is the transcript's", () => {
    const s = setup();
    s.router.route({ type: "error", text: "boom" } as ServerMessage);
    s.router.route({ type: "error", code: "edit_refused", text: "stray" } as ServerMessage);
    expect(s.t.items.map((i) => i.kind)).toEqual(["error", "error"]);
    expect(s.hitl.open()).toBeNull();
  });

  it("a resolved edit leaves a note naming the tool and what changed", () => {
    const s = setup();
    s.hitl.requests.show([asked]);
    s.hitl.requests.answer([{ requirement_id: "a", action: "confirm", choice: "once", edited_args: { owner: "y" } }]);
    s.router.route({
      type: "requirement_resolved",
      requirement_id: "a",
      edited: true,
      original_args: { owner: "x", keep: 1, gone: true },
      edited_args: { owner: "y", keep: 1, added: [1] },
    } as ServerMessage);
    expect(s.t.items).toHaveLength(1);
    expect(s.t.items[0]).toMatchObject({
      kind: "info",
      text: "You allowed Update document with changes:\nowner: x → y\ngone: true → (removed)\nadded: (none) → [1]",
    });
  });

  it("a plain resolution leaves no note", () => {
    const s = setup();
    s.hitl.requests.show([asked]);
    s.router.route({ type: "requirement_resolved", requirement_id: "a" } as ServerMessage);
    expect(s.t.items).toEqual([]);
  });
});

describe("editedNote", () => {
  it("cuts a long value and names a call it does not know", async () => {
    const { editedNote } = await import("./streamEventRouter");
    const note = editedNote("", { original_args: { body: "a".repeat(200) }, edited_args: { body: "b" } });
    expect(note.startsWith("You allowed the call with changes:\nbody: ")).toBe(true);
    expect(note).toContain(`${"a".repeat(79)}… → b`);
    expect(editedNote("Run", { original_args: { x: 1 }, edited_args: { x: 1 } })).toBe("You allowed Run with changes.");
  });
});
