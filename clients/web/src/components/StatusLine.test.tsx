// @vitest-environment jsdom
/**
 * The footer's update notice.
 *
 * Contracts worth pinning:
 *   • It is the v1.0.7 orange pill (``.brand-update``).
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

  it("offers the update as the orange pill, naming its target", () => {
    const onShowUpdate = vi.fn();
    const info = { latestVersion: "1.0.9" } as never;
    render(<StatusLine pendingUpdate={info} onShowUpdate={onShowUpdate} />);
    const button = screen.getByRole("button", { name: "Update igni to v1.0.9" });
    expect(button.className).toBe("brand-update");
    fireEvent.click(button);
    expect(onShowUpdate).toHaveBeenCalledWith(info);
  });

  it("keeps the row's own class, so it collapses when it is empty", () => {
    const { container } = render(<StatusLine pendingUpdate={null} onShowUpdate={() => {}} />);
    expect(container.querySelector(".statusline")).toBeTruthy();
  });
});
