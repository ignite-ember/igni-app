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

import { setCatShown } from "./catSetting";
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

describe("WelcomeScreen — the cat in place of the mark", () => {
  const draw = (groupMark: string | null) =>
    render(
      <WelcomeScreen groupName="igni" groupMark={groupMark} status={null} onLogin={vi.fn()} onCommand={vi.fn()} />,
    ).container;

  it("leaves the cat its spot, and shows igni's mark where the cat is hidden", () => {
    expect(draw(null).querySelector(".welcome-cat-spot")).not.toBeNull();
    cleanup();
    setCatShown(false);
    const hidden = draw(null);
    setCatShown(true);
    expect(hidden.querySelector(".welcome-mark")).not.toBeNull();
  });

  it("keeps a group's own mark", () => {
    const own = draw("data:image/png;base64,AA==");
    expect(own.querySelector(".welcome-mark img")).not.toBeNull();
    expect(own.querySelector(".welcome-cat-spot")).toBeNull();
  });
});

describe("WelcomeScreen", () => {
  it("draws its commands as the app's cards, in the app's grid", () => {
    renderWelcome();
    const cards = document.querySelectorAll(".welcome-cap");
    expect(cards.length).toBe(8);
    for (const card of cards) expect(card.className).toContain("entity-card");
    expect(document.querySelector(".welcome-caps")?.className).toContain("card-grid");
  });

  it("titles each card with its command, in place of a name", () => {
    renderWelcome();
    const titles = [...document.querySelectorAll(".welcome-cap .entity-card-name")];
    expect(titles.map((t) => t.textContent)).toEqual(COMMANDS);
    // The command itself, in its mono <code>, is the title.
    for (const title of titles) expect(title.querySelector("code")?.textContent).toBe(title.textContent);
  });

  it("says each command once: no chip repeating it, no tile of its first letters", () => {
    renderWelcome();
    expect(document.querySelector(".welcome-cap .hero-chip")).toBeNull();
    expect(document.querySelector(".welcome-cap .entity-card-chips")).toBeNull();
    expect(document.querySelector(".welcome-cap .entity-card-icon")).toBeNull();
    expect(document.querySelector(".welcome-cap .entity-glyph")).toBeNull();
    for (const card of document.querySelectorAll(".welcome-cap")) {
      const command = card.querySelector("code")!.textContent!;
      expect(card.textContent!.split(command).length - 1).toBe(1);
    }
  });

  it("puts the description in the card, its full words on hover", () => {
    renderWelcome();
    const desc = document.querySelector(".welcome-cap .entity-card-desc");
    expect(desc?.textContent).toBe("Dispatch to a specialist — architect, debugger, …");
    expect(desc?.querySelector("[title]")?.getAttribute("title")).toBe(
      "Dispatch to a specialist — architect, debugger, …",
    );
  });

  it("names each card by its visible words, command first", () => {
    renderWelcome();
    expect(
      screen.getByRole("button", { name: "/agents Dispatch to a specialist — architect, debugger, …" }),
    ).toBeTruthy();
    for (const command of COMMANDS) {
      // axe's label-content-name-mismatch: the name starts with what
      // the card shows first, and no aria-label replaces its words.
      const card = screen.getByRole("button", {
        name: new RegExp(`^${command.replace("/", "\\/")} `),
      });
      expect(card.getAttribute("aria-label")).toBeNull();
    }
  });

  it("runs a card's command when it is clicked", () => {
    const onCommand = renderWelcome();
    fireEvent.click(screen.getByRole("button", { name: /^\/agents / }));
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith("/agents");
  });

  it("runs a card's command from the keyboard", () => {
    const onCommand = renderWelcome();
    const card = screen.getByRole("button", { name: /^\/loop / });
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

  it("draws the compact card, so the eight fit on one screen", () => {
    renderWelcome();
    for (const card of document.querySelectorAll(".welcome-cap")) expect(card.className).toContain("is-compact");
    const rule = CSS.match(/\.entity-card\.is-compact \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("padding: var(--space-5) var(--space-7)");
    // The hero's `.welcome p` would otherwise size the description.
    const desc = CSS.match(/\.entity-card\.is-compact \.entity-card-desc \{([^}]*)\}/)?.[1] ?? "";
    expect(desc).toContain("margin: 0");
    expect(desc).toContain("font-size:");
  });

  it("keeps the command in plain type: the stylesheet gives it no accent", () => {
    const rule = CSS.match(/\.welcome-cap code \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("font-family: var(--font-mono)");
    expect(rule).not.toMatch(/accent/);
  });
});
