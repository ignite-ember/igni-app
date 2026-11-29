/**
 * The workflow run as the chat draws it: one activity form per agent
 * call, stacked, a quiet line per phase.
 *
 * Reachable at ``?demo=workflow`` (see main.tsx). The tapes below are
 * what the backend's workflow runner pushes on the ``workflow_event``
 * channel; each is parsed at the same boundary App parses a push, folded
 * by the chat's own reducer (``ChatTranscript.applyWorkflowEvent``) and
 * drawn by the real ``WorkflowRun``. Above every run sits a single
 * agent's turn, drawn by the same form, to hold the two side by side.
 *
 * The live run plays a tape over time on the team demo's clock
 * (``subagentPlayer.ts``); the other tabs show one state each.
 */

import { useEffect, useMemo, useState } from "react";

import { ActivityDisclosure } from "../chat/activityDisclosure";
import { TranscriptRows } from "../chat/activityGroups";
import type { ChatItem, ToolItem } from "../chat/chatItem";
import { ChatItemFactory } from "../chat/chatItemFactory";
import { ChatItemIds } from "../chat/chatItemIds";
import { ChatTranscript } from "../chat/chatTranscript";
import { ActivityGroupView } from "../components/chatItems/ActivityGroupView";
import { ChatItemView } from "../components/chatItems/ChatItemView";
import type { ChatItemHandlers } from "../components/chatItems/handlers";
import { Button } from "../components/page/Button";
import { parseWorkflowEvent, type WorkflowEvent } from "../protocol/workflowEvents";
import { SCENARIO_SPEEDS, ScenarioPlayer, type TimedBeat } from "./subagentPlayer";

// ── Tapes ─────────────────────────────────────────────────────────

/** One line the runner pushes: when, in seconds from the run's start,
 *  and what it says. */
interface TapeLine {
  at: number;
  type: string;
  payload: Record<string, unknown>;
  /** What the person should be looking at when it lands, in the live run. */
  note?: string;
}

const NAME = "refactor-to-standards";
export const RUN_ID = "wf_demo";

/** The wire envelope of one line, as the ``workflow_event`` push carries it. */
function wire(runId: string, name: string, line: TapeLine, seq: number, ts: number): unknown {
  return { workflow_run_id: runId, name, ts, seq, type: line.type, payload: line.payload };
}

/** The tape as the client receives it: raw wire objects, parsed at the
 *  boundary the way App parses a ``workflow_event`` push. */
function parseTape(raw: unknown[]): WorkflowEvent[] {
  return raw.flatMap((r) => parseWorkflowEvent(r) ?? []);
}

/** ``lines`` as events, timed so the last of them landed at ``endMs``. */
function tape(lines: readonly TapeLine[], runId = RUN_ID, name = NAME, endMs = Date.now()): WorkflowEvent[] {
  const start = endMs - (lines.at(-1)?.at ?? 0) * 1000;
  return parseTape(lines.map((line, seq) => wire(runId, name, line, seq, start + line.at * 1000)));
}

/** The lines of a tape, by what the runner says. */
const line = {
  begin: (args: Record<string, unknown>, name = NAME): TapeLine => ({
    at: 0,
    type: "workflow_started",
    payload: { name, args },
    note: "the workflow starts",
  }),
  phase: (at: number, id: string, title: string, note?: string): TapeLine => ({
    at,
    type: "phase_started",
    payload: { phase_id: id, title },
    note: note ?? `phase ${title} starts`,
  }),
  phaseDone: (at: number, id: string, status = "completed"): TapeLine => ({
    at,
    type: "phase_completed",
    payload: { phase_id: id, status },
  }),
  parallel: (at: number, id: string): TapeLine => ({ at, type: "parallel_started", payload: { group_id: id } }),
  parallelDone: (at: number, id: string): TapeLine => ({ at, type: "parallel_completed", payload: { group_id: id } }),
  call: (at: number, id: string, label: string, prompt: string, note?: string): TapeLine => ({
    at,
    type: "agent_started",
    payload: { id, label, prompt_preview: prompt },
    note: note ?? `${label} starts`,
  }),
  done: (at: number, id: string, result?: unknown, note?: string): TapeLine => ({
    at,
    type: "agent_completed",
    payload: { id, status: "completed", result },
    note,
  }),
  fail: (at: number, id: string, error: string, status = "failed", note?: string): TapeLine => ({
    at,
    type: "agent_completed",
    payload: { id, status, error },
    note,
  }),
  finish: (at: number, result: unknown, status = "completed"): TapeLine => ({
    at,
    type: "workflow_completed",
    payload: { status, result },
    note: "the workflow finishes",
  }),
  failRun: (at: number, error: string, status = "failed"): TapeLine => ({
    at,
    type: "workflow_failed",
    payload: { error, status },
    note: status === "cancelled" ? "the run is cancelled" : "the run fails",
  }),
};

const PROMPTS = {
  assess:
    "Read src/example.py and list every module-level function that carries state between calls. Grade the file against the OOP standard.",
  minimal: "Propose the smallest change that puts the stateful functions behind one class. Keep the public names.",
  arch: "Propose a layered design for src/example.py: a service, its schema, and the I/O kept at the edge.",
  cons: "Propose a design that matches how the rest of the package already shapes its services.",
  judge: "Three designs follow. Pick the one with the smallest diff that still meets the standard, and say why.",
  implement: "Apply the chosen design to src/example.py. Keep the behaviour; move the tests with the code.",
  reviewA: "Review the refactor: is it a local optimum, and is every stateful function now a method?",
  reviewB: "Grade the refactored file against the standard. Flag anything still procedural.",
  verify: "Run the file's tests and report what passed.",
};

/** The standards refactor: five phases, two of them in parallel lanes.
 *  ``laneFails``: one design lane fails while the others go on. */
function refactorLines(laneFails: boolean): TapeLine[] {
  return [
    line.begin({ file: "src/example.py" }),
    line.phase(0.4, "p_assess", "Assess"),
    line.call(0.8, "req_assess", "assess", PROMPTS.assess),
    line.done(
      6.5,
      "req_assess",
      "Three module-level functions pass the same config dict around and mutate it. Grade C: the state wants to be an object.",
      "assess reports back",
    ),
    line.phaseDone(6.8, "p_assess"),
    line.phase(7.2, "p_design", "Design", "three designers work in parallel"),
    line.parallel(7.4, "par_design"),
    line.call(7.6, "req_d_minimal", "design:oop-minimal", PROMPTS.minimal),
    line.call(7.8, "req_d_arch", "design:oop-architectural", PROMPTS.arch),
    line.call(8.0, "req_d_cons", "design:oop-consistency", PROMPTS.cons),
    laneFails
      ? line.fail(12.5, "req_d_cons", "the agent returned no design", "failed", "one designer fails; the others go on")
      : line.done(19, "req_d_cons", "Follow the package's ExampleService shape: one class, the config as its state, the I/O injected."),
    line.done(15, "req_d_minimal", "Wrap the three functions in ExampleService; the config dict becomes its state. 40 lines move, none change."),
    line.done(17.5, "req_d_arch", "Split into ExampleService, ExampleConfig and a thin reader at the edge. Larger diff, cleaner seams."),
    line.parallelDone(19.2, "par_design"),
    line.call(19.6, "req_judge", "judge", PROMPTS.judge, "the judge picks a design"),
    line.done(24, "req_judge", "minimal-OOP: the smallest diff that still enforces the standard."),
    line.phaseDone(24.3, "p_design"),
    line.phase(24.6, "p_implement", "Implement"),
    line.call(24.9, "req_implement", "implement", PROMPTS.implement),
    line.done(37, "req_implement", "Moved the three functions onto ExampleService and the config into its constructor. 42 lines changed, tests moved with them."),
    line.phaseDone(37.3, "p_implement"),
    line.phase(37.6, "p_review", "Review", "two reviewers read the change"),
    line.parallel(37.8, "par_review"),
    line.call(38.0, "req_r1", "review:local-optimum-and-oop", PROMPTS.reviewA),
    line.call(38.2, "req_r2", "review:grade-and-oop-purity", PROMPTS.reviewB),
    line.done(44, "req_r1", "Greenlight. Every stateful function is a method now; nothing smaller would meet the standard."),
    line.done(46.5, "req_r2", "Greenlight, grade A-. One helper stays a free function, and it holds no state."),
    line.parallelDone(46.7, "par_review"),
    line.phaseDone(47, "p_review"),
    line.phase(47.3, "p_verify", "Verify"),
    line.call(47.6, "req_verify", "verify", PROMPTS.verify),
    line.done(55, "req_verify", "47 passed, 0 failed (pytest tests/test_src_example_py.py)."),
    line.phaseDone(55.3, "p_verify"),
    line.finish(55.6, {
      target: "src/example.py",
      status: "clean",
      chosen_design: "minimal-OOP",
      verification: { tests_passed: 47, tests_failed: 0, command_run: "pytest tests/test_src_example_py.py" },
      reviews: [
        { greenlight: true, grade_estimate: "A-" },
        { greenlight: true, grade_estimate: "A-" },
      ],
    }),
  ].sort((a, b) => a.at - b.at);
}

/** The standards refactor where two of the three designs fail and the
 *  run stops at the Design phase. */
const FAILED_LINES: TapeLine[] = [
  ...refactorLines(false).slice(0, 10),
  line.done(15, "req_d_minimal", "Wrap the three functions in ExampleService; the config dict becomes its state."),
  line.fail(16, "req_d_arch", "free-function-with-state-arg still present in d-architectural"),
  line.fail(19, "req_d_cons", "agent timed out after 600s", "timeout"),
  line.parallelDone(19.2, "par_design"),
  line.phaseDone(19.4, "p_design", "failed"),
  line.failRun(19.6, "Design phase failed: 2 of 3 design lanes reported blockers"),
];

/** Release notes: three phases, cancelled while the last one runs. */
const CANCELLED_LINES: TapeLine[] = [
  line.begin({ since: "v0.8.1" }, "release-notes"),
  line.phase(0.3, "p_collect", "Collect"),
  line.call(0.5, "req_log", "changelog", "List every merged PR since v0.8.1 with its title, labels and author."),
  line.done(8, "req_log", "31 PRs since v0.8.1: 12 features, 14 fixes, 5 chores."),
  line.phaseDone(8.2, "p_collect"),
  line.phase(8.4, "p_draft", "Draft"),
  line.call(8.6, "req_draft", "draft", "Write the release notes from the PR list, grouped by area, one line each."),
  line.done(21, "req_draft", "Drafted notes in four sections: Chat, Workflows, Server, Fixes."),
  line.phaseDone(21.2, "p_draft"),
  line.phase(21.4, "p_check", "Check"),
  line.call(21.6, "req_check", "check-links", "Open every PR link in the draft and confirm it resolves."),
  line.fail(27, "req_check", "cancelled"),
  line.phaseDone(27.1, "p_check", "cancelled"),
  line.failRun(27.2, "cancelled", "cancelled"),
];

/** Issue triage: one phase, three agents side by side. */
const TRIAGE_LINES: TapeLine[] = [
  line.begin({ label: "needs-triage" }, "triage-issues"),
  line.phase(0.2, "p_triage", "Triage"),
  line.parallel(0.3, "par_triage"),
  line.call(0.4, "req_t1", "triage:#412", "Read issue #412, reproduce it if you can, and label it."),
  line.call(0.5, "req_t2", "triage:#415", "Read issue #415, reproduce it if you can, and label it."),
  line.call(0.6, "req_t3", "triage:#418", "Read issue #418, reproduce it if you can, and label it."),
  line.done(9, "req_t2", "Duplicate of #377; labelled duplicate and linked."),
  line.done(12, "req_t1", "Reproduced on main: the sidebar loses its scroll on reconnect. Labelled bug, area:app."),
  line.done(14, "req_t3", "A question about the cloud switch; answered in the issue and labelled question."),
  line.parallelDone(14.2, "par_triage"),
  line.phaseDone(14.3, "p_triage"),
  line.finish(14.5, { triaged: 3 }),
];

/** The chat items the demos fold into. */
export const chatItems = new ChatItemFactory(new ChatItemIds());

export function fold(items: ChatItem[], ev: WorkflowEvent): ChatItem[] {
  return new ChatTranscript(items, chatItems).applyWorkflowEvent(ev).items;
}

/** The finished standards refactor. */
export const EVENTS: WorkflowEvent[] = tape(refactorLines(false));

/** The standards refactor, failed at the Design phase. */
export const FAILED_TAPE: WorkflowEvent[] = tape(FAILED_LINES);

// ── The turn above the run ────────────────────────────────────────

/** The run the main agent's turn belongs to. */
const TURN_RUN = "demo-turn";

/** A finished tool call of the main agent's turn. */
function doneTool(factory: ChatItemFactory, name: string, args: string, result: string): ToolItem {
  return {
    kind: "tool",
    id: factory.ids.next(),
    runId: TURN_RUN,
    name,
    args,
    status: "done",
    result,
    isError: false,
    diffRows: null,
  };
}

/** The person's ask and a single agent's turn, drawn by the same form a
 *  workflow's calls get; then the run's own item. */
function seed(factory: ChatItemFactory, name: string, runId: string, startedAtMs: number): ChatItem[] {
  return [
    { ...factory.user(`run the ${name} workflow`), runId: TURN_RUN },
    factory.thinking(`The person wants ${name}. Check the workflow is there and what it reads, then start it.`),
    doneTool(factory, "glob", ".igni/workflows/*.mjs", `.igni/workflows/${name}.mjs`),
    doneTool(factory, "read_file", "src/example.py", "142 lines"),
    factory.workflow(name, runId, startedAtMs),
  ];
}

/** ``events`` folded into the run under the turn. */
function transcript(events: readonly WorkflowEvent[], name: string, runId: string): ChatItem[] {
  const factory = new ChatItemFactory(new ChatItemIds());
  const start = events[0]?.ts ?? Date.now();
  return events.reduce(
    (items, ev) => new ChatTranscript(items, factory).applyWorkflowEvent(ev).items,
    seed(factory, name, runId, start),
  );
}

/** How long the main agent's turn took, for its form's clock; ms. */
const TURN_MS = 4_000;

/** The transcript as the chat draws it: the turn's activity group, the
 *  text, and the workflow run. */
function Transcript({
  items,
  handlers,
  store,
}: {
  items: ChatItem[];
  handlers: ChatItemHandlers;
  store: ActivityDisclosure;
}) {
  const rows = useMemo(() => TranscriptRows.of(items), [items]);
  const [turnEnd] = useState(() => Date.now());
  return (
    <div className="col">
      {rows.rows.map((row) => (
        <div className="chat-row" key={row.key}>
          {row.kind === "activity" ? (
            <ActivityGroupView
              group={row.group}
              running={false}
              startedAt={turnEnd - TURN_MS}
              endedAt={turnEnd}
              handlers={handlers}
              store={store}
            />
          ) : (
            <ChatItemView item={row.item} handlers={handlers} />
          )}
        </div>
      ))}
    </div>
  );
}

// ── The live run ──────────────────────────────────────────────────

/** A beat of the live run: one line of the tape. */
interface WorkflowBeat extends TimedBeat {
  note?: string;
  line: TapeLine;
}

/** A run of the tape: its own card, so its forms and clocks start over. */
interface LiveRun {
  runId: string;
  factory: ChatItemFactory;
  player: ScenarioPlayer<WorkflowBeat>;
}

function newLiveRun(number: number): LiveRun {
  const beats = refactorLines(true).map((l): WorkflowBeat => ({ atMs: l.at * 1000, note: l.note, line: l }));
  return {
    runId: `${RUN_ID}-live-${number}`,
    factory: new ChatItemFactory(new ChatItemIds()),
    player: new ScenarioPlayer(beats),
  };
}

/** Fold ``l`` into the live run as it lands now. */
function foldLine(items: ChatItem[], run: LiveRun, l: TapeLine, seq: number): ChatItem[] {
  const ev = parseWorkflowEvent(wire(run.runId, NAME, l, seq, Date.now()));
  return ev ? new ChatTranscript(items, run.factory).applyWorkflowEvent(ev).items : items;
}

/** The lines the runner sends when a run is cancelled: every open call
 *  rejected, then the run. */
function cancelLines(items: readonly ChatItem[]): TapeLine[] {
  const card = items.find((it) => it.kind === "workflow");
  if (card?.kind !== "workflow" || card.run.status !== "running") return [];
  const open = card.run.phases.flatMap((p) => p.agents.filter((a) => a.status === "running"));
  return [...open.map((a) => line.fail(0, a.agentId, "cancelled")), line.failRun(0, "cancelled", "cancelled")];
}

function LiveWorkflowRun({ store }: { store: ActivityDisclosure }) {
  const [number, setNumber] = useState(0);
  const [run, setRun] = useState(() => newLiveRun(0));
  const [items, setItems] = useState<ChatItem[]>(() => seed(run.factory, NAME, run.runId, Date.now()));
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState<number>(SCENARIO_SPEEDS[0]);
  const [note, setNote] = useState("the person asks for the workflow");

  useEffect(() => {
    let seq = 0;
    const offBeat = run.player.onBeat((beat) => {
      seq += 1;
      setItems((items) => foldLine(items, run, beat.line, seq));
      if (beat.note) setNote(beat.note);
    });
    const offState = run.player.onState(setRunning);
    run.player.play();
    return () => {
      offBeat();
      offState();
      run.player.pause();
    };
  }, [run]);

  const restart = (): void => {
    const next = newLiveRun(number + 1);
    setNumber(number + 1);
    setRun(next);
    setItems(seed(next.factory, NAME, next.runId, Date.now()));
    setNote("the person asks for the workflow");
  };
  const cancel = (): void => {
    run.player.pause();
    setItems((items) => cancelLines(items).reduce((acc, l, i) => foldLine(acc, run, l, 1000 + i), items));
    setNote("cancelled — Re-run starts it over");
  };
  const finished = items.some((it) => it.kind === "workflow" && it.run.status !== "running");
  const toggle = (): void => {
    if (finished && !run.player.isRunning) restart();
    else if (run.player.isRunning) run.player.pause();
    else run.player.play();
  };
  const changeSpeed = (next: number): void => {
    run.player.setSpeed(next);
    setSpeed(next);
  };
  const handlers: ChatItemHandlers = { workflow: { rerun: restart, cancel } };

  return (
    <>
      <div className="demo-controls">
        <Button size="sm" onClick={toggle}>
          {running ? "Pause" : "Play"}
        </Button>
        <span className="demo-speeds" role="group" aria-label="Speed">
          {SCENARIO_SPEEDS.map((value) => (
            <Button
              key={value}
              size="sm"
              active={value === speed}
              onClick={() => changeSpeed(value)}
              label={`${value}x speed`}
            >
              {value}x
            </Button>
          ))}
        </span>
        <Button size="sm" onClick={restart}>
          Restart
        </Button>
        <span className="demo-note" role="status" aria-live="polite">
          {note}
        </span>
      </div>
      <Transcript items={items} handlers={handlers} store={store} />
    </>
  );
}

// ── The page ──────────────────────────────────────────────────────

interface Scenario {
  id: string;
  /** The short name the tab strip shows. */
  tab: string;
  description: string;
  /** The transcript the tab shows; absent for the live run. */
  items?: () => ChatItem[];
}

/** The standards refactor up to ``at`` seconds in, still running. */
function runningAt(at: number): ChatItem[] {
  const lines = refactorLines(false).filter((l) => l.at <= at);
  return transcript(tape(lines, `${RUN_ID}-running`), NAME, `${RUN_ID}-running`);
}

const SCENARIOS: Scenario[] = [
  {
    id: "live",
    tab: "Live run",
    description:
      "The whole run on a clock, in its one container: collapsed, the head follows the phase and the line under it the call working now; open it to watch each call's form go live and settle, one designer failing while the others go on. Pause it, speed it up, start it over — or Stop it from its head.",
  },
  {
    id: "running",
    tab: "Running",
    description: "Mid-run: the head names the Review phase and its progress, the line under it the reviewer working now, and Stop sits in the head.",
    items: () => runningAt(40),
  },
  {
    id: "failed",
    tab: "Failed step",
    description:
      "Two of three designers fail; the run stops there. The head carries the red chip; open, each failed call reads the way a single agent's failure does: the red chip, the failed step behind it.",
    items: () => transcript(tape(FAILED_LINES, `${RUN_ID}-failed`), NAME, `${RUN_ID}-failed`),
  },
  {
    id: "finished",
    tab: "Finished",
    description: "Every call done: the head's chips, the outcome in a sentence under it; open, the forms, and the run's result behind the same toggle a thought has.",
    items: () => transcript(tape(refactorLines(false), `${RUN_ID}-done`), NAME, `${RUN_ID}-done`),
  },
  {
    id: "multi",
    tab: "Multi-phase",
    description:
      "Three phases: open, each is a quiet line with its progress. Cancelled during the last one; Re-run sits in the head.",
    items: () => transcript(tape(CANCELLED_LINES, `${RUN_ID}-multi`, "release-notes"), "release-notes", `${RUN_ID}-multi`),
  },
  {
    id: "single",
    tab: "Single-phase",
    description: "One phase: open, no heading, just the forms.",
    items: () => transcript(tape(TRIAGE_LINES, `${RUN_ID}-single`, "triage-issues"), "triage-issues", `${RUN_ID}-single`),
  },
];

/** The static tabs say what the app would do instead of doing it. */
const DEMO_HANDLERS: ChatItemHandlers = {
  workflow: {
    rerun: (run) => alert(`(demo) Would start ${run.name} again via run_workflow with the same args`),
    cancel: (run) => alert(`(demo) Would send cancel_workflow for ${run.workflowRunId}`),
  },
};

export function WorkflowDemo() {
  const [scenarioId, setScenarioId] = useState(SCENARIOS[0].id);
  const scenario = SCENARIOS.find((s) => s.id === scenarioId) ?? SCENARIOS[0];
  const items = useMemo(() => scenario.items?.() ?? null, [scenario]);
  /** The demo's own disclosure store: the turn's open state never
   *  reaches the app's storage. */
  const store = useMemo(() => new ActivityDisclosure(null), []);

  return (
    <div className="demo-shell">
      <div className="demo-frame">
        <header className="demo-head">
          <h1>Workflow run</h1>
          <p>
            What the chat draws while a workflow runs: one container, in the activity form's own
            surface, since the run is a job beside the conversation. Open it and each agent call is
            the same form a single agent's turn gets — the one at the top of each tab — stacked,
            with a quiet line per phase. All real components, driven by the runner's own tapes.
          </p>
          <nav className="page-tabs demo-tabs" aria-label="Scenarios">
            {SCENARIOS.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`page-tab${s.id === scenarioId ? " active" : ""}`}
                onClick={() => setScenarioId(s.id)}
              >
                {s.tab}
              </button>
            ))}
          </nav>
          <p className="demo-desc">{scenario.description}</p>
        </header>
        <main className="demo-stage">
          <h2 className="sr-only">Conversation</h2>
          {items ? (
            <Transcript key={scenario.id} items={items} handlers={DEMO_HANDLERS} store={store} />
          ) : (
            <LiveWorkflowRun store={store} />
          )}
        </main>
      </div>
    </div>
  );
}
