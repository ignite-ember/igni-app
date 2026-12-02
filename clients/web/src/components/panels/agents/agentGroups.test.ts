/**
 * The grouping: which agents land in which section, the order the sections
 * stack in, and how many each holds.
 */

import { describe, expect, it } from "vitest";

import { AgentGroups } from "./agentGroups";
import type { AgentRow } from "./agentRecord";

const ROWS: AgentRow[] = [
  { name: "reviewer", source_path: "/work/p/.igni/agents/reviewer.md" },
  { name: "tester", source_path: "/work/p/.igni/agents/tester.md" },
  { name: "architect", source_path: "/opt/igni/bundled_agents/architect.md" },
  { name: "migrator", is_ephemeral: true },
  { name: "acme:linter", source_path: "/Users/me/.igni/plugins/acme/agents/linter.md" },
  { name: "scratch", source_path: "/work/p/.igni/agents.local/scratch.md" },
  { name: "nightly", source_path: "/Users/me/.igni/agents/nightly.md" },
];

const names = (group: { agents: AgentRow[] }) => group.agents.map((a) => a.name);

describe("the agents grouped by source", () => {
  it("gives every source a section of its own, in the order they stack", () => {
    const groups = new AgentGroups(ROWS);
    expect(groups.list.map((g) => g.source)).toEqual([
      "session",
      "project",
      "personal",
      "user",
      "plugin",
      "builtin",
    ]);
    expect(groups.list.map((g) => g.label)).toEqual([
      "Unsaved",
      "Project",
      "Personal",
      "User",
      "Plugin",
      "Built-in",
    ]);
  });

  it("puts each agent in the section of the source it comes from", () => {
    const groups = new AgentGroups(ROWS);
    const panel = (source: string) =>
      groups.list.find((g) => g.source === source)?.agents.map((a) => a.name);
    expect(panel("session")).toEqual(["migrator"]);
    expect(panel("project")).toEqual(["reviewer", "tester"]);
    expect(panel("personal")).toEqual(["scratch"]);
    expect(panel("user")).toEqual(["nightly"]);
    expect(panel("plugin")).toEqual(["acme:linter"]);
    expect(panel("builtin")).toEqual(["architect"]);
  });

  it("counts the agents of each section, and them all", () => {
    const groups = new AgentGroups(ROWS);
    expect(groups.list.map((g) => g.count)).toEqual([1, 2, 1, 1, 1, 1]);
    expect(groups.total).toBe(7);
  });

  it("leaves out a source with no agents", () => {
    const groups = new AgentGroups([{ name: "only", source_path: "/opt/igni/bundled_agents/o.md" }]);
    expect(groups.list.map((g) => g.source)).toEqual(["builtin"]);
    expect(groups.total).toBe(1);
  });

  it("keeps the agents of a section in name order", () => {
    const groups = new AgentGroups([
      { name: "zeta", source_path: "/work/p/.igni/agents/z.md" },
      { name: "alpha", source_path: "/work/p/.igni/agents/a.md" },
    ]);
    expect(names(groups.list[0])).toEqual(["alpha", "zeta"]);
  });

  it("orders a section by model instead", () => {
    const groups = new AgentGroups(
      [
        { name: "b", model: "sonnet", source_path: "/work/p/.igni/agents/b.md" },
        { name: "a", model: "opus", source_path: "/work/p/.igni/agents/a.md" },
      ],
      "",
      "model",
    );
    expect(names(groups.list[0])).toEqual(["a", "b"]);
  });

  it("searches names, descriptions and the name of the section", () => {
    expect(names(new AgentGroups(ROWS, "REVIEW").list[0])).toEqual(["reviewer"]);
    expect(new AgentGroups(ROWS, "plugin").total).toBe(1);
    expect(new AgentGroups(ROWS, "nothing like this").total).toBe(0);
    expect(new AgentGroups(ROWS, "nothing like this").list).toEqual([]);
  });

  it("searches a description as well as a name", () => {
    const groups = new AgentGroups([{ name: "a", description: "Moves the schema" }]);
    expect(new AgentGroups([{ name: "a", description: "Moves the schema" }], "SCHEMA").total).toBe(1);
    expect(groups.total).toBe(1);
  });

  it("keeps the sections of the agents that survive a search", () => {
    const groups = new AgentGroups(ROWS, "migrator");
    expect(groups.list.map((g) => g.source)).toEqual(["session"]);
    expect(groups.total).toBe(1);
  });
});
