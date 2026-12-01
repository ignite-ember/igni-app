// @vitest-environment jsdom
/**
 * The copy button.
 *
 * Contracts worth pinning:
 *   • It is the kit's bare icon — no box, no border — named by the
 *     concrete target it copies ("Copy code", "Copy response").
 *   • It copies the text it is given, read at click time, and shows a
 *     tick for a moment, saying "Copied" while it does.
 *   • Its tick's timer dies with it, so nothing runs after it unmounts.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { CopyButton } from "./CopyButton";

afterEach(cleanup);

function stubClipboard() {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  return writeText;
}

describe("the copy button", () => {
  it("is the kit's bare icon, named by the target it copies", () => {
    render(<CopyButton idleLabel="Copy code" text="abc" />);
    const button = screen.getByRole("button", { name: "Copy code" });
    expect(button.className).toBe("button button--icon button--sm");
    expect(button.getAttribute("title")).toBe("Copy code");
    expect(button.querySelector("svg")).toBeTruthy();
  });

  it("keeps a caller's own class for the row it sits in", () => {
    render(<CopyButton className="msg-stats-copy" idleLabel="Copy response" text="abc" />);
    expect(screen.getByRole("button", { name: "Copy response" }).className).toContain("msg-stats-copy");
  });

  it("copies the text it is given, read at click time", async () => {
    const writeText = stubClipboard();
    render(<CopyButton idleLabel="Copy code" text={() => "rendered now"} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("rendered now"));
  });

  it("shows a tick and says Copied for a moment", async () => {
    stubClipboard();
    render(<CopyButton idleLabel="Copy code" text="abc" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    const copied = await screen.findByRole("button", { name: "Copied" });
    expect(copied.getAttribute("title")).toBe("Copied!");
  });

  it("says nothing when the clipboard is blocked", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn(async () => {
          throw new Error("blocked");
        }),
      },
    });
    render(<CopyButton idleLabel="Copy code" text="abc" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Copy code" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
  });
  it("leaves no timer behind when it unmounts while the tick shows", async () => {
    stubClipboard();
    const { unmount } = render(<CopyButton text="x" idleLabel="Copy code" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await screen.findByRole("button", { name: "Copied" });
    const clear = vi.spyOn(window, "clearTimeout");
    unmount();
    expect(clear).toHaveBeenCalled();
    clear.mockRestore();
  });

  it("sets nothing when the copy lands after it has unmounted", async () => {
    let land: () => void = () => {};
    const writeText = vi.fn(() => new Promise<void>((resolve) => { land = resolve; }));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const setTimer = vi.spyOn(window, "setTimeout");
    const { unmount } = render(<CopyButton text="x" idleLabel="Copy code" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    unmount();
    const before = setTimer.mock.calls.length;
    land();
    await Promise.resolve(); await Promise.resolve();
    expect(setTimer.mock.calls.length).toBe(before);
    setTimer.mockRestore();
  });
});
