/**
 * The team panel the chat draws while a team runs: one form per
 * sub-agent, stacked.
 *
 * The tree owns the events; this reads the tree and hands the view a
 * model to draw. Each sub-agent's form is the group the chat draws
 * for one agent's turn — the same shape the conversation shows for the
 * main agent — so a team reads as a list of the same thing.
 */

import type { ActivityGroup } from "./activityGroups";
import type { ChatItem } from "./chatItem";
import type { OrchestrateItem } from "./chatItem";
import type { OrchestrateAgent } from "./orchestrateAgentTree";
import { AgentSummary, TeamSummary, type TokenTotals } from "./orchestrateSummary";

/** The ids of a group's items that are not tool calls. The tool ids
 *  come from the tree's allocator and are all positive. */
const MARKER_ID = -1;
const THOUGHT_ID = -2;

/** One sub-agent's form in the team panel. */
export class AgentCard {
  constructor(
    readonly agent: OrchestrateAgent,
    private readonly cardId: string,
  ) {}

  get name(): string {
    return this.agent.name;
  }

  get status(): OrchestrateAgent["status"] {
    return this.agent.status;
  }

  /** The agent is still working: its form is live, the way the
   *  conversation's own turn is live while it runs. */
  get running(): boolean {
    return this.agent.status === "running" || this.agent.status === "paused";
  }

  /** What the agent's turn cost. */
  get tokens(): TokenTotals {
    return AgentSummary.of(this.agent).tokens;
  }

  /** The group the conversation draws for this agent's turn: the
   *  sub-agent marker, what it said, and the calls it made. */
  get group(): ActivityGroup {
    const items: ChatItem[] = [
      { kind: "agent", id: MARKER_ID, text: `→ ${this.agent.name}` },
      ...this.agent.previewLines.map(
        (line, index): ChatItem => ({
          kind: "thinking",
          id: THOUGHT_ID - index,
          text: line,
        }),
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
    };
  }
}

/** The panel: the agents' forms, in the order they were spawned. */
export class TeamPanel {
  private constructor(readonly cards: readonly AgentCard[]) {}

  /** The panel of the card in the transcript. */
  static of(item: OrchestrateItem): TeamPanel {
    return new TeamPanel(
      TeamSummary.of(item).agents.map((agent) => new AgentCard(agent, item.cardId)),
    );
  }

  /** The form of the agent at ``path``, if it is in the panel. */
  cardAt(path: string): AgentCard | null {
    return this.cards.find((card) => card.agent.path === path) ?? null;
  }
}
