/**
 * The team panel's model: what each agent's card says.
 */

import { describe, expect, it } from "vitest";

import type { OrchestrateItem } from "./chatItem";
import { ChatItemIds } from "./chatItemIds";
import { OrchestrateAgentTree } from "./orchestrateAgentTree";
import { CARD_MARKS, TeamPanel } from "./orchestratePanel";
import type { OrchestrateEvent } from "../protocol/orchestrateEvents";

/** The card of a team run, built from the events a live run sends. */
function panelOf(events: OrchestrateEvent[]): TeamPanel {
  const tree = events.reduce(
    (t, ev) => t.apply(ev),
    OrchestrateAgentTree.empty(new ChatItemIds()),
  );
  const item: OrchestrateItem = {
    kind: "orchestrate",
    id: 1,
    cardId: "c1",
    agents: tree.agents,
    order: tree.order,
    streaming: true,
  };
  return TeamPanel.of(item);
}

const EVENTS: OrchestrateEvent[] = [
  {
    type: "agent_started",
    agent_path: "secrets",
    agent: "secrets",
    parent: null,
    run_id: "run-secrets",
    task: "Find the keys.",
  },
  {
    type: "agent_started",
    agent_path: "deps",
    agent: "deps",
    parent: null,
    run_id: "run-deps",
    task: "Check the pins.",
  },
  {
    type: "tool_started",
    agent_path: "secrets",
    tool: "rg",
    tool_call_id: "s-1",
    args: "{pattern: 'sk-'}",
  },
  {
    type: "tool_completed",
    agent_path: "secrets",
    tool: "rg",
    tool_call_id: "s-1",
    result: ".env:4: sk-…",
    is_error: false,
  },
  {
    type: "content_preview",
    agent_path: "secrets",
    text: "Found a live key.",
  },
];

describe("the team panel", () => {
  it("holds one card per agent, in the order they were spawned", () => {
    const panel = panelOf(EVENTS);
    expect(panel.cards.map((card) => card.name)).toEqual(["secrets", "deps"]);
  });

  it("names the tool the agent is running right now", () => {
    const panel = panelOf([
      ...EVENTS,
      {
        type: "tool_started",
        agent_path: "secrets",
        tool: "read_file",
        tool_call_id: "s-2",
        args: "{path: '.env'}",
      },
    ]);
    const card = panel.cardAt("secrets");
    expect(card?.currentTool?.tool).toBe("read_file");
    expect(card?.lastTool?.tool).toBe("read_file");
  });

  it("keeps the last tool of an agent that has stopped", () => {
    const card = panelOf(EVENTS).cardAt("secrets");
    expect(card?.currentTool).toBeNull();
    expect(card?.lastTool?.tool).toBe("rg");
  });

  it("shows the newest line of the agent's preview", () => {
    const card = panelOf(EVENTS).cardAt("secrets");
    expect(card?.preview).toBe("Found a live key.");
  });

  it("counts one mark per tool call, and keeps the rest out of sight", () => {
    const events = EVENTS.slice(0, 4);
    for (let i = 0; i < CARD_MARKS + 3; i++) {
      events.push({
        type: "tool_started",
        agent_path: "secrets",
        tool: `tool-${i}`,
        tool_call_id: `t-${i}`,
        args: "{}",
      });
    }
    const card = panelOf(events).cardAt("secrets");
    expect(card?.marks).toHaveLength(CARD_MARKS + 4);
    expect(card?.visibleMarks).toHaveLength(CARD_MARKS);
    expect(card?.hiddenMarks).toBe(4);
  });

  it("marks a failed tool call as failed", () => {
    const card = panelOf([
      {
        type: "agent_started",
        agent_path: "secrets",
        agent: "secrets",
        parent: null,
      },
      {
        type: "tool_started",
        agent_path: "secrets",
        tool: "edit_file",
        tool_call_id: "e-1",
        args: "{}",
      },
      {
        type: "tool_completed",
        agent_path: "secrets",
        tool: "edit_file",
        tool_call_id: "e-1",
        result: "Error: not unique",
        is_error: true,
      },
    ]).cardAt("secrets");
    expect(card?.marks.map((mark) => mark.state)).toEqual(["error"]);
  });

  it("has no card for an agent that never started", () => {
    expect(panelOf(EVENTS).cardAt("nobody")).toBeNull();
  });
});
