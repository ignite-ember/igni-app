// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ModeChip } from "./ModeChip";

afterEach(() => cleanup());

function chipOf(container: HTMLElement): HTMLButtonElement {
  return container.querySelector(".composer-mode") as HTMLButtonElement;
}

describe("ModeChip", () => {
  it("marks unchecked mode loudly while it is on", () => {
    const { container } = render(<ModeChip permissionMode="unchecked" />);
    const chip = chipOf(container);
    expect(chip.textContent).toContain("Unchecked");
    expect(chip.classList.contains("is-danger")).toBe(true);
    expect(container.querySelector(".composer-mode-dot")).not.toBeNull();
    expect(chip.getAttribute("title")).toMatch(/no checks at all/i);
  });

  it("is quiet in every other mode", () => {
    const { container } = render(<ModeChip permissionMode="bypassPermissions" />);
    expect(chipOf(container).classList.contains("is-danger")).toBe(false);
    expect(container.querySelector(".composer-mode-dot")).toBeNull();
  });

  it("offers unchecked in the picker, marked, and picks it", () => {
    const onPickMode = vi.fn();
    const { container } = render(<ModeChip permissionMode="default" onPickMode={onPickMode} />);
    fireEvent.click(chipOf(container));
    const items = Array.from(container.querySelectorAll('[role="menuitem"]'));
    const unchecked = items.find((i) => i.querySelector(".cmd")?.textContent === "Unchecked") as HTMLElement;
    expect(unchecked.classList.contains("is-danger")).toBe(true);
    expect(items.filter((i) => i.classList.contains("is-danger"))).toHaveLength(1);
    fireEvent.click(unchecked);
    expect(onPickMode).toHaveBeenCalledWith("unchecked");
  });
});
