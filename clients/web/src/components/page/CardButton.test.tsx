// @vitest-environment jsdom
/** A card's labelled action shows its word, does its thing and never opens the card. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { CardButton } from "./CardButton";
import { EntityCard } from "./EntityCard";

afterEach(cleanup);

describe("CardButton", () => {
  it("shows its word, acts, and never opens the card", () => {
    const onOpen = vi.fn();
    const onClick = vi.fn();
    render(
      <EntityCard
        name="x"
        label="Open x"
        onOpen={onOpen}
        action={<CardButton label="Run /x" onClick={onClick}>Run</CardButton>}
      />,
    );
    const btn = screen.getByRole("button", { name: "Run /x" });
    expect(btn.textContent).toBe("Run");
    expect(btn.className).toContain("card-button card-button--default");
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("wears its tone, and does nothing while disabled", () => {
    const onClick = vi.fn();
    render(
      <CardButton label="Kill" tone="danger" disabled onClick={onClick}>
        Kill
      </CardButton>,
    );
    const btn = screen.getByRole("button", { name: "Kill" });
    expect(btn.className).toContain("card-button--danger");
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });
});
