// @vitest-environment jsdom
/**
 * The welcome screen's command tiles: the v1.0.7 compact tiles (the
 * command over a one-line description), with the hint line under them,
 * reachable by keyboard.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as path from "node:path";

import { WelcomeScreen } from "./WelcomeScreen";

const CSS = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../theme.css"),
  "utf8",
);

const COMMANDS = [
  "/agents",
  "/skills",
  "/workflows",
  "/schedule",
  "/loop",
  "/mcp",
  "/plugins",
  "/extensions",
];

afterEach(cleanup);

function renderWelcome(onCommand = vi.fn(), modelConfigured = true) {
  render(
    <WelcomeScreen
      groupName="igni"
      groupMark={null}
      status={{ model_configured: modelConfigured, cloud_email: "me@example.com" } as never}
      onLogin={vi.fn()}
      onCommand={onCommand}
    />,
  );
  return onCommand;
}

describe("WelcomeScreen", () => {
  it("draws its commands as the v1.0.7 compact tiles, four across", () => {
    renderWelcome();
    const tiles = document.querySelectorAll(".welcome-cap");
    expect(tiles.length).toBe(8);
    for (const tile of tiles) {
      expect(tile.tagName).toBe("BUTTON");
      expect(tile.className).toBe("welcome-cap");
    }
    const grid = CSS.match(/\.welcome-caps \{([^}]*)\}/)?.[1] ?? "";
    expect(grid).toMatch(/grid-template-columns:\s*repeat\(4, 1fr\)/);
  });

  it("says each command once, over its description", () => {
    renderWelcome();
    const tile = document.querySelector(".welcome-cap")!;
    expect([...tile.children].map((c) => c.tagName)).toEqual(["CODE", "SPAN"]);
    expect(tile.textContent).toBe("/agentsDispatch to a specialist — architect, debugger, …");
    const codes = [...document.querySelectorAll(".welcome-cap code")];
    expect(codes.map((c) => c.textContent)).toEqual(COMMANDS);
  });

  it("keeps the hint line under the tiles", () => {
    renderWelcome();
    expect(document.querySelector(".welcome-caps + .welcome-hint")?.textContent).toContain("Enter to send");
  });

  it("names each card after the command it runs, in its own words", () => {
    renderWelcome();
    for (const command of COMMANDS) {
      const card = screen.getByRole("button", {
        name: new RegExp(command.replace("/", "\\/")),
      });
      // No aria-label: an `aria-label` that left the card's visible
      // words out failed axe's label-content-name-mismatch.
      expect(card.getAttribute("aria-label")).toBeNull();
      expect(card.textContent).toContain(command);
    }
  });

  it("runs a card's command when it is clicked", () => {
    const onCommand = renderWelcome();
    fireEvent.click(screen.getByRole("button", { name: /\/agents/ }));
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith("/agents");
  });

  it("offers its commands as buttons, so a signed-in welcome still has something to focus", () => {
    // Signed in with no model: the first-run block offers no sign-in
    // button (R639), so the cards are all a keyboard can reach, and
    // axe fails a scrollable region with nothing focusable (R683).
    const onCommand = renderWelcome(vi.fn(), false);
    const buttons = screen.getAllByRole("button");
    expect(buttons.length).toBe(8);
    fireEvent.click(buttons[0]);
    expect(onCommand).toHaveBeenCalledTimes(1);
  });

  it("draws the command in igni orange, as in v1.0.7", () => {
    const rule = CSS.match(/\.welcome-cap code \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toMatch(/color:\s*var\(--accent-orange-text/);
  });
});
