// @vitest-environment jsdom
/**
 * Making and changing a scheduled task in place, and the task's page
 * saying what it runs with.
 *
 * Pinned: a new task goes to ``create_scheduled_task`` with every field;
 * a change goes to ``update_scheduled_task`` with every field (it
 * replaces the task's) and leaves the mode alone unless changed; Auto is
 * never asked of the program methods but set after by the window; a
 * workflow task carries its workflow and input; cron is checked for five
 * fields; a backend that cannot list secrets is sent none; the page shows
 * Edit only for a task still to run, and a workflow task's Run now starts
 * its workflow.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { SchedulePanel } from "../SchedulePanel";
import { TaskDetail } from "./TaskDetail";
import { TaskEditor, argsOf, draftOf, problemOf } from "./TaskEditor";
import type { ScheduledTask } from "./scheduleView";

afterEach(cleanup);

const TASK: ScheduledTask = {
  id: "t1",
  series_id: "t1",
  description: "Summarise vendor findings",
  scheduled_at: "2026-12-23T09:00:00",
  time_zone: "Europe/Amsterdam",
  status: "pending",
  recurrence: "cron 0 9 * * 1-5",
  permission_mode: "dontAsk",
  retries: 2,
  secrets: ["JIRA"],
};

type Rpc = (method: string, params?: Record<string, unknown>) => Promise<unknown>;

function client(over: Partial<Record<string, (p: Record<string, unknown>) => unknown>> = {}) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const rpc = vi.fn<Rpc>(async (method, params = {}) => {
    calls.push({ method, params });
    const own = over[method];
    if (own) return own(params);
    if (method === "list_secret_names") return { names: ["GITHUB", "JIRA"] };
    if (method === "list_workflows") return [{ name: "vendor-review" }, { name: "evidence-refresh" }];
    if (method === "create_scheduled_task" || method === "update_scheduled_task")
      return { id: "t9", description: params.description, status: "pending", permission_mode: params.permission_mode ?? "dontAsk" };
    if (method === "set_scheduled_task_mode") return { id: params.task_id, permission_mode: params.permission_mode };
    return {};
  });
  const of = (method: string) => calls.filter((c) => c.method === method);
  return { rpc, calls, of };
}

const radio = (group: string, name: string) =>
  within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { name });

describe("the draft", () => {
  it("reads a cron task back and sends every field", () => {
    const d = draftOf(TASK);
    expect(d).toMatchObject({ runs: "prompt", whenKind: "cron", cron: "0 9 * * 1-5", retries: 2, mode: "dontAsk", secrets: ["JIRA"] });
    expect(argsOf(d)).toEqual({
      description: "Summarise vendor findings",
      when: "",
      cron: "0 9 * * 1-5",
      time_zone: "Europe/Amsterdam",
      retries: 2,
      secrets: ["JIRA"],
      workflow: "",
      workflow_args: {},
      permission_mode: "dontAsk",
    });
  });

  it("a task in words keeps its words; a workflow task its workflow and input", () => {
    const d = draftOf({ ...TASK, recurrence: "every 2 hours", workflow: "vendor-review", workflow_args: { vendor: "acme" }, secrets: null });
    expect(d).toMatchObject({ runs: "workflow", whenKind: "words", when: "every 2 hours", workflow: "vendor-review", secrets: null });
    expect(argsOf(d)).toMatchObject({ workflow: "vendor-review", workflow_args: { vendor: "acme" }, when: "every 2 hours", cron: "" });
  });

  it("Auto goes to the program methods as Execute", () => {
    expect(argsOf({ ...draftOf(TASK), mode: "bypassPermissions" }).permission_mode).toBe("default");
  });

  it("says what stops a save", () => {
    const d = draftOf();
    expect(problemOf(d)).toBe("Say what the task should do.");
    expect(problemOf({ ...d, description: "x" })).toBe("Say when it runs.");
    expect(problemOf({ ...d, description: "x", whenKind: "cron", cron: "0 9 * *" })).toMatch(/five fields/);
    expect(problemOf({ ...d, description: "x", whenKind: "cron", cron: "0 9 * * 1-5" })).toBe("");
    expect(problemOf({ ...d, runs: "workflow" })).toBe("Pick a workflow.");
    expect(problemOf({ ...d, runs: "workflow", workflow: "w", workflowArgs: "[1]", when: "daily" })).toMatch(/JSON object/);
    expect(problemOf({ ...d, runs: "workflow", workflow: "w", workflowArgs: "{", when: "daily" })).toMatch(/not valid JSON/);
  });
});

describe("TaskEditor", () => {
  it("schedules a new prompt task with every field, secrets picked", async () => {
    const c = client();
    const onSaved = vi.fn();
    render(<TaskEditor client={c as never} onSaved={onSaved} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("What to do"), { target: { value: "Summarise findings" } });
    fireEvent.change(screen.getByLabelText("When, in words"), { target: { value: "every weekday at 9am" } });
    fireEvent.click(radio("Retries after a failed run", "3"));
    fireEvent.click(radio("Approvals", "Don't ask"));
    fireEvent.click(await screen.findByRole("radio", { name: "Only these" }));
    fireEvent.click(await screen.findByRole("button", { name: "GITHUB" }));
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(c.of("create_scheduled_task")[0].params).toMatchObject({
      description: "Summarise findings",
      when: "every weekday at 9am",
      cron: "",
      retries: 3,
      permission_mode: "dontAsk",
      secrets: ["GITHUB"],
      workflow: "",
    });
    expect(c.of("set_scheduled_task_mode")).toHaveLength(0);
  });

  it("schedules a workflow on cron, then sets Auto from the window", async () => {
    const c = client();
    const onSaved = vi.fn();
    render(<TaskEditor client={c as never} onSaved={onSaved} onCancel={vi.fn()} />);
    fireEvent.click(radio("It runs", "A workflow"));
    await screen.findByRole("option", { name: "vendor-review" });
    fireEvent.change(screen.getByLabelText("Workflow"), { target: { value: "vendor-review" } });
    fireEvent.change(screen.getByLabelText("Its input (JSON)"), { target: { value: '{"vendor":"acme"}' } });
    fireEvent.click(radio("When", "Cron"));
    fireEvent.change(screen.getByLabelText("Cron expression"), { target: { value: " 0  2 * * * " } });
    fireEvent.click(radio("Approvals", "Auto"));
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(c.of("create_scheduled_task")[0].params).toMatchObject({
      description: "vendor-review",
      workflow: "vendor-review",
      workflow_args: { vendor: "acme" },
      cron: "0 2 * * *",
      when: "",
      permission_mode: "default",
      secrets: null,
    });
    expect(c.of("set_scheduled_task_mode")[0].params).toEqual({ task_id: "t9", permission_mode: "bypassPermissions" });
    expect(onSaved.mock.calls[0][0]).toMatchObject({ permission_mode: "bypassPermissions" });
  });

  it("changes a task with every field and leaves its mode alone", async () => {
    const c = client();
    render(<TaskEditor client={c as never} task={TASK} onSaved={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Cron expression"), { target: { value: "30 8 * * 1-5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(c.of("update_scheduled_task")).toHaveLength(1));
    expect(c.of("update_scheduled_task")[0].params).toEqual({
      task_id: "t1",
      description: "Summarise vendor findings",
      when: "",
      cron: "30 8 * * 1-5",
      time_zone: "Europe/Amsterdam",
      retries: 2,
      secrets: ["JIRA"],
      workflow: "",
      workflow_args: {},
      permission_mode: null,
    });
  });

  it("says why it cannot save, and what the backend refused", async () => {
    const c = client({
      update_scheduled_task: () => {
        throw new Error("The task names secrets this VM does not hold: GONE");
      },
    });
    render(<TaskEditor client={c as never} task={TASK} onSaved={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Cron expression"), { target: { value: "0 9" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/five fields/);
    expect(c.of("update_scheduled_task")).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Cron expression"), { target: { value: "0 9 * * *" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("The task names secrets this VM does not hold: GONE")).toBeTruthy();
  });

  it("sends no secrets to a backend that cannot list them, and draws no choice", async () => {
    const c = client({
      list_secret_names: () => {
        throw new Error("unknown method");
      },
    });
    const onSaved = vi.fn();
    render(<TaskEditor client={c as never} task={TASK} onSaved={onSaved} onCancel={vi.fn()} />);
    await waitFor(() => expect(c.of("list_secret_names")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText("Secrets its runs may use")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(c.of("update_scheduled_task")[0].params).not.toHaveProperty("secrets");
  });

  it("Cancel answers nothing", () => {
    const c = client();
    const onCancel = vi.fn();
    render(<TaskEditor client={c as never} onSaved={vi.fn()} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
    expect(c.of("create_scheduled_task")).toHaveLength(0);
  });
});

describe("the task's page", () => {
  const detail = (task: ScheduledTask, c = client()) => {
    render(<TaskDetail task={task} client={c as never} onCancel={async () => {}} onChanged={async () => {}} />);
    return c;
  };

  it("says which secrets, retries and workflow its runs have", () => {
    detail({ ...TASK, workflow: "vendor-review" });
    const facts = screen.getByRole("region", { name: "Task" });
    expect(within(facts).getByText("JIRA")).toBeTruthy();
    expect(within(facts).getByText("vendor-review")).toBeTruthy();
    expect(within(facts).getByText("2")).toBeTruthy();
    cleanup();
    detail({ ...TASK, secrets: null });
    expect(within(screen.getByRole("region", { name: "Task" })).getByText("All the VM's secrets")).toBeTruthy();
    cleanup();
    // An older backend sends no field: nothing is claimed.
    detail({ ...TASK, secrets: undefined });
    expect(screen.queryByText("Secrets")).toBeNull();
  });

  it("is edited in place, only while the task is still to run", async () => {
    detail({ ...TASK, status: "completed" });
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    cleanup();
    const c = detail(TASK);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("form", { name: "Change the task" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(c.of("update_scheduled_task")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Change the task" })).toBeNull());
  });

  it("Run now starts a workflow task's workflow with its input and secrets", async () => {
    const c = client({ run_workflow: () => ({ workflow_run_id: "wr-7" }) });
    detail({ ...TASK, workflow: "vendor-review", workflow_args: { vendor: "acme" } }, c);
    fireEvent.click(screen.getByRole("button", { name: "Run now" }));
    expect(await screen.findByText(/Started vendor-review \(run wr-7\)/)).toBeTruthy();
    expect(c.of("run_workflow")[0].params).toEqual({ name: "vendor-review", args: { vendor: "acme" }, secrets: ["JIRA"] });
    expect(c.of("execute_scheduled_task")).toHaveLength(0);
  });
});

describe("the Scheduled tasks page", () => {
  it("makes a new task a level down and opens it once saved", async () => {
    const c = client({ get_scheduled_tasks: () => [] });
    render(<SchedulePanel client={c as never} onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Schedule a new task" }));
    expect(screen.getByRole("form", { name: "New task" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("What to do"), { target: { value: "Ping" } });
    fireEvent.change(screen.getByLabelText("When, in words"), { target: { value: "in 5 minutes" } });
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));
    await waitFor(() => expect(c.of("create_scheduled_task")).toHaveLength(1));
    expect(await screen.findByRole("heading", { name: "Ping" })).toBeTruthy();
  });
});
