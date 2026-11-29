// @vitest-environment jsdom
/**
 * The team panel: a row of agent cards, one per sub-agent, and the
 * tool calls of the one that is picked out.
 */

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { OrchestrateItem } from "../../chat/chatItem";
import { ChatItemIds } from "../../chat/chatItemIds";
import { OrchestrateAgentTree } from "../../chat/orchestrateAgentTree";
import type { OrchestrateEvent } from "../../protocol/orchestrateEvents";
import { ChatItemView } from "./ChatItemView";

afterEach(() => cleanup());

/** The panel of a team run, built from the events a live run sends. */
function teamOf(events: OrchestrateEvent[]): OrchestrateItem {
  const tree = events.reduce(
    (t, ev) => t.apply(ev),
    OrchestrateAgentTree.empty(new ChatItemIds()),
  );
  return {
    kind: "orchestrate",
    id: 1,
    cardId: "c1",
    agents: tree.agents,
    order: tree.order,
    streaming: true,
  };
}

const RUNNING: OrchestrateEvent[] = [
  {
    type: "agent_started",
    agent_path: "secrets",
    agent: "secrets",
    parent: null,
    run_id: "run-secrets",
  },
  {
    type: "agent_started",
    agent_path: "deps",
    agent: "deps",
    parent: null,
    run_id: "run-deps",
  },
  {
    type: "tool_started",
    agent_path: "secrets",
    tool: "rg",
    tool_call_id: "s-1",
    args: "{pattern: 'sk-'}",
  },
];

const cards = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>(".orch-agent.card")];

describe("the team panel", () => {
  it("draws one card per agent, side by side", () => {
    const { container } = render(<ChatItemView item={teamOf(RUNNING)} />);
    expect(cards(container)).toHaveLength(2);
    const panel = container.querySelector(".orchestrate-panel");
    expect(panel).not.toBeNull();
    // A row, not a column.
    expect(getComputedStyle(panel as Element).flexDirection).toBe("row");
  });

  it("shows a running agent's mark and the tool it is running", () => {
    const { container } = render(<ChatItemView item={teamOf(RUNNING)} />);
    const running = cards(container)[0];
    expect(running.querySelector(".orch-agent-mark")).not.toBeNull();
    expect(running.querySelector(".orch-card-tool")?.textContent).toBe("rg");
    expect(running.querySelector(".orch-agent-status")?.textContent).toBe("running");
    // The sibling is running too, but has not called a tool yet.
    const waiting = cards(container)[1];
    expect(waiting.querySelector(".orch-agent-mark")).not.toBeNull();
    expect(waiting.querySelector(".orch-card-idle")?.textContent).toBe("starting…");
  });

  it("shows a calmer mark for a finished agent and a distinct one for a failed one", () => {
    const { container } = render(
      <ChatItemView
        item={teamOf([
          ...RUNNING,
          {
            type: "agent_completed",
            agent_path: "deps",
            is_error: false,
            input_tokens: 10,
          },
          {
            type: "agent_completed",
            agent_path: "secrets",
            is_error: true,
            input_tokens: 10,
          },
        ])}
      />,
    );
    const [secrets, deps] = cards(container);
    expect(deps.querySelector(".orch-card-glyph")?.classList.contains("status-done")).toBe(true);
    expect(secrets.querySelector(".orch-card-glyph")?.classList.contains("status-error")).toBe(true);
    expect(secrets.querySelector(".orch-agent-status")?.textContent).toBe("error");
  });

  it("opens an agent's tool calls when its card is picked", () => {
    const { container } = render(<ChatItemView item={teamOf(RUNNING)} />);
    expect(container.querySelector(".orch-agent-body")).toBeNull();

    fireEvent.click(cards(container)[0].querySelector(".orch-card-open") as HTMLElement);

    const body = container.querySelector(".orch-agent-body");
    expect(body).not.toBeNull();
    expect(body?.querySelectorAll(".tool-card")).toHaveLength(1);
    expect(container.querySelector(".orchestrate-detail-name")?.textContent).toBe("secrets");
  });

  it("puts the tool calls away when the card is picked again", () => {
    const { container } = render(<ChatItemView item={teamOf(RUNNING)} />);
    const open = cards(container)[0].querySelector(".orch-card-open") as HTMLElement;
    fireEvent.click(open);
    fireEvent.click(open);
    expect(container.querySelector(".orch-agent-body")).toBeNull();
  });

  it("stops one agent without touching its siblings", () => {
    const stopAgent = vi.fn();
    const { container } = render(
      <ChatItemView item={teamOf(RUNNING)} handlers={{ team: { stopAgent } }} />,
    );
    fireEvent.click(cards(container)[0].querySelector(".orch-stop-agent") as HTMLElement);
    expect(stopAgent).toHaveBeenCalledWith("run-secrets");
  });
});
