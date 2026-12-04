/**
 * A team run as the chat draws it: one form per sub-agent, stacked.
 *
 * The tree owns the events; this reads the tree and hands the view a
 * model to draw. Each sub-agent's form is the group the chat draws
 * for one agent's turn — the same shape the conversation shows for the
 * main agent — so a team reads as a list of the same thing.
 */

import type { ActivityGroup } from "./activityGroups";
import type { ChatItem, OrchestrateItem } from "./chatItem";
import type { OrchestrateAgent } from "./orchestrateAgentTree";
import { TeamSummary } from "./orchestrateSummary";

/** The ids of a group's items that are not tool calls. The tool ids
 *  come from the tree's allocator and are all positive. */
const TASK_ID = -1;
const THOUGHT_ID = -2;

/** One sub-agent's form in the team panel. */
export class AgentCard {
  constructor(
    readonly agent: OrchestrateAgent,
    private readonly cardId: string,
    /** Its card's events still arrive: the run that spawned it is on. */
    private readonly live = true,
  ) {}

  get name(): string {
    return this.agent.name;
  }

  get status(): OrchestrateAgent["status"] {
    return this.agent.status;
  }

  /** The agent is still working: its form is live, the way the
   *  conversation's own turn is live while it runs. Not once the run
   *  that spawned it is over: an agent it never heard the end of is not
   *  working any more, and its form does not spin for ever. */
  get running(): boolean {
    return this.live && (this.agent.status === "running" || this.agent.status === "paused");
  }

  /** The group the conversation draws for this agent's turn: the brief
   *  it was given, what it said, and the calls it made, under its name. */
  get group(): ActivityGroup {
    const task: ChatItem[] = this.agent.task
      ? [{ kind: "thinking", id: TASK_ID, text: this.agent.task, title: "Task" }]
      : [];
    const items: ChatItem[] = [
      ...task,
      ...this.agent.previewLines.map(
        (line, index): ChatItem => ({ kind: "thinking", id: THOUGHT_ID - index, text: line }),
      ),
      ...this.agent.tools.map(
        (tool): ChatItem => ({
          kind: "tool",
          id: tool.id,
          runId: this.agent.runId,
          name: tool.tool,
          args: tool.args,
          status: tool.status,
          result: tool.result,
          isError: tool.status === "error",
          diffRows: null,
        }),
      ),
    ];
    return {
      key: `orchestrate:${this.cardId}:${this.agent.path}`,
      items,
      start: 0,
      tail: this.running,
      agent: this.agent.name,
    };
  }
}

/** The panel: the agents' forms, in the order they were spawned. */
export class TeamPanel {
  private constructor(readonly cards: readonly AgentCard[]) {}

  /** The panel of the card in the transcript. */
  static of(item: OrchestrateItem): TeamPanel {
    return new TeamPanel(
      TeamSummary.of(item).agents.map((agent) => new AgentCard(agent, item.cardId, item.streaming)),
    );
  }

  /** The form of the agent at ``path``, if it is in the panel. */
  cardAt(path: string): AgentCard | null {
    return this.cards.find((card) => card.agent.path === path) ?? null;
  }
}
