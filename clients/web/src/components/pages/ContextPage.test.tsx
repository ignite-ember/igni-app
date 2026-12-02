// @vitest-environment jsdom
/**
 * The context page: the reading, a round refresh icon in the header
 * that reads it again, the breakdown in the page's own detail rows,
 * and Compact.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as path from "node:path";

import { ContextPage } from "./ContextPage";

afterEach(cleanup);

const CSS = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "../../theme.css"),
  "utf8",
);

function page(answer: () => unknown) {
  const rpc = vi.fn(async () => answer());
  const onCompact = vi.fn();
  render(<ContextPage client={{ rpc } as never} maxContext={10_000} onCompact={onCompact} onClose={() => {}} />);
  return { rpc, onCompact };
}

describe("the context page", () => {
  it("shows the total and its share of the window", async () => {
    page(() => ({ total: 1000, runs: 750, floor: 250 }));
    expect(await screen.findByText("1,000")).toBeTruthy();
    expect(screen.getByText("10.0% of a 10,000 window")).toBeTruthy();
  });

  it("reads the context again from the refresh icon", async () => {
    const { rpc } = page(() => ({ total: 1000, runs: 750, floor: 250 }));
    await screen.findByText("1,000");
    const refresh = screen.getByRole("button", { name: "Refresh" });
    expect(refresh.className).toContain("button--icon");
    fireEvent.click(refresh);
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
  });

  it("says why when the reading fails", async () => {
    page(() => {
      throw new Error("offline");
    });
    expect(await screen.findByText(/Could not read the context: Error: offline/)).toBeTruthy();
  });

  it("compacts from its button", async () => {
    const { onCompact } = page(() => ({ total: 10, runs: 5, floor: 5 }));
    fireEvent.click(await screen.findByRole("button", { name: "Compact the conversation" }));
    expect(onCompact).toHaveBeenCalled();
  });

  it("breaks the split down in the page's own detail rows", async () => {
    page(() => ({ total: 1000, runs: 750, floor: 250 }));
    await screen.findByText("1,000");
    const section = screen.getByRole("region", { name: "Breakdown" });
    const rows = section.querySelectorAll(".detail-facts > .detail-fact");
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector("dt")?.textContent).toBe("Conversation");
    expect(rows[0].querySelector("dd")?.textContent).toBe("750 · 75.0%");
    expect(rows[1].querySelector("dt")?.textContent).toBe("Floor");
    expect(rows[1].querySelector("dd")?.textContent).toBe("250 · 25.0%");
    // The legacy strip and its colour swatches are gone: the bar
    // above already carries the split.
    expect(document.querySelector(".row")).toBeNull();
    expect(document.querySelector(".ctx-key")).toBeNull();
  });

  it("still names both shares of the bar", async () => {
    page(() => ({ total: 1000, runs: 750, floor: 250 }));
    await screen.findByText("1,000");
    const bar = document.querySelector(".ctx-bar")!;
    expect(bar.getAttribute("role")).toBe("img");
    expect(bar.getAttribute("aria-label")).toBe("Conversation 75%, floor 25%");
  });
});

describe("the context page's stylesheet", () => {
  it("draws the conversation's share in igni orange, as in v1.0.7", () => {
    const runs = CSS.match(/\.ctx-bar-runs\s*\{([^}]*)\}/)![1];
    expect(runs).toMatch(/background:\s*var\(--accent(?:,\s*[^)]*)?\)/);
    expect(runs).not.toMatch(/accent-blue/);
  });

  it("fills Compact with igni orange, on this page only", () => {
    const own = CSS.match(/\.button\.button--primary\.ctx-compact\s*\{([^}]*)\}/)![1];
    expect(own).toMatch(/background:\s*var\(--accent(?:,\s*[^)]*)?\)/);
    const primary = CSS.match(/\n\.button\.button--primary\s*\{([^}]*)\}/)![1];
    expect(primary).toMatch(/background:\s*var\(--fg/);
  });

  it("has no legacy row strip left", () => {
    expect(CSS).not.toMatch(/page-body\) \.row/);
    expect(CSS).not.toMatch(/\.ctx-rows\s*\{/);
  });
});
