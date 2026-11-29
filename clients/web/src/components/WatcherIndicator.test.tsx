// @vitest-environment jsdom
/**
 * The watcher's chip in the header.
 *
 * Contracts worth pinning:
 *   • It states a fact, not a label: the count, then what it counts —
 *     "2 running". The screen reader hears the same sentence.
 *   • It is hidden while nothing runs, and it opens the watcher.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { WatcherIndicator } from "./WatcherIndicator";

afterEach(cleanup);

const running = (pid: number) => ({
  pid,
  cmd: "sleep 600",
  elapsed_seconds: 1,
  is_running: true,
  exit_code: null,
});

function fakeClient(processes: unknown[]) {
  const rpc = vi.fn(async (_method: string) => processes);
  return {
    client: {
      connect: () => {},
      rpc,
      onEvent: () => () => {},
      asExtension: () => ({ rpc: async () => null }),
    } as never,
    rpc,
  };
}

describe("the watcher's header chip", () => {
  it("draws nothing while nothing runs", async () => {
    const { client, rpc } = fakeClient([]);
    const { container } = render(<WatcherIndicator client={client} onOpen={() => {}} />);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("list_background_processes"));
    expect(container.innerHTML).toBe("");
  });

  it("states the fact: the count, then what it counts", async () => {
    const onOpen = vi.fn();
    render(<WatcherIndicator client={fakeClient([running(1), running(2)]).client} onOpen={onOpen} />);
    const chip = await screen.findByRole("button", { name: "2 running background processes" });
    expect(chip.className).toBe("chip chip-status chip-watcher");
    expect(chip.querySelector(".chip-status-count")?.textContent).toBe("2");
    expect(chip.querySelector(".chip-label")?.textContent).toBe("running");
    expect(chip.querySelector(".ui-visually-hidden")?.textContent).toBe("background processes");
    expect(chip.getAttribute("title")).toBe("2 background processes running — click to open the watcher");
    fireEvent.click(chip);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("says one process in the singular", async () => {
    render(<WatcherIndicator client={fakeClient([running(1)]).client} onOpen={() => {}} />);
    const chip = await screen.findByRole("button", { name: "1 running background process" });
    expect(chip.querySelector(".ui-visually-hidden")?.textContent).toBe("background process");
    expect(chip.querySelector(".chip-status-count")?.textContent).toBe("1");
  });

  it("keeps the dot out of the name", async () => {
    render(<WatcherIndicator client={fakeClient([running(1)]).client} onOpen={() => {}} />);
    const chip = await screen.findByRole("button", { name: /running/ });
    expect(chip.querySelector(".chip-watcher-dot")?.getAttribute("aria-hidden")).toBe("true");
  });
});
