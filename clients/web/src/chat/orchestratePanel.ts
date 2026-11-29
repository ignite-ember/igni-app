/**
 * The team panel the chat draws while a team runs: one compact card
 * per agent, side by side.
 *
 * The tree owns the events; this reads the tree and hands the view a
 * model to draw — who each agent is, how it is doing, what it is doing
 * right now, and how far it has got. Nothing here renders.
 */

import type { OrchestrateItem } from "./chatItem";
import type { OrchestrateAgent, OrchestrateToolCall } from "./orchestrateAgentTree";
import { AgentSummary, TeamSummary } from "./orchestrateSummary";

/** How one of an agent's tool calls ended, for the card's marks. */
export type ToolMarkState = "running" | "done" | "error";

/** One tool call, as the card's progress shows it. */
export interface ToolMark {
  state: ToolMarkState;
  tool: string;
}

/** How many marks a card shows before it counts the rest. */
export const CARD_MARKS = 8;

/** One agent's card in the team panel. */
export class AgentCard {
  constructor(readonly agent: OrchestrateAgent) {}

  get name(): string {
    return this.agent.name;
  }

  get status(): OrchestrateAgent["status"] {
    return this.agent.status;
  }

  get summary(): AgentSummary {
    return AgentSummary.of(this.agent);
  }

  /** The tool call in flight: what the agent is doing right now. */
  get currentTool(): OrchestrateToolCall | null {
    return this.agent.tools.find((tool) => tool.status === "running") ?? null;
  }

  /** The last tool call the agent made, running or not: what it did
   *  last, once it has stopped. */
  get lastTool(): OrchestrateToolCall | null {
    return this.agent.tools[this.agent.tools.length - 1] ?? null;
  }

  /** The newest line of the agent's preview: what it last said. */
  get preview(): string {
    const lines = this.agent.previewLines;
    return lines[lines.length - 1] ?? "";
  }

  /** The agent's tool calls, in the order they were made. */
  get tools(): readonly OrchestrateToolCall[] {
    return this.agent.tools;
  }

  /** The card's progress marks: one per tool call, newest last. */
  get marks(): readonly ToolMark[] {
    return this.agent.tools.map((tool) => ({
      state: tool.status === "running" ? "running" : tool.status === "error" ? "error" : "done",
      tool: tool.tool,
    }));
  }

  /** The marks the card shows: the newest few. */
  get visibleMarks(): readonly ToolMark[] {
    return this.marks.slice(-CARD_MARKS);
  }

  /** How many marks the card does not show. */
  get hiddenMarks(): number {
    return this.marks.length - this.visibleMarks.length;
  }
}

/** The panel: the agents' cards, in the order they were spawned. */
export class TeamPanel {
  private constructor(readonly cards: readonly AgentCard[]) {}

  /** The panel of the card in the transcript. */
  static of(item: OrchestrateItem): TeamPanel {
    return new TeamPanel(TeamSummary.of(item).agents.map((agent) => new AgentCard(agent)));
  }

  /** The card of the agent at ``path``, if it is in the panel. */
  cardAt(path: string): AgentCard | null {
    return this.cards.find((card) => card.agent.path === path) ?? null;
  }
}
