// @vitest-environment jsdom
/**
 * The small transcript cards, as v1.0.7 showed them.
 *
 * Contracts worth pinning:
 *   • A loop pass is the "↻ LOOP" badge with its prompt in view; only
 *     the full wrapped prompt waits behind "show prompt".
 *   • A compaction shows its summary from the start.
 *   • A `!shell` command shows its output from the start: running,
 *     failed or done. Its row still folds it away.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { CompactCard, LoopIterationCard, ShellBlock } from "./TranscriptCards";

afterEach(cleanup);

describe("a loop pass", () => {
  const item = { kind: "loop", id: 1, index: 1, total: null, body: "check the build", raw: "WRAPPED check the build" } as const;

  it("wears the loop badge and shows its prompt without a click", () => {
    const { container } = render(<LoopIterationCard item={item} />);
    expect(screen.getByLabelText("Loop iteration").textContent).toBe("↻Loop");
    expect(container.querySelector(".loop-iteration-body")?.textContent).toBe("/loop check the build");
    expect(container.querySelector(".loop-iteration-body")?.closest("[hidden]")).toBeNull();
    expect(container.querySelector(".loop-iteration-raw")).toBeNull();
  });

  it("shows and hides the full wrapped prompt from its toggle", () => {
    const { container } = render(<LoopIterationCard item={item} />);
    fireEvent.click(screen.getByRole("button", { name: /show prompt/ }));
    expect(container.querySelector(".loop-iteration-raw")?.textContent).toBe("WRAPPED check the build");
    fireEvent.click(screen.getByRole("button", { name: /hide prompt/ }));
    expect(container.querySelector(".loop-iteration-raw")).toBeNull();
  });
});

describe("a compaction", () => {
  it("shows its summary from the start, and folds it from the row", () => {
    const { container } = render(
      <CompactCard item={{ kind: "compact", id: 1, status: "40k → 6k", summary: "We fixed the webhook." }} />,
    );
    const body = container.querySelector(".compact-card-body") as HTMLElement;
    expect(body.hidden).toBe(false);
    expect(body.textContent).toContain("We fixed the webhook.");
    const row = screen.getByRole("button", { name: /Context compacted/ });
    expect(row.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(row);
    expect(body.hidden).toBe(true);
  });
});

describe("a !shell command", () => {
  const shell = (exitCode: number | null, output = "out") =>
    ({ kind: "shell", id: 1, command: "ls", output, exitCode }) as const;

  it.each([
    ["running", null],
    ["failed", 2],
    ["done", 0],
  ] as const)("shows its output while %s", (_label, code) => {
    const { container } = render(<ShellBlock item={shell(code)} />);
    const body = container.querySelector(".xcard-body") as HTMLElement;
    expect(body.hidden).toBe(false);
    expect(body.textContent).toBe("out");
  });

  it("says it is running before any output, and folds from its row", () => {
    const { container } = render(<ShellBlock item={shell(null, "")} />);
    expect(container.querySelector(".xcard-output")?.textContent).toBe("(running…)");
    fireEvent.click(screen.getByRole("button", { name: /ls/ }));
    expect((container.querySelector(".xcard-body") as HTMLElement).hidden).toBe(true);
  });
});
