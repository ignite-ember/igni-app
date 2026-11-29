// @vitest-environment jsdom
/**
 * The rows inside an opened MCP server: a tool, a resource, a prompt.
 *
 * Contracts worth pinning:
 *   • A tool is a row of the detail-facts grid — the name in the label
 *     column, the description in the value column — and not a card of
 *     its own with an accent-tinted tile and a hand-drawn glyph.
 *   • The switch is a switch (`role="switch"`, `aria-checked`) and it
 *     names the tool it acts on, in both directions.
 *   • A hidden tool says so quietly, and the row keeps the data it
 *     had: the name, the description, the server it came from.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as path from "node:path";

import { McpPrompt, McpResource } from "./mcpServer";
import { PromptRow, ResourceRow, ToolRow } from "./McpRows";

afterEach(cleanup);

const CSS = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../theme.css"),
  "utf8",
);

function tool(props: Partial<Parameters<typeof ToolRow>[0]> = {}) {
  const onToggle = props.onToggle ?? vi.fn();
  const { container } = render(
    <ToolRow
      name="mcp_github_create_issue"
      server="github"
      description="Open an issue in a repository."
      disabled={false}
      onToggle={onToggle}
      {...props}
    />,
  );
  return { container, onToggle };
}

describe("a tool row", () => {
  it("is a row of the detail-facts grid: the name, then what it says", () => {
    const { container } = tool();
    const facts = container.querySelector(".detail-facts")!;
    expect(facts).toBeTruthy();
    expect(facts.querySelector("dt")?.textContent).toBe("create_issue");
    expect(facts.querySelector("dd")?.textContent).toBe("Open an issue in a repository.");
  });

  it("draws the icon in the app's neutral tile, not an accent-tinted one", () => {
    const { container } = tool();
    expect(container.querySelector(".entity-glyph")).toBeTruthy();
    expect(container.querySelector(".entity-glyph svg")).toBeTruthy();
    expect(container.querySelector(".mcp-tool-icon")).toBeNull();
  });

  it("switches a visible tool off, by name", () => {
    const { onToggle } = tool();
    const sw = screen.getByRole("switch", { name: "Hide create_issue from the agent" });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(sw.className).toBe("ui-switch");
    fireEvent.click(sw);
    expect(onToggle).toHaveBeenCalledWith(false);
  });

  it("switches a hidden tool on, by name", () => {
    const { onToggle } = tool({ disabled: true });
    const sw = screen.getByRole("switch", { name: "Show create_issue to the agent" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(sw);
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it("says so quietly when the tool is hidden, and keeps its name", () => {
    const { container } = tool({ disabled: true });
    const chip = screen.getByText("off");
    expect(chip.className).toBe("hero-chip");
    expect(container.querySelector(".mcp-tool-tag")).toBeNull();
    expect(container.querySelector("dt")?.textContent).toContain("create_issue");
  });

  it("repeats another server's prefix, but not its own", () => {
    const { container } = tool();
    expect(container.querySelector(".mcp-tool-prefix")).toBeNull();
    const other = tool({ name: "jira__create_issue" });
    expect(other.container.querySelector(".mcp-tool-prefix")?.textContent).toBe("jira");
  });

  it("does not let the switch's click reach the row", () => {
    const seen: string[] = [];
    const { container } = render(
      <div onClick={() => seen.push("row")}>
        <ToolRow
          name="read_file"
          server="github"
          description="Read a file."
          disabled={false}
          onToggle={() => {}}
        />
      </div>,
    );
    fireEvent.click(container.querySelector(".ui-switch")!);
    expect(seen).toEqual([]);
  });
});

describe("a resource row", () => {
  it("names the resource and says what it is", () => {
    const { container } = render(
      <ResourceRow
        resource={new McpResource("repo://acme/web", "acme/web", "A file", "text/plain")}
      />,
    );
    expect(container.querySelector("dt")?.textContent).toBe("acme/web");
    expect(container.querySelector("dd")?.textContent).toContain("A file");
    expect(container.querySelector(".mcp-tool-meta")).toBeTruthy();
    expect(container.querySelector(".entity-glyph svg")).toBeTruthy();
  });
});

describe("a prompt row", () => {
  it("names the prompt and lists its arguments", () => {
    const { container } = render(
      <PromptRow prompt={new McpPrompt("triage", "Triage an issue", ["issue", "label"])} />,
    );
    expect(container.querySelector("dt")?.textContent).toContain("triage");
    expect(container.querySelector(".mcp-tool-args")?.textContent).toBe("(issue, label)");
    expect(container.querySelector("dd")?.textContent).toContain("Triage an issue");
    expect(container.querySelector(".entity-glyph svg")).toBeTruthy();
  });
});

describe("the stylesheet", () => {
  it("has no tool card, no accent-tinted tile and no bespoke switch left", () => {
    expect(CSS).not.toMatch(/\.mcp-tool-icon\s*\{/);
    expect(CSS).not.toMatch(/\.mcp-tool-switch\s*\{/);
    expect(CSS).not.toMatch(/\.mcp-tool-tag\s*\{/);
    expect(CSS).not.toMatch(/ctx-key/);
  });

  it("draws the tool row as a plain row, not a card", () => {
    const row = CSS.match(/\.mcp-tool-row\s*\{([^}]*)\}/)![1];
    expect(row).not.toMatch(/background:/);
    expect(row).not.toMatch(/border-radius:/);
  });
});
