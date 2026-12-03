// @vitest-environment jsdom
/**
 * The files dock follows the project: a folder made in the terminal, a file
 * the agent wrote, an upload or a deletion reaches the tree when igni pushes
 * ``files_changed`` — fetched again, quietly, a burst gathered into one call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

import type { IgniClient } from "../../../protocol/client";
import type { ServerMessage } from "../../../protocol/messages";
import { FILE_INDEX_LIMIT, REFETCH_DEBOUNCE_MS, useProjectFiles } from "./useProjectFiles";

interface Answer {
  matches: string[];
  total: number;
  directories?: string[];
}

class FakeIgni {
  answer: Answer = { matches: ["README.md"], total: 1 };
  calls: Record<string, unknown>[] = [];
  listeners = new Set<(m: ServerMessage) => void>();

  readonly client: IgniClient = this.build();

  private build(): IgniClient {
    return {
      rpc: async (_method: string, args: Record<string, unknown>) => {
        this.calls.push(args);
        return this.answer;
      },
      onEvent: (fn: (m: ServerMessage) => void) => {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
      },
    } as unknown as IgniClient;
  }

  push(channel: string): void {
    const m = { type: "push_notification", channel, payload: {} } as unknown as ServerMessage;
    for (const fn of this.listeners) fn(m);
  }
}

async function settle(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useProjectFiles", () => {
  it("fetches the whole index when connected", async () => {
    const igni = new FakeIgni();
    const { result } = renderHook(() => useProjectFiles(igni.client, true));
    await settle();

    expect(igni.calls).toEqual([{ query: "", limit: FILE_INDEX_LIMIT }]);
    expect(result.current.paths).toEqual(["README.md"]);
    expect(result.current.folders).toEqual([]);
  });

  it("a folder made in the terminal shows once igni pushes files_changed", async () => {
    const igni = new FakeIgni();
    const { result } = renderHook(() => useProjectFiles(igni.client, true));
    await settle();

    igni.answer = { matches: ["README.md"], total: 1, directories: ["made"] };
    act(() => igni.push("files_changed"));
    await settle(REFETCH_DEBOUNCE_MS);

    expect(result.current.folders).toEqual(["made"]);
    expect(igni.calls).toHaveLength(2);
  });

  it("a deleted file leaves the tree on the push", async () => {
    const igni = new FakeIgni();
    igni.answer = { matches: ["README.md", "gone.txt"], total: 2 };
    const { result } = renderHook(() => useProjectFiles(igni.client, true));
    await settle();

    igni.answer = { matches: ["README.md"], total: 1 };
    act(() => igni.push("files_changed"));
    await settle(REFETCH_DEBOUNCE_MS);

    expect(result.current.paths).toEqual(["README.md"]);
  });

  it("a burst of pushes is one fetch, and the refetch never shows loading", async () => {
    const igni = new FakeIgni();
    const { result } = renderHook(() => useProjectFiles(igni.client, true));
    await settle();

    const seen: boolean[] = [];
    act(() => {
      for (let i = 0; i < 5; i++) igni.push("files_changed");
    });
    seen.push(result.current.loading);
    await settle(REFETCH_DEBOUNCE_MS);
    seen.push(result.current.loading);

    expect(igni.calls).toHaveLength(2);
    expect(seen).toEqual([false, false]);
  });

  it("another push channel fetches nothing", async () => {
    const igni = new FakeIgni();
    renderHook(() => useProjectFiles(igni.client, true));
    await settle();

    act(() => igni.push("file_edited"));
    await settle(REFETCH_DEBOUNCE_MS);

    expect(igni.calls).toHaveLength(1);
  });

  it("coming back to the window fetches again", async () => {
    const igni = new FakeIgni();
    renderHook(() => useProjectFiles(igni.client, true));
    await settle();

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await settle(REFETCH_DEBOUNCE_MS);

    expect(igni.calls).toHaveLength(2);
  });

  it("disconnected, it neither fetches nor listens", async () => {
    const igni = new FakeIgni();
    renderHook(() => useProjectFiles(igni.client, false));
    await settle();

    act(() => igni.push("files_changed"));
    await settle(REFETCH_DEBOUNCE_MS);

    expect(igni.calls).toEqual([]);
    expect(igni.listeners.size).toBe(0);
  });

  it("unmounting stops listening", async () => {
    const igni = new FakeIgni();
    const { unmount } = renderHook(() => useProjectFiles(igni.client, true));
    await settle();

    unmount();

    expect(igni.listeners.size).toBe(0);
  });
});
