// @vitest-environment jsdom
/**
 * The team panel: the conversation's own form, once per sub-agent,
 * stacked.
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

/** One sub-agent's form. */
const forms = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>(".orch-agent-form")];

describe("the team panel", () => {
  it("draws the conversation's own form, once per agent, stacked", () => {
    const { container } = render(<ChatItemView item={teamOf(RUNNING)} />);
    expect(forms(container)).toHaveLength(2);
    // One form under the other, in the order the agents started.
    const panel = container.querySelector(".orchestrate-panel");
    expect([...(panel?.children ?? [])].map((child) => child.className)).toEqual([
      "orch-agent-form status-running",
      "orch-agent-form status-running",
    ]);
    // The form is the shared one, not a copy of it.
    expect(container.querySelectorAll(".activity-group")).toHaveLength(2);
  });

  it("names the agent on its form", () => {
    const { container } = render(<ChatItemView item={teamOf(RUNNING)} />);
    const names = [...container.querySelectorAll(".activity-group-label")].map(
      (label) => label.textContent,
    );
    expect(names).toEqual(["secrets", "deps"]);
  });

  it("shows a running agent's live step, the way a single agent's does", () => {
    const { container } = render(<ChatItemView item={teamOf(RUNNING)} />);
    const running = forms(container)[0];
    expect(running.querySelector(".activity-live-dot")).not.toBeNull();
    expect(running.querySelector(".activity-tool-name")?.textContent).toBe("rg");
  });

  it("shows what a finished agent did, as chips", () => {
    const { container } = render(
      <ChatItemView
        item={teamOf([
          ...RUNNING,
          {
            type: "tool_completed",
            agent_path: "secrets",
            tool: "rg",
            tool_call_id: "s-1",
            result: ".env:4: sk-…",
            is_error: false,
          },
          { type: "agent_completed", agent_path: "secrets", is_error: false },
        ])}
      />,
    );
    const finished = forms(container)[0];
    expect(finished.querySelector(".activity-live-dot")).toBeNull();
    expect(finished.querySelector(".activity-chips")).not.toBeNull();
  });

  it("shows a failed agent's failure, in the vocabulary a single agent uses", () => {
    const { container } = render(
      <ChatItemView
        item={teamOf([
          ...RUNNING,
          {
            type: "tool_completed",
            agent_path: "secrets",
            tool: "rg",
            tool_call_id: "s-1",
            result: "Error: not unique",
            is_error: true,
          },
          { type: "agent_completed", agent_path: "secrets", is_error: true },
        ])}
      />,
    );
    const failed = forms(container)[0];
    expect(failed.querySelector(".activity-chip.activity-failed")).not.toBeNull();
    expect(failed.querySelector(".activity-step.state-failed")).not.toBeNull();
  });

  it("says what the agent's turn cost", () => {
    const { container } = render(
      <ChatItemView
        item={teamOf([
          RUNNING[0],
          {
            type: "agent_completed",
            agent_path: "secrets",
            is_error: false,
            input_tokens: 1200,
            output_tokens: 310,
          },
        ])}
      />,
    );
    expect(forms(container)[0].querySelector(".activity-meta")?.textContent).toContain("↓1.2k");
  });

  it("stops one agent without touching its siblings", () => {
    const stopAgent = vi.fn();
    const { container } = render(
      <ChatItemView item={teamOf(RUNNING)} handlers={{ team: { stopAgent } }} />,
    );
    fireEvent.click(forms(container)[0].querySelector(".activity-action") as HTMLElement);
    expect(stopAgent).toHaveBeenCalledWith("run-secrets");
  });

  it("opens the form on arrival, and the person can close it", () => {
    const { container } = render(<ChatItemView item={teamOf(RUNNING)} />);
    const form = forms(container)[0];
    const head = form.querySelector(".activity-head") as HTMLElement;
    expect(head.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("false");
  });
});
