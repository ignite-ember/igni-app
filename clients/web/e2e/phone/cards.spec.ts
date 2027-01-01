/**
 * The chat's own parts that were a desktop's on a phone: a plan's long
 * paths, a diagram too small to read, a toast's long button, the `/` menu,
 * and a picture under two fingers.
 */

import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures/embed";
import { cutText } from "./pages";
import { openPhone, pinch, settle, sideways, SLOW, smallTargets } from "./phone";

const tap = (project: string) => (project === "pixel" ? 48 : 44);
const SHOTS = process.env.IGNI_PHONE_SHOTS;
const shot = async (page: Page, project: string, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${project}-card-${name}.png` });
};

const DIAGRAM =
  "Here is the whole path:\n\n```mermaid\nflowchart LR\n  A[Browser] --> B[Gateway] --> C[Session router] --> D[Auth middleware] --> E[Tool runner] --> F[(Transcript store)] --> G[Notifier]\n```\n\nThat is all.";

test("a plan's long paths wrap inside its card", async ({ page, backend, appUrl }, info) => {
  await openPhone(page, backend, appUrl);
  backend.pushEvent({
    type: "push_notification",
    session_id: "test-session-001",
    channel: "plan_submitted",
    payload: {
      plan: "## Refactor auth\n\n1. **`src/igni_core/core/auth/middleware/jwt_verification_with_refresh.py`**: split it.\n2. Run `pytest tests/core/auth/test_jwt_verification_with_refresh.py -q --maxfail=1`.",
      tasks: [{ content: "Extract src/igni_core/core/auth/middleware/jwt_verification_with_refresh.py", status: "pending" }],
      run_id: "run-plan",
    },
  });
  const card = page.locator(".plan-card");
  await expect(card).toBeVisible();
  await settle(page);
  await shot(page, info.project.name, "plan");
  expect(await sideways(page)).toEqual([]);
  expect(await cutText(page, ".plan-card")).toEqual([]);
  // Inside the card's own edge, not only the screen's.
  const past = await card.evaluate((el) => {
    const edge = el.getBoundingClientRect().right;
    return Array.from(el.querySelectorAll("*"))
      .filter((c) => c.getBoundingClientRect().right > edge + 1)
      .map((c) => c.textContent!.slice(0, 40));
  });
  expect(past).toEqual([]);
});

test("a diagram opens over the screen, zooms under two fingers, and closes", async ({ page, backend, appUrl }, info) => {
  await openPhone(page, backend, appUrl);
  const editor = page.getByRole("textbox", { name: "Message" });
  await editor.click();
  await editor.fill("Draw the path");
  await editor.press("Enter");
  await expect.poll(() => backend.received().find((m) => m.type === "user_message")).toBeTruthy();
  await expect(page.getByText("igni is replying…")).toBeVisible();
  const run = String(backend.received().find((m) => m.type === "user_message")!.id);
  backend.pushEvent({ type: "run_started", id: run, run_id: run, parent_run_id: null, agent_name: "igni" });
  backend.pushEvent({ type: "content_delta", id: run, text: DIAGRAM, is_thinking: false });
  backend.pushEvent({ type: "run_completed", id: run, run_id: run });
  const drawn = page.locator(".phone-diagram svg[id^=mermaid]");
  await expect(drawn).toBeVisible({ timeout: 30_000 * SLOW });
  await settle(page);
  await shot(page, info.project.name, "diagram");
  expect(await sideways(page)).toEqual([]);
  expect(await smallTargets(page, tap(info.project.name), true)).toEqual([]);

  const small = (await drawn.boundingBox())!;
  await page.touchscreen.tap(small.x + small.width / 2, small.y + small.height / 2);
  const screen = page.getByRole("dialog", { name: "Diagram" });
  await expect(screen).toBeVisible();
  const big = screen.locator(".phone-diagram-canvas > svg");
  await expect(big).toBeVisible();
  const before = (await big.boundingBox())!.width;
  await pinch(screen.locator(".phone-diagram-pane"), 80, 240);
  await expect.poll(async () => (await big.boundingBox())!.width).toBeGreaterThan(before * 2.5);
  await shot(page, info.project.name, "diagram-open");
  expect(await smallTargets(page, tap(info.project.name))).toEqual([]);
  // Let go smaller than the screen, it fits the screen again.
  await pinch(screen.locator(".phone-diagram-pane"), 300, 20);
  await expect.poll(async () => Math.round((await big.boundingBox())!.width)).toBe(Math.round(before));

  await screen.getByRole("button", { name: "Done" }).click();
  await expect(screen).toBeHidden();
  await page.getByRole("button", { name: "Open the diagram" }).click();
  await expect(screen).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(screen).toBeHidden();
});

test("a toast's button says all of it, inside the button", async ({ page, backend, appUrl }, info) => {
  await openPhone(page, backend, appUrl);
  const [window] = backend.windows.ids();
  backend.windows.extensionToasts(window, {
    title: "Scheduled task completed",
    body: "No new advisories.",
    category: "background",
    target: { kind: "schedule", label: "Scheduled tasks", params: { name: "nightly dependency audit of every service" } },
  });
  const button = page.getByRole("button", { name: /^Show ‘nightly/ });
  await expect(button).toBeVisible();
  await settle(page);
  await shot(page, info.project.name, "toast");
  const spill = await button.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const [words, box] = [range.getBoundingClientRect(), el.getBoundingClientRect()];
    return Math.max(box.top - words.top, words.bottom - box.bottom, words.right - box.right, box.left - words.left);
  });
  expect(spill).toBeLessThanOrEqual(0);
  // The toast lies over the welcome's suggestions, which are not its own.
  const small = await smallTargets(page, tap(info.project.name));
  expect(small.filter((one) => !one.startsWith("div.entity-card"))).toEqual([]);
  expect(await sideways(page)).toEqual([]);
});

test("the / menu says each command whole, a tap to a row", async ({ page, backend, appUrl }, info) => {
  await openPhone(page, backend, appUrl);
  const editor = page.getByRole("textbox", { name: "Message" });
  await editor.click();
  await editor.pressSequentially("/");
  await expect(page.getByRole("listbox", { name: "Commands" })).toBeVisible();
  await settle(page);
  await shot(page, info.project.name, "commands");
  expect(await cutText(page, ".popup-menu")).toEqual([]);
  expect(await sideways(page)).toEqual([]);
  const heights = await page.locator(".popup-menu .popup-item").evaluateAll((els) => els.map((e) => e.clientHeight));
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(tap(info.project.name));
  // "/ command" stays on one line beside the model's name.
  expect((await page.locator(".mode-badge").boundingBox())!.height).toBeLessThan(34);
});

test("a picture grows under two fingers, and goes back to fit", async ({ page, backend, appUrl }, info) => {
  const picture = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#cde"/><circle cx="600" cy="400" r="300" fill="#357"/></svg>',
  ).toString("base64");
  backend.onRpc("read_file_bytes", (args) => ({ path: String(args.path), data: picture, media_type: "image/svg+xml", size: 200 }));
  backend.onRpc("complete_files", () => ({ matches: ["design.svg"], total: 1 }));
  await openPhone(page, backend, appUrl);
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Files" }).click();
  await page.getByText("design.svg").first().click();
  const img = page.locator(".files-zoom-el");
  await expect(img).toBeVisible();
  await settle(page);
  const width = async () => (await page.locator(".files-zoom-canvas").boundingBox())!.width;
  const fit = await width();
  await pinch(page.locator(".files-zoom-pane"), 80, 240);
  await expect.poll(width).toBeGreaterThan(fit * 2.5);
  await shot(page, info.project.name, "picture");
  await pinch(page.locator(".files-zoom-pane"), 300, 20);
  await expect.poll(async () => Math.round(await width())).toBe(Math.round(fit));
  expect(await smallTargets(page, tap(info.project.name))).toEqual([]);
});
