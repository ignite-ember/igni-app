/**
 * A team run's model: the group each sub-agent's form is fed.
 */

import { describe, expect, it } from "vitest";

import type { OrchestrateItem } from "./chatItem";
import { ChatItemIds } from "./chatItemIds";
import { OrchestrateAgentTree } from "./orchestrateAgentTree";
import { TeamPanel } from "./orchestratePanel";
import type { OrchestrateEvent } from "../protocol/orchestrateEvents";

/** The panel of a team run, built from the events a live run sends. */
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
    text: "Scanning the repo.",
  },
];

describe("the team panel", () => {
  it("holds one form per agent, in the order they were spawned", () => {
    const panel = panelOf(EVENTS);
    expect(panel.cards.map((card) => card.name)).toEqual(["secrets", "deps"]);
  });

  it("gives each agent its task, its words and its calls, under its name", () => {
    const group = panelOf(EVENTS).cardAt("secrets")?.group;
    expect(group?.agent).toBe("secrets");
    expect(group?.items.map((item) => item.kind)).toEqual(["thinking", "thinking", "tool"]);
    const [task, thought, tool] = group?.items ?? [];
    expect(task.kind === "thinking" && [task.title, task.text]).toEqual(["Task", "Find the keys."]);
    expect(thought.kind === "thinking" && [thought.title, thought.text]).toEqual([undefined, "Scanning the repo."]);
    expect(tool.kind === "tool" && tool.name).toBe("rg");
  });

  it("leaves the task out when the agent was given none", () => {
    const group = panelOf([
      { type: "agent_started", agent_path: "quiet", agent: "quiet", parent: null },
    ]).cardAt("quiet")?.group;
    expect(group?.items).toEqual([]);
  });

  it("gives every agent a group of its own", () => {
    const panel = panelOf(EVENTS);
    const keys = panel.cards.map((card) => card.group.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys[0]).toContain("secrets");
  });

  it("keeps the tool call's own state, so a failed call reads as failed", () => {
    const group = panelOf([
      EVENTS[0],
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
    ]).cardAt("secrets")?.group;
    const tool = group?.items.find((item) => item.kind === "tool");
    expect(tool?.kind === "tool" && tool.status).toBe("error");
    expect(tool?.kind === "tool" && tool.isError).toBe(true);
  });

  it("is live while the agent works, and still when it waits", () => {
    const panel = panelOf(EVENTS);
    expect(panel.cardAt("secrets")?.running).toBe(true);
    expect(panel.cardAt("secrets")?.group.tail).toBe(true);

    const paused = panelOf([
      EVENTS[0],
      { type: "agent_paused", agent_path: "secrets" },
    ]);
    expect(paused.cardAt("secrets")?.running).toBe(true);
  });

  it("is still once the agent is done or has failed", () => {
    const panel = panelOf([
      EVENTS[0],
      { type: "agent_completed", agent_path: "secrets", is_error: false },
    ]);
    expect(panel.cardAt("secrets")?.running).toBe(false);
    expect(panel.cardAt("secrets")?.group.tail).toBe(false);
  });

  it("has no form for an agent that never started", () => {
    expect(panelOf(EVENTS).cardAt("nobody")).toBeNull();
  });
});
