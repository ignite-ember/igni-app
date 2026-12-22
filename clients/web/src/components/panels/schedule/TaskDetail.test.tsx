// @vitest-environment jsdom
/**
 * A scheduled task's page with run chats (igni-core #89): its run mode,
 * set only here and only by the person's pick; the policy clamp said out
 * loud; its time zone; and its runs, each opening its chat unless the
 * chat was dropped. Against an older backend the page reads as before.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { TaskDetail } from "./TaskDetail";
import type { ScheduledTask } from "./scheduleView";

afterEach(cleanup);

const TASK: ScheduledTask = {
  id: "occ-2",
  series_id: "series-1",
  description: "nightly sync",
  scheduled_at: "2026-11-30T03:00:00",
  due_at: "2026-11-30T02:00:00+00:00",
  time_zone: "Europe/Amsterdam",
  status: "pending",
  recurrence: "daily",
  permission_mode: "default",
};

const run = (over: Record<string, unknown>) => ({
  run_id: "r",
  task_id: "series-1",
  session_id: "s",
  title: "nightly sync · 29 Nov 03:00",
  fired_at: "2026-11-29T02:00:00Z",
  outcome: "succeeded",
  tokens: 0,
  duration_seconds: 0,
  clamped: false,
  session_deleted: false,
  ...over,
});

function page(
  task: ScheduledTask,
  { runs = [] as unknown[] | Error, setMode }: { runs?: unknown[] | Error; setMode?: () => Promise<unknown> } = {},
) {
  const calls: { method: string; params: unknown }[] = [];
  const rpc = vi.fn(async (method: string, params?: unknown) => {
    calls.push({ method, params });
    if (method === "get_scheduled_task_runs") {
      if (runs instanceof Error) throw runs;
      return runs;
    }
    if (method === "set_scheduled_task_mode") return setMode ? setMode() : task;
    if (method === "execute_scheduled_task") return { result: "done" };
    return {};
  });
  const onChanged = vi.fn(async () => {});
  const onOpenRun = vi.fn();
  const onCancel = vi.fn(async () => {});
  render(
    <TaskDetail task={task} client={{ rpc } as never} onCancel={onCancel} onChanged={onChanged} onOpenRun={onOpenRun} />,
  );
  const modeCalls = () => calls.filter((c) => c.method === "set_scheduled_task_mode");
  return { rpc, calls, modeCalls, onChanged, onOpenRun, onCancel };
}

const modeGroup = () => screen.getByRole("radiogroup", { name: "Run mode" });

describe("the run mode", () => {
  it("shows the task's mode, every mode's line, and that Auto keeps deny rules and secrets", async () => {
    page(TASK);
    const group = modeGroup();
    const checked = within(group)
      .getAllByRole("radio")
      .map((r) => [r.textContent, r.getAttribute("aria-checked")]);
    expect(checked).toEqual([
      ["Execute", "true"],
      ["Auto", "false"],
      ["Don't ask", "false"],
    ]);
    const lines = [...document.querySelectorAll(".run-mode-line")].map((l) => l.textContent);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(/^AutoRuns without asking\. Your deny rules and secret protection still apply\.$/);
    expect(document.querySelector(".run-mode-line.is-current")?.textContent).toMatch(/^Execute/);
  });

  it("sets Auto only when the person picks it, for the task's occurrence", async () => {
    const { modeCalls, onChanged } = page(TASK);
    await waitFor(() => expect(document.querySelector(".task-runs, .detail-note")).toBeTruthy());
    expect(modeCalls()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: /Run now/ }));
    await waitFor(() => expect(screen.getByText("done")).toBeTruthy());
    expect(modeCalls()).toEqual([]);

    fireEvent.click(within(modeGroup()).getByRole("radio", { name: "Auto" }));
    await waitFor(() => expect(modeCalls()).toHaveLength(1));
    expect(modeCalls()[0].params).toEqual({ task_id: "occ-2", permission_mode: "bypassPermissions" });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    // Shown at once, before the next poll brings the task back.
    expect(within(modeGroup()).getByRole("radio", { name: "Auto" }).getAttribute("aria-checked")).toBe("true");
  });

  it("sends the mode picked: Don't ask as dontAsk, back to Execute as default", async () => {
    const { modeCalls } = page({ ...TASK, permission_mode: "bypassPermissions" });
    fireEvent.click(within(modeGroup()).getByRole("radio", { name: "Don't ask" }));
    await waitFor(() => expect(modeCalls()).toHaveLength(1));
    expect(modeCalls()[0].params).toEqual({ task_id: "occ-2", permission_mode: "dontAsk" });
    await waitFor(() => expect(within(modeGroup()).getByRole("radio", { name: "Execute" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(within(modeGroup()).getByRole("radio", { name: "Execute" }));
    await waitFor(() => expect(modeCalls()).toHaveLength(2));
    expect(modeCalls()[1].params).toEqual({ task_id: "occ-2", permission_mode: "default" });
  });

  it("asks nothing when the person picks the mode the task already has", () => {
    const { modeCalls } = page(TASK);
    fireEvent.click(within(modeGroup()).getByRole("radio", { name: "Execute" }));
    expect(modeCalls()).toEqual([]);
  });

  it("says why a change was refused and keeps the mode", async () => {
    page(TASK, {
      setMode: async () => {
        throw new Error("set_scheduled_task_mode: only igni's window may do this");
      },
    });
    fireEvent.click(within(modeGroup()).getByRole("radio", { name: "Don't ask" }));
    expect((await screen.findByRole("alert")).textContent).toContain("only igni's window may do this");
    expect(within(modeGroup()).getByRole("radio", { name: "Execute" }).getAttribute("aria-checked")).toBe("true");
  });

  it("states the organisation's clamp when it held the latest run back", async () => {
    page(
      { ...TASK, permission_mode: "bypassPermissions" },
      { runs: [run({ run_id: "r2", mode: "bypassPermissions", effective_mode: "default", clamped: true })] },
    );
    expect((await screen.findByRole("note")).textContent).toBe(
      "Your organisation's policy does not allow Auto now, so the last run ran as Execute.",
    );
  });

  it("says nothing of the policy when only an older run was clamped", async () => {
    page(TASK, { runs: [run({ run_id: "r2" }), run({ run_id: "r1", clamped: true, effective_mode: "default" })] });
    await screen.findAllByRole("button", { name: /Open run/ });
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("is a fact, not a control, on a task that will not run again", () => {
    page({ ...TASK, status: "completed", permission_mode: "dontAsk" });
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.getByText("Don't ask")).toBeTruthy();
  });
});

describe("the task's runs", () => {
  it("asks for the series' runs and lists time, outcome, duration, tokens and the clamp", async () => {
    const { calls } = page(TASK, {
      runs: [
        run({
          run_id: "r2",
          session_id: "s2",
          outcome: "failed",
          duration_seconds: 125,
          tokens: 12_400,
          clamped: true,
          effective_mode: "default",
          mode: "bypassPermissions",
        }),
        run({ run_id: "r1", session_id: "s1", fired_at: "2026-11-28T02:00:00Z", duration_seconds: 42, tokens: 812 }),
      ],
    });
    expect(calls.find((c) => c.method === "get_scheduled_task_runs")?.params).toEqual({ task_id: "series-1" });
    const rows = await screen.findAllByRole("button", { name: /Open run/ });
    expect(rows[0].textContent).toContain("Failed");
    expect(rows[0].textContent).toContain("2m 05s");
    expect(rows[0].textContent).toContain("12k tokens");
    expect(rows[0].textContent).toContain("clamped to Execute by your organisation's policy");
    expect(rows[1].textContent).toContain("Finished");
    expect(rows[1].textContent).toContain("42s");
    expect(rows[1].textContent).toContain("812 tokens");
    expect(rows[1].textContent).not.toContain("clamped");
    expect(screen.getByRole("region", { name: "Runs" }).querySelector(".detail-section-count")?.textContent).toBe("2");
  });

  it("opens a run's chat", async () => {
    const { onOpenRun } = page(TASK, { runs: [run({ session_id: "s-run" })] });
    fireEvent.click(await screen.findByRole("button", { name: "Open run ‘nightly sync · 29 Nov 03:00’" }));
    expect(onOpenRun).toHaveBeenCalledWith("s-run");
  });

  it("keeps a run whose chat was dropped as a record without a link", async () => {
    page(TASK, { runs: [run({ session_deleted: true })] });
    expect(await screen.findByText("chat no longer kept")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Open run/ })).toBeNull();
  });

  it("says when there are no runs yet", async () => {
    page(TASK, { runs: [] });
    expect(await screen.findByText(/No runs yet/)).toBeTruthy();
  });

  it("shows the task's time zone and its due time", () => {
    page(TASK);
    const facts = screen.getByRole("region", { name: "Task" }).textContent ?? "";
    expect(facts).toContain("Time zoneEurope/Amsterdam");
    expect(facts).toContain("Next run");
  });
});

describe("against a backend without run chats", () => {
  it("reads as before: no mode, no runs, the output still there", async () => {
    const legacy: ScheduledTask = {
      id: "t1",
      description: "nightly sync",
      scheduled_at: "2026-11-30T02:00:00Z",
      status: "completed",
      result: "All synced.",
    };
    const { calls } = page(legacy, { runs: new Error("unknown method get_scheduled_task_runs") });
    await waitFor(() => expect(calls.some((c) => c.method === "get_scheduled_task_runs")).toBe(true));
    expect(calls.find((c) => c.method === "get_scheduled_task_runs")?.params).toEqual({ task_id: "t1" });
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.queryByRole("region", { name: "Runs" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Run mode" })).toBeNull();
    expect(screen.getByText("All synced.")).toBeTruthy();
    expect(screen.queryByText("Time zone")).toBeNull();
  });
});
