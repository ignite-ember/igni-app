// @vitest-environment jsdom
/**
 * The account chip's group line: asked again until the backend answers,
 * and the group igni server named on the cloud when the VM has no pack.
 */

import { act, cleanup, render, screen } from "@testing-library/react";
import { useMemo } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AccountMenu } from "./AccountMenu";
import { GROUP_RETRY_MS, useGroupBadge, type GroupPolicy } from "./GroupIndicator";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const DEFAULT: GroupPolicy = {
  group_id: "g-1",
  group_name: "Default",
  fetched_at: "2026-12-03T14:29:22Z",
  entry_count: 21,
  default_model: null,
};
const NONE: GroupPolicy = { group_id: null, group_name: null, fetched_at: null, entry_count: 0, default_model: null };

function Chip({ rpc, refreshKey = "" }: { rpc: () => Promise<unknown>; refreshKey?: string }) {
  const client = useMemo(() => ({ rpc: rpc as never }), [rpc]);
  const group = useGroupBadge(client, refreshKey);
  return (
    <AccountMenu
      status={{ cloud_email: "ada@acme.example", cloud_connected: true } as never}
      auth="signed-in"
      client={{ rpc: vi.fn(async () => ({})) as never }}
      group={group}
      onLogIn={() => {}}
      onLogOut={() => {}}
    />
  );
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("the account chip's group", () => {
  it("asks again soon when the first ask found no socket open", async () => {
    vi.useFakeTimers();
    const rpc = vi.fn().mockRejectedValueOnce(new Error("not connected to backend")).mockResolvedValue(DEFAULT);
    render(<Chip rpc={rpc} />);
    await flush();
    expect(screen.getByText("No group")).toBeTruthy();
    await flush(GROUP_RETRY_MS);
    expect(screen.getByText("Default")).toBeTruthy();
  });

  it("keeps the group it knew when a later ask fails", async () => {
    vi.useFakeTimers();
    const rpc = vi.fn().mockResolvedValueOnce(DEFAULT).mockRejectedValue(new Error("not connected to backend"));
    const { rerender } = render(<Chip rpc={rpc} refreshKey="a" />);
    await flush();
    rerender(<Chip rpc={rpc} refreshKey="b" />);
    await flush();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Default")).toBeTruthy();
  });

  it("asks at once when the backend's status changes", async () => {
    vi.useFakeTimers();
    const rpc = vi.fn().mockResolvedValueOnce(NONE).mockResolvedValue(DEFAULT);
    const { rerender } = render(<Chip rpc={rpc} refreshKey="" />);
    await flush();
    expect(screen.getByText("No group")).toBeTruthy();
    rerender(<Chip rpc={rpc} refreshKey="status" />);
    await flush();
    expect(screen.getByText("Default")).toBeTruthy();
  });

  it("names the group igni server named on the cloud when the VM applied no pack", async () => {
    vi.useFakeTimers();
    render(<Chip rpc={vi.fn().mockResolvedValue(NONE)} />);
    await flush();
    act(() => {
      window.dispatchEvent(
        new CustomEvent("igni-host", {
          detail: { type: "igni:backend-state", payload: { side: "cloud", state: "cloud_ready", group_name: "Default" } },
        }),
      );
    });
    expect(screen.getByText("Default")).toBeTruthy();
  });
});
