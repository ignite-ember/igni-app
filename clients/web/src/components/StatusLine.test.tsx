// @vitest-environment jsdom
/**
 * The footer's update notice.
 *
 * Contracts worth pinning:
 *   • It is the shared button kit's quiet secondary, not the old
 *     orange pill — the accent hue is a brand colour, not a state.
 *   • It names its target: "Update igni to v1.0.9", not "Update".
 *   • With no update waiting the row says nothing at all.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { StatusLine } from "./StatusLine";

afterEach(cleanup);

describe("the status line", () => {
  it("says nothing when no update waits", () => {
    const { container } = render(<StatusLine pendingUpdate={null} onShowUpdate={() => {}} />);
    expect(container.querySelector(".statusline")?.innerHTML).toBe("");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers the update as the kit's quiet secondary, naming its target", () => {
    const onShowUpdate = vi.fn();
    const info = { latestVersion: "1.0.9" } as never;
    render(<StatusLine pendingUpdate={info} onShowUpdate={onShowUpdate} />);
    const button = screen.getByRole("button", { name: "Update igni to v1.0.9" });
    expect(button.className).toBe("button button--secondary button--sm");
    expect(button.className).not.toContain("brand-update");
    fireEvent.click(button);
    expect(onShowUpdate).toHaveBeenCalledWith(info);
  });

  it("keeps the row's own class, so it collapses when it is empty", () => {
    const { container } = render(<StatusLine pendingUpdate={null} onShowUpdate={() => {}} />);
    expect(container.querySelector(".statusline")).toBeTruthy();
  });
});
