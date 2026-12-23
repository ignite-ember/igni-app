/**
 * A paused call edited before it is allowed, and the secrets a scheduled
 * task's runs may use, in the real web app against the fixture backend.
 *
 * Pinned: Edit opens the call's arguments as fields; "Allow with changes"
 * puts one ``hitl_response_batch`` on the wire carrying ``edited_args``;
 * an ``edit_refused`` answer brings the approval back saying why, with
 * the person's arguments kept; a new scheduled task sends the secrets
 * picked to ``create_scheduled_task``. With ``IGNI_E2E_SHOTS=1`` it also
 * writes a screenshot of each, light and dark, to ``wave2-shots/``.
 */

import * as path from "node:path";

import { expect, type Page } from "@playwright/test";

import { test } from "./fixtures/embed";
import { signedInStatus, type FixtureBackend } from "./fixtures/backend";

/** Where the screenshots go, when they are asked for. */
const SHOTS = process.env.IGNI_E2E_SHOTS === "1" ? "wave2-shots" : "";

async function shot(page: Page, name: string, locator?: ReturnType<Page["locator"]>): Promise<void> {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    // The app's own theme wins over the system's (``ThemeToggle``).
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, scheme);
    await page.waitForTimeout(150);
    const file = path.join(SHOTS, `${name}-${scheme}.png`);
    if (locator) await locator.screenshot({ path: file });
    else await page.screenshot({ path: file });
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
}

/** The backend answers ``/schedule`` with the page it opens. */
async function answerScheduleCommand(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data: string | ArrayBufferLike | Blob | ArrayBufferView) {
      try {
        const m = JSON.parse(String(data));
        if (m?.type === "command" && String(m?.text ?? "").trim() === "/schedule") {
          setTimeout(() => {
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({ type: "command_result", id: m.id, kind: "action", content: "", action: "schedule" }),
              }),
            );
          }, 0);
        }
      } catch {
        /* not JSON */
      }
      return send.call(this, data);
    };
  });
}

const PAUSED = {
  type: "run_paused",
  run_id: "run-1",
  requirements: [
    {
      type: "hitl_request",
      requirement_id: "req-1",
      tool_name: "docchain_update",
      friendly_name: "Update document",
      tool_args: { slug: "a-8-2", owner: "maria@isora.example", priority: 2, notify: false },
      details: "Set the owner of control A.8.2",
      agent_path: [],
      editable: true,
    },
  ],
};

function mock(be: FixtureBackend): void {
  be.onRpc("get_status", () => signedInStatus());
  be.onRpc("list_secret_names", () => ({ names: ["GITHUB_TOKEN", "ISORA_API_KEY", "JIRA_TOKEN"] }));
  be.onRpc("get_scheduled_tasks", () => []);
  be.onRpc("list_workflows", () => [{ name: "vendor-review" }]);
  be.onRpc("create_scheduled_task", (args) => ({
    id: "t1",
    series_id: "t1",
    description: args.description,
    scheduled_at: "2026-12-23T09:00:00",
    time_zone: args.time_zone,
    status: "pending",
    recurrence: args.cron ? `cron ${args.cron}` : String(args.when),
    permission_mode: args.permission_mode,
    retries: args.retries,
    secrets: args.secrets,
  }));
  be.onRpc("get_scheduled_task_runs", () => []);
}

async function ready(page: Page, appUrl: string): Promise<void> {
  await page.goto(appUrl);
  await expect(page.locator(".composer-editable")).toHaveAttribute("data-placeholder", /Message (Ember|igni)/);
}

test.use({ viewport: { width: 1280, height: 860 } });

test("a paused call is edited, refused once, and allowed with the person's arguments", async ({
  page,
  backend,
  appUrl,
}) => {
  mock(backend);
  await ready(page, appUrl);
  backend.pushEvent(PAUSED);
  const card = page.locator(".hitl-card");
  await expect(card).toBeVisible();
  await shot(page, "approval-editable", card);

  await card.getByRole("button", { name: "Edit" }).click();
  await card.getByLabel("owner").fill("lena@isora.example");
  await card.getByLabel("priority").fill("5");
  await card.getByRole("radio", { name: "Yes" }).click();
  await shot(page, "approval-editing", card);
  await card.getByRole("button", { name: "Allow with changes" }).click();
  await expect(card).toHaveCount(0);

  const batches = () => backend.received().filter((m) => m.type === "hitl_response_batch");
  await expect.poll(() => batches().length).toBe(1);
  const batch = batches()[0];
  expect(batch.decisions).toEqual([
    {
      requirement_id: "req-1",
      action: "confirm",
      choice: "once",
      edited_args: { slug: "a-8-2", owner: "lena@isora.example", priority: 5, notify: true },
    },
  ]);

  // The backend refuses the edit on the answer's own stream.
  backend.pushEvent({
    type: "error",
    id: batch.id,
    code: "edit_refused",
    text: "req-1: owner must be someone in the organisation",
  });
  await expect(card).toBeVisible();
  await expect(card.getByRole("alert")).toHaveText(
    "Not allowed with your changes: req-1: owner must be someone in the organisation",
  );
  // The run waits on the person again: Stop in place of Send.
  await expect(page.locator(".send-btn.stop")).toBeVisible();
  await shot(page, "approval-refused", card);
  await card.getByRole("button", { name: "Edit" }).click();
  await expect(card.getByLabel("owner")).toHaveValue("lena@isora.example");
  await card.getByLabel("owner").fill("maria@isora.example");
  await card.getByRole("button", { name: "Allow with changes" }).click();
  await expect.poll(() => batches().length).toBe(2);
  expect(batches()[1].decisions).toEqual([
    expect.objectContaining({ edited_args: expect.objectContaining({ owner: "maria@isora.example", priority: 5 }) }),
  ]);

  // Accepted: the transcript says what changed.
  backend.pushEvent({
    type: "requirement_resolved",
    id: batches()[1].id,
    requirement_id: "req-1",
    edited: true,
    original_args: PAUSED.requirements[0].tool_args,
    edited_args: { slug: "a-8-2", owner: "maria@isora.example", priority: 5, notify: true },
  });
  const note = page.locator(".msg-info--lines");
  await expect(note).toContainText("You allowed Update document with changes:");
  await expect(note).toContainText("priority: 2 → 5");
  await shot(page, "approval-allowed-with-changes", note);
});

test("a new scheduled task is given only the secrets picked", async ({ page, backend, appUrl }) => {
  mock(backend);
  await answerScheduleCommand(page);
  await ready(page, appUrl);
  await page.locator(".composer-editable").click();
  await page.keyboard.type("/schedule");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Schedule a new task" }).click();
  const form = page.getByRole("form", { name: "New task" });
  await expect(form).toBeVisible();

  await form.getByLabel("What to do").fill("Summarise new vendor findings for the risk team");
  await form.getByRole("radio", { name: "Cron" }).click();
  await form.getByLabel("Cron expression").fill("0 9 * * 1-5");
  await form.getByRole("combobox", { name: "Time zone" }).click();
  await form.getByRole("combobox", { name: "Time zone" }).fill("amster");
  await shot(page, "task-timezone-open", form);
  await form.getByRole("combobox", { name: "Time zone" }).press("Enter");
  await form.getByRole("radiogroup", { name: "Retries after a failed run" }).getByRole("radio", { name: "2" }).click();
  await form.getByRole("radiogroup", { name: "Approvals" }).getByRole("radio", { name: "Don't ask" }).click();
  await form.getByRole("radio", { name: "Only these" }).click();
  await form.getByRole("button", { name: "ISORA_API_KEY" }).click();
  await shot(page, "task-new-secrets", form);
  await form.getByRole("button", { name: "Schedule" }).click();

  const created = () => backend.received().filter((m) => m.type === "rpc_request" && m.method === "create_scheduled_task");
  await expect.poll(() => created().length).toBe(1);
  expect(created()[0].args).toMatchObject({
    description: "Summarise new vendor findings for the risk team",
    cron: "0 9 * * 1-5",
    time_zone: "Europe/Amsterdam",
    retries: 2,
    permission_mode: "dontAsk",
    secrets: ["ISORA_API_KEY"],
  });
  // The task's own page, a level down, says what its runs may use.
  const facts = page.getByRole("region", { name: "Task" });
  await expect(facts.getByText("ISORA_API_KEY")).toBeVisible();
  await shot(page, "task-page-secrets");
});

test("the mode chip switches through set_permission_mode and says a policy's refusal beside it", async ({
  page,
  backend,
  appUrl,
}) => {
  // Two widths, and both themes of each when shots are asked for.
  test.setTimeout(60_000);
  mock(backend);
  let mode = "default";
  backend.onRpc("get_status", () => signedInStatus({ permission_mode: mode }));
  backend.onRpc("get_permission_mode", () => ({
    mode,
    started_in: "default",
    allowed: ["default", "plan", "acceptEdits"],
    locked_by: "group",
  }));
  backend.onRpc("set_permission_mode", (args) => {
    if (args.mode === "acceptEdits") {
      const e = new Error("Accept edits is not allowed while a review is open in this project.");
      (e as Error & { code?: string }).code = "mode_refused";
      throw e;
    }
    mode = String(args.mode);
    return { mode, started_in: "default", allowed: ["default", "plan", "acceptEdits"], locked_by: "group" };
  });
  await ready(page, appUrl);

  const chip = page.locator(".chip.composer-mode");
  await expect(chip.locator(".composer-mode-lock")).toBeVisible();
  await chip.click();
  const auto = page.locator(".send-mode-menu [role=menuitem]").filter({ has: page.locator(".cmd", { hasText: /^Auto/ }) });
  await expect(auto).toHaveAttribute("aria-disabled", "true");
  await expect(auto).toContainText("Locked by your group's policy.");
  // The menu opens above the chip, outside its box: the page is shot.
  await shot(page, "mode-chip-locked");
  await page.locator(".send-mode-menu [role=menuitem]").filter({ has: page.locator(".cmd", { hasText: /^Plan/ }) }).click();
  const sets = () => backend.received().filter((m) => m.type === "rpc_request" && m.method === "set_permission_mode");
  await expect.poll(() => sets().length).toBe(1);
  expect(sets()[0].args).toEqual({ mode: "plan" });
  // No slash command went out.
  expect(backend.received().filter((m) => m.type === "command")).toEqual([]);
  await expect(chip).toContainText("Plan");

  // Allowed by the list, refused when asked: said beside the chip, not in
  // the transcript, and the mode stays.
  await chip.click();
  await page.locator(".send-mode-menu [role=menuitem]").filter({ has: page.locator(".cmd", { hasText: /^Accept edits/ }) }).click();
  const refused = page.locator(".composer-dock-note");
  await expect(refused).toHaveText("Accept edits is not allowed while a review is open in this project.");
  await expect(page.locator(".msg-error")).toHaveCount(0);
  await expect(chip).toContainText("Plan");
  await noOverlap(page, refused);
  await shot(page, "mode-chip-refused");

  // A narrow window: the note wraps in its own space, still over nothing.
  // At a narrow width the sidebar is drawn over the chat: it is hidden
  // first, as a person would, so the composer is what is measured.
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await page.setViewportSize({ width: 420, height: 860 });
  await expect(refused).toBeVisible();
  await noOverlap(page, refused);
  await shot(page, "mode-chip-refused-narrow");
  await page.setViewportSize({ width: 1280, height: 860 });

  // The next pick clears it.
  await chip.click();
  await page.locator(".send-mode-menu [role=menuitem]").filter({ has: page.locator(".cmd", { hasText: /^Execute/ }) }).click();
  await expect(refused).toHaveCount(0);
});

/** The note's box touches no other control or text of the composer: the
 *  input, the hint row, the dock's chips. */
async function noOverlap(page: Page, note: ReturnType<Page["locator"]>): Promise<void> {
  const box = await note.boundingBox();
  expect(box).not.toBeNull();
  const others = await page
    .locator(".composer *:not(.composer-dock-note):not(.composer-dock-note *), .composer-dock, .composer-dock *")
    .evaluateAll((els) =>
      els
        .filter((e) => {
          const s = getComputedStyle(e);
          const r = e.getBoundingClientRect();
          return s.visibility !== "hidden" && s.display !== "none" && r.width > 0 && r.height > 0 && e.children.length === 0;
        })
        .map((e) => {
          const r = e.getBoundingClientRect();
          return { what: `${e.tagName}.${e.className}`, x: r.x, y: r.y, w: r.width, h: r.height };
        }),
    );
  const b = box!;
  const overlapping = others.filter((o) => o.x < b.x + b.width && b.x < o.x + o.w && o.y < b.y + b.height && b.y < o.y + o.h);
  expect(overlapping, `the refusal note covers ${JSON.stringify(overlapping)}`).toEqual([]);
}
