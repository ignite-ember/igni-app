// @vitest-environment jsdom
/**
 * The welcome screen's command cards: the app's own card, in the app's
 * grid, and reachable by keyboard.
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
  it("draws its commands as the app's cards, in the app's grid", () => {
    renderWelcome();
    const cards = document.querySelectorAll(".welcome-cap");
    expect(cards.length).toBe(8);
    for (const card of cards) expect(card.className).toContain("entity-card");
    expect(document.querySelector(".welcome-caps")?.className).toContain("card-grid");
  });

  it("puts the command in the card's chip row", () => {
    renderWelcome();
    const codes = [...document.querySelectorAll(".welcome-cap code")];
    expect(codes.map((c) => c.textContent)).toEqual(COMMANDS);
    for (const code of codes) expect(code.closest(".hero-chip")).toBeTruthy();
  });

  it("puts the description in the card", () => {
    renderWelcome();
    const desc = document.querySelector(".welcome-cap .entity-card-desc");
    expect(desc?.textContent).toBe("Dispatch to a specialist — architect, debugger, …");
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

  it("runs a card's command from the keyboard", () => {
    const onCommand = renderWelcome();
    const card = screen.getByRole("button", { name: /\/loop/ });
    fireEvent.keyDown(card, { key: "Enter" });
    expect(onCommand).toHaveBeenCalledWith("/loop");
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

  it("keeps the command in plain type: the stylesheet gives it no accent", () => {
    const rule = CSS.match(/\.welcome-cap code \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("font-family: var(--font-mono)");
    expect(rule).not.toMatch(/accent/);
  });
});
