// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { RunPhase } from "../chat/runPhase";
import { settledAfterReconnect, useStaleRunSettles } from "./staleRun";

describe("the phase a view settles to after a reconnect", () => {
  it("settles a run the backend no longer has", () => {
    for (const phase of ["starting", "streaming", "finalizing"] as RunPhase[]) {
      expect(settledAfterReconnect(phase, "idle")).toBe("idle");
    }
  });

  it("keeps a run the backend still has", () => {
    expect(settledAfterReconnect("streaming", "running")).toBeNull();
    expect(settledAfterReconnect("finalizing", "waiting")).toBeNull();
  });

  it("leaves an approval, and a run already over, as they are", () => {
    expect(settledAfterReconnect("awaiting_approval", "idle")).toBeNull();
    for (const phase of ["idle", "done", "cancelled", "errored"] as RunPhase[]) {
      expect(settledAfterReconnect(phase, "idle")).toBeNull();
    }
  });
});

class FakeClient {
  asked = 0;
  constructor(private readonly states: { session_id: string; state: string }[]) {}
  async rpc<T>(method: string): Promise<T> {
    if (method === "list_session_states") this.asked += 1;
    return { sessions: this.states } as T;
  }
}

function controls(phase: RunPhase) {
  const runPhaseRef = { current: phase };
  return {
    runPhaseRef,
    setRunPhase: (next: RunPhase) => {
      runPhaseRef.current = next;
    },
  };
}

describe("a phone following a run when the socket comes back", () => {
  afterEach(cleanup);

  it("shows idle once the backend says the chat runs nothing", async () => {
    const client = new FakeClient([]);
    const run = controls("streaming");
    const { rerender } = renderHook(({ connected }) => useStaleRunSettles(client, connected, "chat-a", run, true), {
      initialProps: { connected: true },
    });
    expect(client.asked).toBe(0); // the first connect

    rerender({ connected: false });
    rerender({ connected: true });

    await waitFor(() => expect(run.runPhaseRef.current).toBe("idle"));
    expect(client.asked).toBe(1);
  });

  it("keeps working when the backend still runs the chat", async () => {
    const client = new FakeClient([{ session_id: "chat-a", state: "running" }]);
    const run = controls("streaming");
    const { rerender } = renderHook(({ connected }) => useStaleRunSettles(client, connected, "chat-a", run, true), {
      initialProps: { connected: true },
    });

    rerender({ connected: false });
    rerender({ connected: true });

    await waitFor(() => expect(client.asked).toBe(1));
    await act(async () => {});
    expect(run.runPhaseRef.current).toBe("streaming");
  });

  it("asks nothing where it is off", async () => {
    const client = new FakeClient([]);
    const run = controls("streaming");
    const { rerender } = renderHook(({ connected }) => useStaleRunSettles(client, connected, "chat-a", run, false), {
      initialProps: { connected: true },
    });

    rerender({ connected: false });
    rerender({ connected: true });

    await act(async () => {});
    expect(client.asked).toBe(0);
    expect(run.runPhaseRef.current).toBe("streaming");
  });
});
