/**
 * igni mobile's main screens, each reached the way a person reaches it.
 * The layout, accessibility and visual specs walk the same list, so the
 * three cannot drift to different pictures of the app.
 */

import { expect, type Page } from "@playwright/test";

import type { FixtureBackend } from "../fixtures/backend";
import { openChats, PAUSED, settle, SLOW } from "./phone";

export interface PhoneScreen {
  name: string;
  /** From the chat, ready to type, to this screen. */
  open(page: Page, backend: FixtureBackend): Promise<void>;
}

/** A long word and a wide code block: what breaks a phone's width first. */
const REPLY =
  "Rebuilt it. The failing import was in " +
  "packages/payments-api/src/handlers/webhooks/stripeSubscriptionUpdatedHandler.ts, " +
  "fixed with:\n\n```ts\nexport const handler = makeWebhookHandler({ secret: process.env.STRIPE_WEBHOOK_SECRET!, onEvent: updateSubscription });\n```\n\nThe tests pass.";

async function conversation(page: Page, backend: FixtureBackend): Promise<void> {
  const editor = page.getByRole("textbox", { name: "Message" });
  await editor.click();
  await editor.fill("Why does the build fail? https://ci.example.com/acme/payments-api/actions/runs/1234567890/job/9876543210");
  await editor.press("Enter");
  await expect.poll(() => backend.received().find((m) => m.type === "user_message")).toBeTruthy();
  // The app has the turn as its own before the reply comes; a reply
  // pushed sooner can land before it and be dropped.
  await expect(page.getByText("igni is replying…")).toBeVisible();
  const run = String(backend.received().find((m) => m.type === "user_message")!.id);
  backend.pushEvent({ type: "run_started", id: run, run_id: run, parent_run_id: null, agent_name: "igni" });
  backend.pushEvent({ type: "content_delta", id: run, text: REPLY, is_thinking: false });
  backend.pushEvent({ type: "run_completed", id: run, run_id: run });
  // Drawn once the code highlighter has loaded, which the dev server
  // compiles on first use: with every worker asking at once on a busy
  // machine, that has taken over 20 s.
  await expect(page.getByText("The tests pass.")).toBeVisible({ timeout: 30_000 * SLOW });
  await settle(page);
}

/** What the task's file holds, when the phone reads it. */
export const TASK_FILE = "tests/test_middleware.py";
const TASK_FILE_TEXT =
  "from auth.middleware import require_auth\n\n\n" +
  "def test_a_request_without_a_token_is_refused(client):\n" +
  "    response = client.get('/billing', headers={})\n" +
  "    assert response.status_code == 401\n";

/**
 * A task igni is working on, from the message that starts it: a file
 * read, a test file written, the tests running. Returns its run.
 */
export async function startTask(page: Page, backend: FixtureBackend): Promise<string> {
  backend.onRpc("read_file", (args) => ({
    path: String(args.path),
    contents: TASK_FILE_TEXT,
    size: TASK_FILE_TEXT.length,
    language: "python",
  }));
  const editor = page.getByRole("textbox", { name: "Message" });
  await editor.click();
  await editor.fill("Add tests for auth/middleware.py");
  await editor.press("Enter");
  await expect.poll(() => backend.received().find((m) => m.type === "user_message")).toBeTruthy();
  await expect(page.getByText("igni is replying…")).toBeVisible();
  const run = String(backend.received().find((m) => m.type === "user_message")!.id);
  backend.pushEvent({ type: "run_started", id: run, run_id: run, parent_run_id: null, agent_name: "igni" });
  const step = (name: string, args: string, summary?: string) => {
    backend.pushEvent({ type: "tool_started", id: run, run_id: run, tool_name: name, friendly_name: name, args_summary: args });
    if (summary) backend.pushEvent({ type: "tool_completed", id: run, run_id: run, summary, is_error: false });
  };
  step("read_file", "path=auth/middleware.py", "Read 42 lines");
  step("edit_file", `path=${TASK_FILE}`, `Edited ${TASK_FILE}`);
  step("bash", "command=pytest tests/test_middleware.py");
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  return run;
}

/** The tests pass and igni says so: the task is done. */
export async function finishTask(page: Page, backend: FixtureBackend, run: string): Promise<void> {
  backend.pushEvent({ type: "tool_completed", id: run, run_id: run, summary: "4 passed", is_error: false });
  backend.pushEvent({ type: "content_delta", id: run, text: "Added four tests for `require_auth`. They pass.", is_thinking: false });
  backend.pushEvent({ type: "run_completed", id: run, run_id: run });
  await expect(page.getByText("They pass.")).toBeVisible({ timeout: 30_000 * SLOW });
}

async function tab(page: Page, name: string): Promise<void> {
  const button = page.getByRole("navigation", { name: "Main" }).getByRole("button", { name });
  await button.click();
  await expect(button).toHaveAttribute("aria-current", "page");
  await settle(page);
}

export const PHONE_SCREENS: PhoneScreen[] = [
  { name: "chat", open: async (page) => settle(page) },
  { name: "conversation", open: conversation },
  { name: "chats", open: async (page) => openChats(page) },
  {
    name: "task",
    open: async (page, backend) => {
      await startTask(page, backend);
      await settle(page);
    },
  },
  {
    name: "task done",
    open: async (page, backend) => {
      await finishTask(page, backend, await startTask(page, backend));
      await settle(page);
    },
  },
  {
    name: "artifact",
    open: async (page, backend) => {
      await finishTask(page, backend, await startTask(page, backend));
      await page.getByRole("button", { name: `Open ${TASK_FILE}` }).click();
      await expect(page.getByRole("heading", { name: "test_middleware.py" })).toBeVisible();
      await expect(page.getByText("def test_a_request_without_a_token_is_refused")).toBeVisible();
      await settle(page);
    },
  },
  { name: "files", open: async (page) => tab(page, "Files") },
  { name: "terminal", open: async (page) => tab(page, "Terminal") },
  { name: "inbox", open: async (page) => tab(page, "Inbox") },
  {
    name: "approval",
    open: async (page, backend) => {
      backend.pushEvent(PAUSED);
      await expect(page.getByRole("region", { name: "Allow Run command?" })).toBeVisible();
      await settle(page);
    },
  },
  {
    name: "server",
    open: async (page) => {
      await openChats(page);
      // Named by the account it shows; its title says what it is.
      await page.getByTitle(/^Account/).click();
      await page.getByRole("button", { name: /^Server/ }).click();
      await expect(page.getByRole("textbox", { name: "Gateway address" })).toBeVisible();
      await settle(page);
    },
  },
  {
    // An alert over the app: three answers, and a path longer than it is wide.
    name: "folder trust",
    open: async (page, backend) => {
      const status = {
        state: "ask",
        can_trust: true,
        reason: "",
        path: "/Users/ada/Documents/work/clients/acme-incorporated/payments-api-reconciliation-service",
        remote: "github.com/acme-incorporated/payments-api-reconciliation-service",
        policy_mode: "",
        gated: "project tools, hooks, workflows and language servers",
      };
      backend.onRpc("get_workspace_trust", () => status);
      backend.pushEvent({ type: "push_notification", id: "trust-1", channel: "workspace_trust_required", payload: status });
      await expect(page.getByRole("dialog", { name: "Trust this folder?" })).toBeVisible();
      await settle(page);
    },
  },
  {
    // An extension's alert: a field, and two answers side by side.
    name: "extension question",
    open: async (page, backend) => {
      const [window] = backend.windows.ids();
      backend.windows.extensionAsks(window, {
        title: "Name this review",
        body: "It heads the page the team reads.",
        input: { label: "Name", value: "Release 1.4" },
        buttons: [
          { id: "cancel", label: "Cancel" },
          { id: "ok", label: "Start", primary: true },
        ],
      });
      await expect(page.getByRole("dialog", { name: "Name this review" })).toBeVisible();
      await settle(page);
    },
  },
];
