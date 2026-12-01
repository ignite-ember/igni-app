// @vitest-environment jsdom
/**
 * One group's panel: the quiet heading above, and the group's agents
 * side by side in the row beneath it.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { AgentGroupPanel } from "./AgentGroupPanel";
import type { AgentGroup } from "./agentGroups";

afterEach(cleanup);

const GROUP: AgentGroup = {
  source: "project",
  label: "Project",
  count: 2,
  agents: [
    {
      name: "reviewer",
      description: "Reviews code for bugs",
      model: "opus",
      source_path: "/work/p/.igni/agents/reviewer.md",
    },
    {
      name: "tester",
      description: "Writes the tests a change is missing",
      source_path: "/work/p/.igni/agents/tester.md",
    },
  ],
};

function mount(group: AgentGroup = GROUP) {
  const onOpen = vi.fn();
  const onKeep = vi.fn();
  render(
    <AgentGroupPanel group={group} busy="" onOpen={onOpen} onKeep={onKeep} />,
  );
  return { onOpen, onKeep };
}

const cardNames = () =>
  Array.from(document.querySelectorAll(".entity-card-name")).map((n) => n.textContent);

describe("a group's panel", () => {
  it("names the group and says how many agents it holds", () => {
    mount();
    expect(screen.getByRole("heading", { name: "Project" })).toBeTruthy();
    expect(screen.getByText("2 agents")).toBeTruthy();
  });

  it("says one agent in the singular", () => {
    mount({ ...GROUP, count: 1, agents: [GROUP.agents[0]] });
    expect(screen.getByText("1 agent")).toBeTruthy();
  });

  it("lays the group's agents out in one row, in order", () => {
    mount();
    const row = screen.getByRole("region", { name: "Project agents" });
    expect(cardNames()).toEqual(["reviewer", "tester"]);
    for (const card of row.querySelectorAll(".entity-card")) {
      expect(card.parentElement).toBe(row);
    }
  });

  it("draws each card with its name, its glyph, what it says and its meta", () => {
    mount();
    const card = screen.getByRole("button", { name: "reviewer" });
    expect(card.querySelector(".entity-glyph")?.textContent).toBe("RE");
    expect(card.querySelector(".entity-card-desc")?.textContent).toBe("Reviews code for bugs");
    const meta = Array.from(card.querySelectorAll(".entity-card-foot > .entity-meta")).map(
      (m) => m.textContent,
    );
    expect(meta).toEqual(["Project", "opus", "All tools"]);
  });

  it("opens the agent from its card", () => {
    const { onOpen } = mount();
    fireEvent.click(screen.getByRole("button", { name: "tester" }));
    expect(onOpen).toHaveBeenCalledWith(GROUP.agents[1]);
  });

  it("keeps an agent made this session's actions on its card, and they do not open it", () => {
    const onOpen = vi.fn();
    const onKeep = vi.fn();
    const session: AgentGroup = {
      source: "session",
      label: "Unsaved",
      count: 1,
      agents: [{ name: "migrator", is_ephemeral: true }],
    };
    render(
      <AgentGroupPanel group={session} busy="" onOpen={onOpen} onKeep={onKeep} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(onKeep).toHaveBeenCalledWith(session.agents[0], "project");
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("leaves the actions off an agent that is already saved", () => {
    mount();
    expect(screen.queryByRole("button", { name: "Keep" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
  });

  it("marks the row as the group's own, so it is reachable by the keyboard", () => {
    mount();
    const row = screen.getByRole("region", { name: "Project agents" });
    expect(row.getAttribute("tabindex")).toBe("0");
    expect(within(row).getByRole("button", { name: "reviewer" })).toBeTruthy();
  });

  it("lays the cards out for a shelf, not in a grid", () => {
    mount();
    const card = screen.getByRole("button", { name: "reviewer" });
    expect(card.className).toContain("entity-card--stacked");
  });
});
