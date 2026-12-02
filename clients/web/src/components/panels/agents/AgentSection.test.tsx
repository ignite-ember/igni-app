// @vitest-environment jsdom
/**
 * One source's agents: a plain heading over the agents' rows, one
 * under the other; each row opens its agent, and an unsaved agent's
 * keep and discard never do.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { AgentSection } from "./AgentSection";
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

const SESSION: AgentGroup = {
  source: "session",
  label: "Unsaved",
  count: 1,
  agents: [{ name: "migrator", description: "Moves the schema", is_ephemeral: true }],
};

function mount(group: AgentGroup = GROUP, busy = "") {
  const onOpen = vi.fn();
  const onKeep = vi.fn();
  render(<AgentSection group={group} busy={busy} onOpen={onOpen} onKeep={onKeep} />);
  return { onOpen, onKeep };
}

describe("a source's section", () => {
  it("names the source in a plain heading and says how many agents it holds", () => {
    mount();
    const heading = screen.getByRole("heading", { name: /Project/ });
    expect(heading.textContent).toBe("Project2 agents");
    expect(document.querySelector("section")?.getAttribute("aria-labelledby")).toBe(heading.id);
  });

  it("says one agent in the singular", () => {
    mount({ ...GROUP, count: 1, agents: [GROUP.agents[0]] });
    expect(screen.getByText("1 agent")).toBeTruthy();
  });

  it("puts the rows straight under the heading, one under the other, in order", () => {
    mount();
    const rows = Array.from(document.querySelectorAll(".agent-head"));
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["reviewer", "tester"]);
    for (const row of rows) expect(row.parentElement?.tagName).toBe("SECTION");
    // No sideways-scrolling row of its own.
    expect(screen.queryByRole("region", { name: "Project agents" })).toBeNull();
    expect(document.querySelector("[tabindex=\"0\"]:not(.agent-head)")).toBeNull();
  });

  it("draws a row's name, tags, description and chevron", () => {
    mount();
    const row = screen.getByRole("button", { name: "reviewer" });
    expect(row.querySelector(".agent-head-name")?.firstChild?.textContent).toBe("reviewer");
    expect(Array.from(row.querySelectorAll(".mini-tag")).map((t) => t.textContent)).toEqual(["opus"]);
    expect(row.querySelector(".agent-head-desc")?.textContent).toBe("Reviews code for bugs");
    expect(row.querySelector(".agent-open-chevron")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("opens the agent from its row by click, Enter or Space", () => {
    const { onOpen } = mount();
    const row = screen.getByRole("button", { name: "tester" });
    fireEvent.click(row);
    fireEvent.keyDown(row, { key: "Enter" });
    fireEvent.keyDown(row, { key: " " });
    expect(onOpen).toHaveBeenCalledTimes(3);
    expect(onOpen).toHaveBeenCalledWith(GROUP.agents[1]);
    fireEvent.keyDown(row, { key: "a" });
    expect(onOpen).toHaveBeenCalledTimes(3);
  });

  it("keeps and discards an unsaved agent from its row without opening it", () => {
    const { onOpen, onKeep } = mount(SESSION);
    const row = screen.getByRole("button", { name: "migrator" });
    expect(row.querySelector(".mini-tag.ephemeral")?.textContent).toBe("ephemeral");
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep for me" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Discard" }), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onKeep.mock.calls.map((c) => c[1])).toEqual(["project", "personal", "discard"]);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("disables the actions while one runs on that agent", () => {
    mount(SESSION, "migrator");
    for (const label of ["Keep", "Keep for me", "Discard"]) {
      expect((screen.getByRole("button", { name: label }) as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("leaves the actions off an agent that is already saved", () => {
    mount();
    expect(screen.queryByRole("button", { name: "Keep" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
  });
});
