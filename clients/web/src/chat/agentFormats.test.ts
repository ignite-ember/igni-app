/**
 * Every format of multi-agent work the chat shows, fed through the
 * window's own routers as igni-core sends it, and read back as the
 * transcript groups it.
 *
 * The owner's rule for a team: while it runs, each member is the
 * single-agent form a lone sub-agent gets, collapsed, stacked one per
 * agent — no team box, no form of the team's own. Each format pins
 * that one agent's events land on that agent's form and nowhere else,
 * that a member that fails or is cut off ends in that state with the
 * reason, that approvals mark the agent that asked, and that a reopened
 * or mirrored chat groups exactly as the live one did, with nothing
 * twice.
 */

import { describe, expect, it } from "vitest";

import { TranscriptRows } from "./activityGroups";
import { ChatHarness, RunTape, SpawnTape, WorkflowTape, callsOf } from "./agentFormats.test.util";
import type { WorkflowItem } from "./chatItem";

const ORCH = "orchestrate_event";

/** One sub-agent's whole spawn: started, a call, a preview, done. */
function researcherTape(cardId = "c1"): SpawnTape {
  const tape = new SpawnTape(cardId);
  tape.started("researcher", "researcher", { task: "Find where tokens expire" });
  tape.tool("researcher", "grep_files", "t1", "pattern=expires_at");
  tape.preview("researcher", "Looking at auth/session.py");
  tape.toolDone("researcher", "grep_files", "t1", "auth/session.py:42 expires_at");
  tape.completed("researcher", false, { input_tokens: 900, output_tokens: 40, reasoning_tokens: 0 });
  return tape;
}

describe("a single spawned sub-agent", () => {
  it("is one card holding one form with all of its events, nothing loose", () => {
    const chat = new ChatHarness();
    const run = new RunTape("r1");
    chat.say("where do tokens expire?");
    chat.runs(run.started(), run.tool("spawn_agent", "Agent", "researcher"));
    chat.push(ORCH, ...researcherTape().events);
    chat.runs(run.toolDone("Response:\nauth/session.py:42"), run.text("In auth/session.py."), run.done());

    expect(chat.items.map((it) => it.kind)).toEqual(["user", "tool", "orchestrate", "assistant", "stats"]);
    const [form] = chat.forms("c1");
    expect(chat.forms("c1")).toHaveLength(1);
    expect(form.name).toBe("researcher");
    expect(form.status).toBe("done");
    expect(form.running).toBe(false);
    expect(callsOf(form)).toEqual(["grep_files:done:auth/session.py:42 expires_at"]);
    expect(form.group.items.map((it) => it.kind)).toEqual(["thinking", "thinking", "tool"]);
    expect(chat.tools()).toMatchObject([{ name: "Agent", status: "done" }]);
  });

  it("is cut off with the reason the backend gives, and stops", () => {
    const chat = new ChatHarness();
    const tape = new SpawnTape("c1");
    tape.started("researcher", "researcher", { task: "t" });
    tape.tool("researcher", "run_shell_command", "t1", "command=sleep 900");
    // ``SpawnRunner`` on a spawn timeout: ``emit_cut_off``.
    tape.runError("researcher", "Stopped: the spawn ran past its 600s limit.");
    tape.completed("researcher", true);
    chat.push(ORCH, ...tape.events);

    const [form] = chat.forms("c1");
    expect(form.status).toBe("error");
    expect(form.running).toBe(false);
    expect(form.agent.previewLines.at(-1)).toBe("ERROR: Stopped: the spawn ran past its 600s limit.");
  });
});

describe("a sub-team", () => {
  const label = (mode: string) => `team(${mode}:security,qa)`;

  function teamTape(mode: string): SpawnTape {
    const team = label(mode);
    const tape = new SpawnTape(`card-${mode}`);
    for (const member of ["security", "qa"]) {
      tape.started(`${team}.${member}`, member, { parent: team, run_id: `run-${member}`, task: "review auth" });
    }
    return tape;
  }

  it.each(["coordinate", "route", "broadcast", "tasks"])(
    "in %s mode shows one form per member and none for the team",
    (mode) => {
      const team = label(mode);
      const tape = teamTape(mode);
      if (mode === "tasks") {
        // The leader's task before anyone took it: under the team's path.
        tape.taskCreated(team, "Audit the login flow");
        tape.taskCreated(`${team}.qa`, "Write the tests", "qa");
        tape.taskUpdated(team, "running");
      }
      // Broadcast interleaves its members' calls: each names its member.
      tape.tool(`${team}.security`, "grep_files", "s1", "pattern=password");
      tape.tool(`${team}.qa`, "run_shell_command", "q1", "command=pytest");
      tape.toolDone(`${team}.qa`, "run_shell_command", "q1", "12 passed");
      tape.toolDone(`${team}.security`, "grep_files", "s1", "no plaintext passwords");
      tape.completed(`${team}.security`);
      tape.completed(`${team}.qa`);
      const chat = new ChatHarness();
      chat.push(ORCH, ...tape.events);

      const forms = chat.forms(`card-${mode}`);
      expect(forms.map((f) => f.name)).toEqual(["security", "qa"]);
      expect(forms.map((f) => f.status)).toEqual(["done", "done"]);
      expect(callsOf(forms[0])).toEqual(["grep_files:done:no plaintext passwords"]);
      expect(callsOf(forms[1])).toEqual(["run_shell_command:done:12 passed"]);
      expect(chat.cards()).toHaveLength(1);
    },
  );

  it("ends a member that failed in error with its reason, the others as they ended", () => {
    const team = label("broadcast");
    const tape = teamTape("broadcast");
    tape.tool(`${team}.qa`, "run_shell_command", "q1", "command=pytest");
    // ``_on_run_error``: the member's error, then its completion.
    tape.runError(`${team}.qa`, "model rate limited");
    tape.completed(`${team}.qa`, true);
    tape.completed(`${team}.security`);
    const chat = new ChatHarness();
    chat.push(ORCH, ...tape.events);

    const [security, qa] = chat.forms("card-broadcast");
    expect(security.status).toBe("done");
    expect(qa.status).toBe("error");
    expect(qa.agent.previewLines).toEqual(["ERROR: model rate limited"]);
  });

  it("ends every member still working when the team is cut off, with the reason", () => {
    const team = label("coordinate");
    const tape = teamTape("coordinate");
    tape.completed(`${team}.security`);
    // ``emit_cut_off(team_label, …)``: said under the team's own path.
    tape.runError(team, "Sub-team exceeded spawn timeout (600s) and was aborted.");
    tape.completed(team, true);
    const chat = new ChatHarness();
    chat.push(ORCH, ...tape.events);

    const forms = chat.forms("card-coordinate");
    expect(forms.map((f) => f.name)).toEqual(["security", "qa"]);
    expect(forms[0].status).toBe("done");
    expect(forms[1].status).toBe("error");
    expect(forms[1].agent.previewLines.at(-1)).toBe(
      "ERROR: Sub-team exceeded spawn timeout (600s) and was aborted.",
    );
  });

  it("still says why when the team fails before any member started", () => {
    const team = label("route");
    const tape = new SpawnTape("card-route");
    tape.runError(team, "Run run-1 was cancelled");
    const chat = new ChatHarness();
    chat.push(ORCH, ...tape.events);
    const forms = chat.forms("card-route");
    expect(forms).toHaveLength(1);
    expect(forms[0].status).toBe("error");
    expect(forms[0].agent.previewLines).toEqual(["ERROR: Run run-1 was cancelled"]);
  });

  it("marks the member that asked for an approval, and runs it again once answered", () => {
    const team = label("broadcast");
    const tape = teamTape("broadcast");
    const chat = new ChatHarness();
    const run = new RunTape("r1");
    chat.push(ORCH, ...tape.events);
    // ``_question_for``: the question names the member under the team.
    chat.runs(run.paused([{ requirement_id: "q-1", agent_path: [team, "qa"] }]));
    expect(chat.forms("card-broadcast").map((f) => f.status)).toEqual(["running", "paused"]);
    expect(chat.approvals.open?.map((r) => r.requirement_id)).toEqual(["q-1"]);

    const resumed = new SpawnTape("card-broadcast");
    resumed.tool(`${team}.qa`, "run_shell_command", "q1", "command=pytest");
    chat.push(ORCH, ...resumed.events);
    expect(chat.forms("card-broadcast").map((f) => f.status)).toEqual(["running", "running"]);
  });
});

describe("nested spawns", () => {
  /** ``researcher`` spawns ``helper``: a card of its own, the start
   *  announced by the bare name, the work under the whole path. */
  function nestedTape(): SpawnTape {
    const tape = new SpawnTape("c2");
    tape.started("helper", "helper", { task: "read the migration" });
    tape.tool("researcher.helper", "read_file", "h1", "path=migrations/007.sql");
    tape.toolDone("researcher.helper", "read_file", "h1", "ALTER TABLE sessions");
    tape.completed("researcher.helper");
    return tape;
  }

  it("shows the nested agent once, under its parent, and ends it", () => {
    const chat = new ChatHarness();
    const parent = new SpawnTape("c1");
    parent.started("researcher", "researcher", { task: "t" });
    chat.push(ORCH, ...parent.events);
    chat.push(ORCH, ...nestedTape().events);

    const forms = chat.forms("c2");
    expect(forms).toHaveLength(1);
    expect(forms[0].agent.path).toBe("researcher.helper");
    expect(forms[0].agent.parent).toBe("researcher");
    expect(forms[0].name).toBe("helper");
    expect(forms[0].agent.task).toBe("read the migration");
    expect(forms[0].status).toBe("done");
    expect(callsOf(forms[0])).toEqual(["read_file:done:ALTER TABLE sessions"]);
  });

  it("sits under its parent's card when its work names it before any start does", () => {
    const chat = new ChatHarness();
    const parent = new SpawnTape("c1");
    parent.started("researcher", "researcher", { task: "t" });
    const sibling = new SpawnTape("c3");
    sibling.started("writer", "writer", { task: "t" });
    const nested = new SpawnTape("c2");
    nested.tool("researcher.helper", "read_file", "h1");
    chat.push(ORCH, ...parent.events, ...sibling.events, ...nested.events);
    expect(chat.cards().map((c) => c.cardId)).toEqual(["c1", "c2", "c3"]);
    expect(chat.forms("c2")[0].agent.parent).toBe("researcher");
  });

  it("sits right under its parent's card when a sibling spawn came between", () => {
    const chat = new ChatHarness();
    const run = new RunTape("r1");
    chat.runs(run.started(), run.tool("spawn_agent", "Agent", "researcher"), run.tool("spawn_agent", "Agent", "writer"));
    const parent = new SpawnTape("c1");
    parent.started("researcher", "researcher", { task: "t" });
    const sibling = new SpawnTape("c3");
    sibling.started("writer", "writer", { task: "t" });
    chat.push(ORCH, ...parent.events, ...sibling.events, ...nestedTape().events);

    expect(chat.cards().map((c) => c.cardId)).toEqual(["c1", "c2", "c3"]);
  });
});

describe("parallel spawns in one turn", () => {
  it("keeps each agent's events on its own card and each spawn's answer on its own call", () => {
    const chat = new ChatHarness();
    const run = new RunTape("r1");
    chat.runs(run.started(), run.tool("spawn_agent", "Agent", "researcher"), run.tool("spawn_agent", "Agent", "writer"));
    const a = new SpawnTape("cA");
    const b = new SpawnTape("cB");
    a.started("researcher", "researcher");
    b.started("writer", "writer");
    a.tool("researcher", "grep_files", "a1");
    b.tool("writer", "edit_file", "b1");
    b.toolDone("writer", "edit_file", "b1", "edited README.md");
    a.toolDone("researcher", "grep_files", "a1", "3 matches");
    b.completed("writer");
    a.completed("researcher");
    // Interleaved on the wire, as two spawns running at once send them.
    const order = [0, 0, 1, 1, 1, 0, 1, 0];
    const queues = [[...a.events], [...b.events]];
    chat.push(ORCH, ...order.map((i) => queues[i].shift()!));
    // Agno reports a turn's parallel calls in the order it started them.
    chat.runs(run.toolDone("researcher's answer"), run.toolDone("writer's answer"));

    expect(callsOf(chat.forms("cA")[0])).toEqual(["grep_files:done:3 matches"]);
    expect(callsOf(chat.forms("cB")[0])).toEqual(["edit_file:done:edited README.md"]);
    expect(chat.tools().map((t) => [t.args, t.result])).toEqual([
      ["researcher", "researcher's answer"],
      ["writer", "writer's answer"],
    ]);
  });

  it("settles every card of the turn when its run completes", () => {
    const chat = new ChatHarness();
    const run = new RunTape("r1");
    chat.say("go");
    chat.runs(run.started());
    const a = new SpawnTape("cA");
    const b = new SpawnTape("cB");
    a.started("researcher", "researcher");
    b.started("writer", "writer");
    chat.push(ORCH, ...a.events, ...b.events);
    chat.runs(run.done());
    expect(chat.cards().map((c) => c.streaming)).toEqual([false, false]);
    // An agent whose end never arrived does not spin under a finished turn.
    expect(chat.forms("cA")[0].running).toBe(false);
  });
});

describe("a workflow run", () => {
  function workflowTape(): WorkflowTape {
    const wf = new WorkflowTape("wf_1", "review");
    wf.emit("workflow_meta", { meta: {} });
    wf.emit("workflow_started", { name: "review", args: { pr: 7 } });
    // An agent() before any phase().
    wf.emit("agent_started", { id: "a0", label: "scout", phase_id: null, prompt_preview: "map the repo" });
    wf.emit("agent_completed", { id: "a0", label: "scout", status: "completed", result: "3 packages" });
    wf.emit("phase_started", { phase_id: "p1", title: "Review" });
    wf.emit("parallel_started", { group_id: "par_1", phase_id: "p1", lane_count: 2 });
    wf.emit("parallel_lane_started", { group_id: "par_1", lane_id: "par_1_lane_0", index: 0 });
    wf.emit("agent_started", { id: "a1", label: "security", phase_id: "p1" });
    // A lane that runs a parallel() of its own.
    wf.emit("parallel_started", { group_id: "par_2", phase_id: "p1", lane_count: 1 });
    wf.emit("agent_started", { id: "a2", label: "style", phase_id: "p1" });
    wf.emit("agent_completed", { id: "a2", label: "style", status: "completed", result: "ok" });
    wf.emit("parallel_completed", { group_id: "par_2", status: "completed" });
    wf.emit("agent_started", { id: "a3", label: "perf", phase_id: "p1" });
    wf.emit("agent_completed", { id: "a1", label: "security", status: "failed", error: "model refused" });
    wf.emit("agent_completed", { id: "a3", label: "perf", status: "timeout", error: "agent timed out after 600s" });
    wf.emit("parallel_completed", { group_id: "par_1", status: "failed" });
    wf.emit("pipeline_started", { group_id: "pipe_1", phase_id: "p1", step_count: 1 });
    wf.emit("phase_completed", { phase_id: "p1", title: "Review", status: "completed" });
    wf.emit("workflow_completed", { status: "completed", result: { status: "done" } });
    return wf;
  }

  it("puts every agent() call in its phase and lane, failures with their reason", () => {
    const chat = new ChatHarness();
    chat.push("workflow_event", ...workflowTape().events);

    const cards = chat.items.filter((it): it is WorkflowItem => it.kind === "workflow");
    expect(cards).toHaveLength(1);
    const { run } = cards[0];
    expect(run.status).toBe("completed");
    expect(run.phases.map((p) => [p.phaseId, p.status])).toEqual([
      ["", "completed"],
      ["p1", "completed"],
    ]);
    expect(run.phases[0].agents.map((a) => a.label)).toEqual(["scout"]);
    const review = run.phases[1].agents.map((a) => [a.label, a.status, a.parallelGroupId ?? "", a.error ?? ""]);
    expect(review).toEqual([
      ["security", "failed", "par_1", "model refused"],
      ["style", "completed", "par_2", ""],
      ["perf", "timeout", "par_1", "agent timed out after 600s"],
    ]);
  });

  it("draws the same card after a reopen, and the live pushes that follow add nothing twice", async () => {
    const live = new ChatHarness();
    const wf = workflowTape();
    live.push("workflow_event", ...wf.events);

    const reopened = new ChatHarness();
    const half = wf.events.slice(0, 10);
    await reopened.reopen([{ role: "workflow", run_id: "r1", workflow_run_id: "wf_1", name: "review", events: half }]);
    // The push of an event the history already held, then the rest.
    reopened.push("workflow_event", ...wf.events.slice(8));

    const runOf = (chat: ChatHarness) => (chat.items.find((it) => it.kind === "workflow") as WorkflowItem).run;
    expect(runOf(reopened).phases).toEqual(runOf(live).phases);
    expect(runOf(reopened).events).toHaveLength(wf.events.length);
  });
});

describe("a scheduled task's run", () => {
  const META =
    "This is a scheduled task firing on its own. Nobody is watching and no one will answer a question, " +
    "so do not ask one — make the most reasonable assumption, say which assumption you made, and finish.\n\n" +
    "If the task cannot be completed, report what stopped it. An unfinished report is useful; a question is not.\n\n";

  it("opens as its task, with its sub-agent's card grouped as live", async () => {
    const tape = researcherTape("sched-c1");
    const live = new ChatHarness();
    live.push(ORCH, ...tape.events);

    const chat = new ChatHarness();
    await chat.reopen([
      { role: "user", run_id: "r1", content: `<scheduled-run task="a1b2c3d4">\n${META}nightly audit\n</scheduled-run>` },
      { role: "tool", run_id: "r1", tool_name: "spawn_agent", friendly_name: "Agent", args: "researcher", content: "done" },
      { role: "team", run_id: "r1", card_id: "sched-c1", tool_call_id: "call-1", events: tape.events.filter((e) => e.type !== "content_preview") },
      { role: "assistant", run_id: "r1", content: "Audit done." },
    ]);

    expect(chat.items.map((it) => it.kind)).toEqual(["user", "tool", "orchestrate", "assistant"]);
    expect(chat.items[0]).toMatchObject({ text: "nightly audit" });
    expect(chat.forms("sched-c1").map(callsOf)).toEqual(live.forms("sched-c1").map(callsOf));
    expect(chat.forms("sched-c1")[0].status).toBe("done");
  });
});

describe("a resumed or mirrored session", () => {
  it("reattached mid-team: the history's card goes on live, with no call twice", async () => {
    const team = "team(broadcast:security,qa)";
    const tape = new SpawnTape("c1");
    tape.started(`${team}.security`, "security", { parent: team });
    tape.started(`${team}.qa`, "qa", { parent: team });
    tape.tool(`${team}.qa`, "run_shell_command", "q1", "command=pytest");
    const before = [...tape.events];
    tape.toolDone(`${team}.qa`, "run_shell_command", "q1", "12 passed");
    tape.completed(`${team}.qa`);
    tape.completed(`${team}.security`);

    const live = new ChatHarness();
    live.push(ORCH, ...tape.events);

    const chat = new ChatHarness();
    await chat.reopen([{ role: "team", run_id: "r1", card_id: "c1", events: before }]);
    expect(chat.forms("c1").map((f) => f.running)).toEqual([false, false]);
    // The push of the call the history already held: nothing new.
    chat.push(ORCH, before[2]);
    expect(chat.forms("c1")[1].agent.tools).toHaveLength(1);
    // The team is still at work: its next event makes the card live again.
    chat.push(ORCH, { type: "content_preview", agent_path: `${team}.qa`, text: "running pytest", card_id: "c1" });
    expect(chat.forms("c1").map((f) => f.running)).toEqual([true, true]);
    chat.push(ORCH, ...tape.events.slice(before.length));

    expect(chat.cards()).toHaveLength(1);
    expect(chat.forms("c1").map(callsOf)).toEqual(live.forms("c1").map(callsOf));
    expect(chat.forms("c1").map((f) => f.status)).toEqual(["done", "done"]);
  });

  it("a run another window started groups exactly as this window's own", () => {
    const own = new ChatHarness();
    const other = new ChatHarness();
    const run = new RunTape("r1");
    const frames = [run.started(), run.tool("spawn_agent", "Agent", "researcher")];
    const after = [run.toolDone("done"), run.text("Found it."), ...run.done()];
    own.say("q");
    other.say("q");
    own.runs(frames);
    other.observes(frames.map(RunTape.broadcast));
    own.push(ORCH, ...researcherTape().events);
    other.push(ORCH, ...researcherTape().events);
    own.runs(after);
    other.observes(after.map(RunTape.broadcast));

    const shape = (chat: ChatHarness) =>
      TranscriptRows.of(chat.items).rows.map((r) => (r.kind === "item" ? r.item.kind : `group:${r.group.items.length}`));
    expect(shape(other)).toEqual(shape(own));
    expect(other.forms("c1").map(callsOf)).toEqual(own.forms("c1").map(callsOf));
  });

  it("a card event the history already folded adds no second error line", async () => {
    const tape = new SpawnTape("c1");
    tape.started("researcher", "researcher");
    tape.runError("researcher", "boom");
    const chat = new ChatHarness();
    await chat.reopen([{ role: "team", run_id: "r1", card_id: "c1", events: tape.events }]);
    chat.push(ORCH, tape.events[1]);
    expect(chat.forms("c1")[0].agent.previewLines).toEqual(["ERROR: boom"]);
  });
});
