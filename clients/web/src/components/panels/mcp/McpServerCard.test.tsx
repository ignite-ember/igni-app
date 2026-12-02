// @vitest-environment jsdom
/**
 * The MCP card's quick action, as in v1.0.7: a labelled Disconnect /
 * Connect, and a red Approve for a server waiting for approval. Each
 * acts without opening the server's page.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { McpApproval } from "./mcpApproval";
import { McpServer } from "./mcpServer";
import { McpServerCard } from "./McpServerCard";
import { McpServerState } from "./mcpServerState";

afterEach(cleanup);

function renderCard(raw: Record<string, unknown>, approval?: McpApproval) {
  const handlers = { onOpen: vi.fn(), onToggle: vi.fn(), onApprove: vi.fn() };
  const state = new McpServerState(McpServer.parse({ name: "gh", ...raw }), approval);
  render(<McpServerCard state={state} busy={false} {...handlers} />);
  return handlers;
}

describe("the MCP card's action", () => {
  it("says Disconnect on a connected server, and disconnects it", () => {
    const h = renderCard({ connected: true });
    const btn = screen.getByRole("button", { name: "Disconnect gh" });
    expect(btn.textContent).toBe("Disconnect");
    expect(btn.className).toContain("card-button--default");
    fireEvent.click(btn);
    expect(h.onToggle).toHaveBeenCalledTimes(1);
    expect(h.onOpen).not.toHaveBeenCalled();
  });

  it("says Connect on a server that is off, and connects it", () => {
    const h = renderCard({ connected: false });
    const btn = screen.getByRole("button", { name: "Connect gh" });
    expect(btn.textContent).toBe("Connect");
    fireEvent.click(btn);
    expect(h.onToggle).toHaveBeenCalledTimes(1);
  });

  it("offers the red Approve to a server waiting for approval", () => {
    const h = renderCard({ connected: false, error: "not approved" }, new McpApproval("gh", "project", "/r/.mcp.json", false));
    const btn = screen.getByRole("button", { name: "Approve gh" });
    expect(btn.textContent).toBe("Approve");
    expect(btn.className).toContain("card-button--approve");
    fireEvent.click(btn);
    expect(h.onApprove).toHaveBeenCalledTimes(1);
    expect(h.onToggle).not.toHaveBeenCalled();
  });
});
