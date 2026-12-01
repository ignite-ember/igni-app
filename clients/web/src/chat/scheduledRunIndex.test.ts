// @vitest-environment jsdom
/**
 * The run records behind the sidebar: asked once per task the list names,
 * again when a run starts or ends, and nothing from a backend without the
 * call.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

import type { ServerMessage } from "../protocol/messages";
import { ScheduledRunIndex, useScheduledRunIndex } from "./scheduledRunIndex";

afterEach(cleanup);

const row = (run: string, session: string, task: string, outcome = "succeeded") => ({
  run_id: run,
  task_id: task,
  session_id: session,
  outcome,
});

describe("the index", () => {
  it("names each task once, sorted, whatever the list's order", () => {
    expect(
      ScheduledRunIndex.tasksOf([
        { scheduled_task_id: "b" },
        {},
        { scheduled_task_id: "a" },
        { scheduled_task_id: "b" },
        { scheduled_task_id: "" },
      ]),
    ).toEqual(["a", "b"]);
  });

  it("finds a run by its chat, and keeps the tasks it could read", async () => {
    const rpc = vi.fn(async (_m: string, args: { task_id: string }) => {
      if (args.task_id === "broken") throw new Error("no");
      return [row("r1", "s1", args.task_id, "failed"), row("r2", "", args.task_id)];
    });
    const index = await ScheduledRunIndex.load({ rpc } as never, ["t", "broken"]);
    expect(index.of("s1")?.outcome).toBe("failed");
    expect(index.of("")).toBeNull();
    expect(index.of("nope")).toBeNull();
  });
});

function fakeClient(answer: (task: string) => unknown) {
  let listener: ((m: ServerMessage) => void) | null = null;
  const rpc = vi.fn(async (_m: string, args: { task_id: string }) => answer(args.task_id));
  return {
    client: {
      rpc,
      onEvent: (fn: (m: ServerMessage) => void) => {
        listener = fn;
        return () => {
          listener = null;
        };
      },
    },
    rpc,
    push: (channel: string) => listener?.({ type: "push_notification", channel, payload: {} } as ServerMessage),
  };
}

describe("useScheduledRunIndex", () => {
  it("asks nothing when no session is a run (an older backend)", () => {
    const { client, rpc } = fakeClient(() => []);
    const { result } = renderHook(() => useScheduledRunIndex(client as never, true, [{ session_id: "a", name: "A" }]));
    expect(rpc).not.toHaveBeenCalled();
    expect(result.current).toBe(ScheduledRunIndex.NONE);
  });

  it("asks per task and again when a run starts or ends, not on other pushes", async () => {
    let outcome = "running";
    const { client, rpc, push } = fakeClient((task) => [row("r1", "s1", task, outcome)]);
    const sessions = [{ session_id: "s1", name: "n · t", scheduled_task_id: "t-n" }];
    const { result } = renderHook(() => useScheduledRunIndex(client as never, true, sessions));
    await waitFor(() => expect(result.current.of("s1")?.outcome).toBe("running"));
    expect(rpc).toHaveBeenCalledTimes(1);

    act(() => push("session_named"));
    expect(rpc).toHaveBeenCalledTimes(1);

    outcome = "succeeded";
    act(() => push("scheduler_completed"));
    await waitFor(() => expect(result.current.of("s1")?.outcome).toBe("succeeded"));
    act(() => push("scheduler_started"));
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(3));
  });

  it("asks nothing while disconnected", () => {
    const { client, rpc } = fakeClient(() => []);
    renderHook(() => useScheduledRunIndex(client as never, false, [{ session_id: "s", name: "", scheduled_task_id: "t" }]));
    expect(rpc).not.toHaveBeenCalled();
  });
});
