/**
 * The team card as the live chat draws it, played back on a clock.
 *
 * The first state of the ``?demo=team`` sandbox (see
 * ``OrchestrateDemo.tsx``). The beats come from
 * ``fixtures/subagentScenario.ts`` and land on a timer, so the card
 * fills in the way it does live: the specialists appear one after the
 * other, their tool calls start and finish, one of them fails while
 * the others go on, and the totals settle when the last one is done.
 *
 * Every part here is the real component. The team card is the chat's
 * own ``OrchestrateLog``, the activity group is its
 * ``ActivityGroupView``, and the transcript is folded by the chat's own
 * reducer — so what the person watches is what the app draws.
 */

import { useEffect, useMemo, useState } from "react";

import { ActivityDisclosure } from "../chat/activityDisclosure";
import { TranscriptRows } from "../chat/activityGroups";
import type { ChatItem } from "../chat/chatItem";
import { ChatItemIds } from "../chat/chatItemIds";
import { ActivityGroupView } from "../components/chatItems/ActivityGroupView";
import { ChatItemView } from "../components/chatItems/ChatItemView";
import type { ChatItemHandlers } from "../components/chatItems/handlers";
import { Button } from "../components/page/Button";
import { SubagentScenario } from "./fixtures/subagentScenario";
import { SCENARIO_SPEEDS, ScenarioPlayer } from "./subagentPlayer";

/** The demo's rows say what the app would do instead of doing it. */
const DEMO_HANDLERS: ChatItemHandlers = {
  user: {
    edit: (_, newText) => alert(`(demo) Would edit user message to:\n\n${newText}`),
    delete: () => alert("(demo) Would delete user message + truncate"),
  },
  team: {
    stopTeam: () => alert("(demo) Would cancel the whole team run via client.cancel()"),
    stopAgent: (runId) =>
      alert(`(demo) Would cancel sub-agent run_id=${runId} via cancel_agent_run RPC`),
    retryAgent: (name, task) =>
      alert(
        `(demo) Would send follow-up user message:\n\n` +
          `Retry the ${name} sub-agent with this prompt:\n\n${task}`,
      ),
  },
};

/** A run of the tape: the scenario and the player that plays it. */
interface Run {
  scenario: SubagentScenario;
  player: ScenarioPlayer;
}

/** A run of its own: its own card, so the panel's clocks and its
 *  steps start over with it. */
function newRun(number: number): Run {
  const scenario = new SubagentScenario(new ChatItemIds(), `demo-team-${number}`);
  return { scenario, player: new ScenarioPlayer(scenario.beats) };
}

export function LiveTeamRun() {
  const [number, setNumber] = useState(0);
  const [run, setRun] = useState(() => newRun(0));
  const [items, setItems] = useState<ChatItem[]>(run.scenario.seed);
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState<number>(SCENARIO_SPEEDS[0]);
  const [note, setNote] = useState("the model decides to run a team");
  /** The demo's own disclosure store: the groups' open state and clocks
   *  never reach the app's storage. */
  const store = useMemo(() => new ActivityDisclosure(null), []);

  useEffect(() => {
    const offBeat = run.player.onBeat((beat) => {
      setItems((items) => run.scenario.fold(items, beat));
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

  const rows = useMemo(() => TranscriptRows.of(items), [items]);
  const clocks = useMemo(() => {
    const now = Date.now();
    const out = new Map<string, { start: number; end: number | null }>();
    for (const row of rows.rows) {
      if (row.kind !== "activity") continue;
      const clock = store.clock(row.group.key, running && row.group.tail, now);
      if (clock) out.set(row.group.key, { ...clock });
    }
    return out;
  }, [rows, running, store]);

  const toggle = (): void => {
    if (run.player.isRunning) run.player.pause();
    else run.player.play();
  };
  const changeSpeed = (next: number): void => {
    run.player.setSpeed(next);
    setSpeed(next);
  };
  const restart = (): void => {
    const next = newRun(number + 1);
    setNumber(number + 1);
    setRun(next);
    setItems(next.scenario.seed);
  };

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
      <div className="col">
        {rows.rows.map((row) => {
          if (row.kind === "activity") {
            const { group } = row;
            const clock = clocks.get(group.key);
            return (
              <div className="chat-row" key={row.key}>
                <ActivityGroupView
                  group={group}
                  running={running && group.tail}
                  startedAt={clock?.start ?? null}
                  endedAt={clock?.end ?? null}
                  handlers={DEMO_HANDLERS}
                  store={store}
                />
              </div>
            );
          }
          return (
            <div className="chat-row" key={row.key}>
              <ChatItemView item={row.item} handlers={DEMO_HANDLERS} />
            </div>
          );
        })}
      </div>
    </>
  );
}
