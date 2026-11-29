// @vitest-environment jsdom
/**
 * The live team run draws the card the chat draws: the specialists
 * running at once, one of them failing while the others go on, and the
 * summary when the run is over.
 */

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LiveTeamRun } from "./LiveTeamRun";

/** The team card's per-agent forms. */
function agentRows(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(".orch-agent-form")];
}

/** The name on one of the forms. */
function nameOf(form: HTMLElement): string {
  return form.querySelector(".activity-group-label")?.textContent ?? "";
}

/** The team card's header totals. */
function totals(container: HTMLElement): string {
  return container.querySelector(".orch-totals")?.textContent ?? "";
}

describe("the sub-agent demo", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("shows the specialists running at once", () => {
    const { container } = render(<LiveTeamRun />);
    act(() => {
      vi.advanceTimersByTime(2500);
    });

    const rows = agentRows(container);
    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.classList.contains("status-running"))).toBe(true);
    expect(rows.map(nameOf)).toEqual(["secrets", "perms", "deps", "reviewer"]);
    // Each form is live, the way a single agent's turn is: the one
    // already on a tool shows that tool's step.
    expect(rows[0].querySelector(".activity-live-dot")).not.toBeNull();
    expect(rows[0].querySelector(".activity-tool-name")?.textContent).toBe("rg");
    expect(totals(container)).toContain("4 agents");
    expect(totals(container)).toContain("4 running");
    expect(container.querySelector(".orchestrate-spinner")).not.toBeNull();
  });

  it("shows one specialist failing while the others go on", () => {
    const { container } = render(<LiveTeamRun />);
    act(() => {
      vi.advanceTimersByTime(11000);
    });

    const rows = agentRows(container);
    const failed = rows.filter((row) => row.classList.contains("status-error"));
    expect(failed).toHaveLength(1);
    expect(nameOf(failed[0])).toBe("reviewer");
    // The failure reads the way a single agent's does: a failed step
    // and the red failure chip.
    expect(failed[0].querySelector(".activity-step.state-failed")).not.toBeNull();
    expect(failed[0].querySelector(".activity-chip.activity-failed")).not.toBeNull();
    expect(rows.filter((row) => row.classList.contains("status-running")).length).toBeGreaterThan(0);
    expect(totals(container)).toContain("running");
  });

  it("shows the summary when the run is over", () => {
    const { container } = render(<LiveTeamRun />);
    act(() => {
      vi.advanceTimersByTime(14000);
    });

    const rows = agentRows(container);
    expect(rows.filter((row) => row.classList.contains("status-running"))).toHaveLength(0);
    expect(rows.filter((row) => row.classList.contains("status-done"))).toHaveLength(3);
    expect(rows.filter((row) => row.classList.contains("status-error"))).toHaveLength(1);
    // Every form is settled: none of them is live any more.
    expect(container.querySelector(".activity-live-dot")).toBeNull();
    expect(totals(container)).toContain("4 agents");
    expect(totals(container)).toContain("9 tools");
    expect(totals(container)).toContain("↓ 22.9k");
    expect(container.querySelector(".orchestrate-spinner")).toBeNull();
    expect(container.textContent).toContain("Three specialists reported");
  });

  it("pauses and replays on the controls", () => {
    const { container } = render(<LiveTeamRun />);
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(agentRows(container)).toHaveLength(4);

    act(() => {
      container.querySelector<HTMLButtonElement>(".demo-controls button")?.click();
    });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    // Paused: no specialist came or went.
    expect(agentRows(container)).toHaveLength(4);
    expect(container.querySelector(".demo-controls button")?.textContent).toBe("Play");

    act(() => {
      container.querySelector<HTMLButtonElement>(".demo-controls button")?.click();
    });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(container.querySelector(".demo-controls button")?.textContent).toBe("Pause");
  });
});
