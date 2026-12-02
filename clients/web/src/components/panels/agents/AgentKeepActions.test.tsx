// @vitest-environment jsdom
/** An unsaved agent's card says Keep, Keep for me and Discard in words, and each picks its choice. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { AgentKeepActions } from "./AgentKeepActions";

afterEach(cleanup);

describe("AgentKeepActions on a card", () => {
  it("shows the three choices as labelled buttons", () => {
    render(<AgentKeepActions variant="card" busy={false} onPick={() => {}} />);
    const words = screen.getAllByRole("button").map((b) => b.textContent);
    expect(words).toEqual(["Keep", "Keep for me", "Discard"]);
    expect(screen.getByRole("button", { name: "Discard" }).className).toContain("card-button--danger");
  });

  it("picks the choice that was clicked", () => {
    const onPick = vi.fn();
    render(<AgentKeepActions variant="card" busy={false} onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: "Keep for me" }));
    expect(onPick).toHaveBeenCalledWith("personal");
  });

  it("is disabled while busy", () => {
    render(<AgentKeepActions variant="card" busy onPick={() => {}} />);
    for (const b of screen.getAllByRole("button")) expect((b as HTMLButtonElement).disabled).toBe(true);
  });
});
