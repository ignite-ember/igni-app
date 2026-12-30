// @vitest-environment jsdom
/**
 * The floor's list, read again when the counts move, but not on the move
 * its own read caused.
 *
 * igni's backend reads igni server on every `notifications_list` and then
 * pushes `notifications_changed` with `cause: "listed"`. The backend here
 * does the same, so a list that read itself again on that push would read
 * without end, as the Inbox did on the phones (about 47 reads a second).
 */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { rereadsList } from "./model";
import { useFloorNotifications } from "./useFloorNotifications";

afterEach(cleanup);

const COUNTS = { unread: 1, by_source: { "igni.docchain": 1 } };

function changed(cause: string) {
  return { type: "push_notification", channel: "notifications_changed", payload: { counts: COUNTS, cause } };
}

/** igni's backend as the list sees it: each list and each marking-read says the counts moved, as igni-core does. */
function backend() {
  const listeners = new Set<(m: unknown) => void>();
  const push = (message: unknown) => {
    for (const fn of listeners) fn(message);
  };
  const calls: string[] = [];
  const client = {
    rpc: async (method: string) => {
      calls.push(method);
      if (method === "notifications_list") {
        setTimeout(() => push(changed("listed")), 0);
        return { notifications: [], counts: COUNTS };
      }
      setTimeout(() => push(changed("marked_read")), 0);
      return { counts: COUNTS };
    },
    onEvent: (fn: (m: unknown) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  const lists = () => calls.filter((m) => m === "notifications_list").length;
  return { client: client as never, push, lists };
}

/** Time for the backend's pushes, and any reads they start, to come back. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

describe("the list", () => {
  it("is read once when it opens, though each read says the counts moved", async () => {
    const { client, lists } = backend();
    const { result } = renderHook(() => useFloorNotifications(client));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    await settle();
    expect(lists()).toBe(1);
  });

  it("is read again when igni server changed something, and then stops", async () => {
    const { client, push, lists } = backend();
    const { result } = renderHook(() => useFloorNotifications(client));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    await settle();
    act(() => push(changed("server")));
    await settle();
    expect(lists()).toBe(2);
  });

  it("is read again after marking read, and then stops", async () => {
    const { client, lists } = backend();
    const { result } = renderHook(() => useFloorNotifications(client));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    await settle();
    await act(() => result.current.markRead(["n-1"]));
    await settle();
    const after = lists();
    await settle();
    expect(lists()).toBe(after);
    expect(after).toBeLessThanOrEqual(3);
  });
});

describe("which pushes read it again", () => {
  it("every counts push but the one a list read caused", () => {
    expect(rereadsList(changed("server") as never)).toBe(true);
    expect(rereadsList(changed("marked_read") as never)).toBe(true);
    expect(rereadsList(changed("extension") as never)).toBe(true);
    expect(rereadsList(changed("listed") as never)).toBe(false);
  });

  it("not a push that is not counts", () => {
    expect(rereadsList({ type: "push_notification", channel: "host_signal", payload: {} } as never)).toBe(false);
  });

  it("a counts push that names no cause, as an older backend sends it", () => {
    const old = { type: "push_notification", channel: "notifications_changed", payload: { counts: COUNTS } };
    expect(rereadsList(old as never)).toBe(true);
  });
});
