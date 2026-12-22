// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PermissionModeState } from "../../protocol/permissionModeState";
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

describe("ModeChip — the organisation's policy", () => {
  const policy = PermissionModeState.parse({
    mode: "default",
    started_in: "default",
    allowed: ["default", "plan"],
    locked_by: "group",
  });

  it("offers a locked mode faint, saying what locks it, and never picks it", () => {
    const onPickMode = vi.fn();
    const { container } = render(<ModeChip permissionMode="default" onPickMode={onPickMode} policy={policy} />);
    expect(container.querySelector(".composer-mode-lock")).not.toBeNull();
    fireEvent.click(chipOf(container));
    const items = Array.from(container.querySelectorAll('[role="menuitem"]')) as HTMLElement[];
    const byLabel = (l: string) => items.find((i) => i.querySelector(".cmd")?.textContent === l)!;
    const auto = byLabel("Auto");
    expect(auto.getAttribute("aria-disabled")).toBe("true");
    expect(auto.classList.contains("is-locked")).toBe(true);
    expect(auto.querySelector(".desc")?.textContent).toBe("Locked by your group's policy.");
    fireEvent.click(auto);
    expect(onPickMode).not.toHaveBeenCalled();
    // The menu stays open on a locked mode: the person reads why.
    expect(container.querySelector('[role="menu"]')).not.toBeNull();
    fireEvent.click(byLabel("Plan"));
    expect(onPickMode).toHaveBeenCalledWith("plan");
  });

  it("locks nothing when the backend does not say, or allows every mode", () => {
    const { container } = render(<ModeChip permissionMode="default" policy={null} />);
    fireEvent.click(chipOf(container));
    expect(container.querySelectorAll(".is-locked")).toHaveLength(0);
    expect(container.querySelector(".composer-mode-lock")).toBeNull();
    cleanup();
    const open = PermissionModeState.parse({ mode: "default", allowed: null, locked_by: null });
    const r = render(<ModeChip permissionMode="default" policy={open} />);
    fireEvent.click(chipOf(r.container));
    expect(r.container.querySelectorAll(".is-locked")).toHaveLength(0);
  });

  it("says the organisation's settings lock it, and so when no one is named", () => {
    for (const locked_by of ["organisation", null, "someone"]) {
      const s = PermissionModeState.parse({ mode: "default", allowed: ["default"], locked_by });
      const { container } = render(<ModeChip permissionMode="default" policy={s} />);
      fireEvent.click(chipOf(container));
      expect(container.querySelector(".is-locked .desc")?.textContent).toBe("Locked by your organisation's settings.");
      cleanup();
    }
  });

  it("says a refusal under the chip", () => {
    const { container } = render(<ModeChip permissionMode="default" refusal="Auto is not allowed in this group." />);
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe("Auto is not allowed in this group.");
    expect(alert?.className).toBe("composer-mode-refused");
  });
});

describe("PermissionModeState", () => {
  it("reads the answer, keeping only modes it knows", () => {
    const s = PermissionModeState.parse({ mode: "plan", started_in: "nope", allowed: ["plan", "x", "default"], locked_by: 4 });
    expect(s).not.toBeNull();
    expect(s?.startedIn).toBe("plan");
    expect(s?.allowed).toEqual(["plan", "default"]);
    expect(s?.lockedBy).toBeNull();
    expect(PermissionModeState.parse({ mode: "plan", locked_by: "group" })?.lockedBy).toBe("group");
    expect(s?.permits("default")).toBe(true);
    expect(s?.permits("bypassPermissions")).toBe(false);
    expect(PermissionModeState.parse({ mode: "nope" })).toBeNull();
    expect(PermissionModeState.parse(null)).toBeNull();
  });

  it("always permits the mode already on, even if the list leaves it out", () => {
    const s = PermissionModeState.parse({ mode: "dontAsk", allowed: ["default"] });
    expect(s?.permits("dontAsk")).toBe(true);
  });
});
