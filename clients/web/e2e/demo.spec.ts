/**
 * End-to-end tests for the ``?demo=team`` chat sandbox.
 *
 * The demo (``src/dev/OrchestrateDemo.tsx``) renders every chat-item
 * kind, the orchestrate team-progress card, and the HitlDialog
 * approval flow through the real components but with hardcoded mock
 * data. That makes it the ideal target for browser tests: deterministic
 * (no backend, no network), exhaustive (every renderable surface is
 * present), and self-documenting (each scenario's title declares
 * what it's exercising).
 *
 * Tests are structured around three concerns:
 *
 *   1. Layout boot — header, nav, stage all mount.
 *   2. Scenario coverage — every nav button renders something
 *      distinctive (no silent regressions in any single scenario).
 *   3. Interactions — HITL allow/reject flow, tool-card expand,
 *      tool-window scroll containment.
 *
 * Backend-coupled flows (real chat send, streaming, file ops) need
 * their own fixture — out of scope here.
 */

import { test, expect, type Page } from "@playwright/test";

async function gotoDemo(page: Page) {
  await page.goto("/?demo=team");
  // Wait for the nav to mount — every scenario button shows up
  // at the same moment React renders.
  await expect(page.getByRole("heading", { name: /Team progress/i })).toBeVisible();
}

async function selectScenario(page: Page, tab: string) {
  await page.getByRole("button", { name: tab }).click();
  // The description paragraph updates on click — wait for the new
  // scenario's tab to become the active one so we don't race the
  // stage re-render.
  await expect(
    page.locator(".demo-tabs .page-tab.active").filter({ hasText: tab }),
  ).toBeVisible();
}

test.describe("demo page boot", () => {
  test("mounts header, nav, and stage", async ({ page }) => {
    await gotoDemo(page);
    await expect(page.locator(".demo-shell")).toBeVisible();
    await expect(page.locator(".demo-tabs")).toBeVisible();
    await expect(page.locator(".demo-stage")).toBeVisible();
    // The default scenario (first one in the array) should be active
    // and its description text should be in the .demo-desc paragraph.
    const activeBtn = page.locator(".demo-tabs .page-tab.active");
    await expect(activeBtn).toHaveCount(1);
  });

  test("every scenario button renders without error", async ({ page }) => {
    await gotoDemo(page);
    const buttons = page.locator(".demo-tabs .page-tab");
    const count = await buttons.count();
    expect(count).toBeGreaterThanOrEqual(10);
    // Click through each scenario in order. The stage column should
    // always have at least one rendered child — empty would mean a
    // scenario broke its own rendering pipeline.
    for (let i = 0; i < count; i++) {
      await buttons.nth(i).click();
      await expect(page.locator(".demo-stage .col > *").first()).toBeVisible();
    }
  });
});

test.describe("orchestrate scenarios", () => {
  test("broadcast — three specialists, mid-flight", async ({ page }) => {
    await gotoDemo(page);
    await selectScenario(page, "Three specialists");
    // The orchestrate card renders one form per started agent, each
    // the conversation's own activity group.
    await expect(page.locator(".orch-agent-form")).toHaveCount(3);
    await expect(page.locator(".activity-group-label").nth(0)).toHaveText(/security/);
    await expect(page.locator(".activity-group-label").nth(1)).toHaveText(/qa/);
    await expect(page.locator(".activity-group-label").nth(2)).toHaveText(/reviewer/);
  });

  test("one specialist errored — error styling propagates", async ({ page }) => {
    await gotoDemo(page);
    await selectScenario(page, "One errored");
    // The failure reads the way a single agent's does: a failed step
    // and the red failure chip in the form's head.
    await expect(page.locator(".activity-chip.activity-failed").first()).toBeVisible();
    await expect(page.locator(".activity-step.state-failed").first()).toBeVisible();
  });

  test("paused-for-approval — the agent's form stays live", async ({ page }) => {
    await gotoDemo(page);
    await selectScenario(page, "Paused");
    // A paused agent is still on its step, so its form is live the
    // way a running turn's is.
    await expect(page.locator(".activity-live-dot").first()).toBeVisible();
  });
});

test.describe("stream scenarios", () => {
  test("edit tools — diff rows render with add/del classes", async ({ page }) => {
    await gotoDemo(page);
    await selectScenario(page, "Edit tools");

    // The edit-tools scenario has four tool cards (3 successful edits
    // + 1 error). The error variant uses ``status === "error"`` which
    // styles the status dot differently.
    const toolCards = page.locator(".tool-card");
    await expect(toolCards.first()).toBeVisible();
    const cardCount = await toolCards.count();
    expect(cardCount).toBeGreaterThanOrEqual(4);

    // Click the first tool card to expand and reveal the diff table.
    await toolCards.first().locator(".tool-card-header").click();
    await expect(page.locator(".diff-table").first()).toBeVisible();
    // Diff rows are classed ``add`` / ``del`` based on the +/- prefix.
    await expect(page.locator(".diff-table .add").first()).toBeVisible();
    await expect(page.locator(".diff-table .del").first()).toBeVisible();
  });

  test("kitchen sink — every chat item kind is present", async ({ page }) => {
    await gotoDemo(page);
    await selectScenario(page, "Kitchen sink");

    // Spot-check one representative selector per kind.
    await expect(page.locator(".msg-user").first()).toBeVisible();
    await expect(page.locator(".msg-assistant").first()).toBeVisible();
    await expect(page.locator(".tool-card").first()).toBeVisible();
    await expect(page.locator(".shell-output").first()).toBeVisible();
    await expect(page.locator(".loop-iteration").first()).toBeVisible();
    await expect(page.locator(".compact-card").first()).toBeVisible();
    await expect(page.locator(".msg-info").first()).toBeVisible();
    await expect(page.locator(".msg-error").first()).toBeVisible();
    await expect(page.locator(".thinking-toggle").first()).toBeVisible();
    await expect(page.locator(".agent-dispatch").first()).toBeVisible();
  });

  test("tool states — running, done, and error dots all render", async ({ page }) => {
    await gotoDemo(page);
    await selectScenario(page, "Tool states");
    await expect(page.locator(".tool-status.running")).toHaveCount(1);
    await expect(page.locator(".tool-status.error")).toHaveCount(1);
    // ``done`` is the largest set (two completed tools + the agent-
    // badged one); just confirm at least one exists.
    await expect(page.locator(".tool-status.done").first()).toBeVisible();
    // The ``rg`` call carries an ``agentName`` badge — the only
    // place that classname appears in the demo.
    await expect(page.locator(".tool-agent-badge")).toContainText("reviewer");
  });

  test("long thinking block — expand/collapse toggle works", async ({ page }) => {
    await gotoDemo(page);
    await selectScenario(page, "Long thinking");
    const toggle = page.locator(".thinking-toggle").first();
    await expect(toggle).toBeVisible();
    // Body hidden until clicked.
    await expect(page.locator(".msg-thinking")).toHaveCount(0);
    await toggle.click();
    await expect(page.locator(".msg-thinking")).toBeVisible();
    await toggle.click();
    await expect(page.locator(".msg-thinking")).toHaveCount(0);
  });
});

test.describe("HITL approval flow", () => {
  test("single approval — dialog renders and step counter is absent", async ({ page }) => {
    await gotoDemo(page);
    await selectScenario(page, "One approval");
    await expect(page.locator(".hitl-card")).toBeVisible();
    // Single requirement → no 1/N counter shown.
    await expect(page.locator(".hitl-card .dialog-title")).not.toContainText("/");
    // The four standard action buttons.
    await expect(page.getByRole("button", { name: "Allow once" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Always allow" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Allow similar" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Reject" })).toBeVisible();
  });

  test("batched approvals — step counter walks 1/3 → 2/3 → 3/3", async ({ page }) => {
    await gotoDemo(page);
    await selectScenario(page, "Three approvals");
    const title = page.locator(".hitl-card .dialog-title");
    await expect(title).toContainText("1/3");

    // Auto-dismiss the ``alert`` the demo's ``onResolve`` fires when
    // the batch finishes — Playwright pauses execution on dialogs
    // otherwise.
    page.on("dialog", (d) => d.dismiss());

    await page.getByRole("button", { name: "Allow once" }).click();
    await expect(title).toContainText("2/3");
    await page.getByRole("button", { name: "Allow once" }).click();
    await expect(title).toContainText("3/3");
  });

  test("team + HITL — orchestrate card + dialog coexist", async ({ page }) => {
    await gotoDemo(page);
    await selectScenario(page, "Team paused");
    // The team-progress card AND the HITL dialog should both be on
    // screen — the live UX is "team running, one branch paused".
    await expect(page.locator(".orchestrate-head")).toBeVisible();
    await expect(page.locator(".hitl-card")).toBeVisible();
    // The paused sub-agent is still on its step, so its form is live.
    await expect(page.locator(".orch-agent-form")).toHaveCount(3);
    await expect(page.locator(".activity-live-dot").first()).toBeVisible();
  });
});

test.describe("layout robustness", () => {
  test("wall-of-tools scenario keeps the agent card bounded", async ({ page }) => {
    await gotoDemo(page);
    await selectScenario(page, "30 tool calls");
    // The agent's form opens with its agent, and its tool calls
    // scroll inside it rather than growing the card.
    const body = page.locator(".orch-agent-form .activity-body").first();
    await expect(body).toBeVisible();
    // 30 tool cards inside the body — confirmed by count.
    await expect(body.locator(".tool-card")).toHaveCount(30);
    // The body is taller than its viewport — it must scroll
    // INTERNALLY (not push the parent), which means scrollHeight >
    // clientHeight on the body element.
    const overflows = await body.evaluate(
      (el: HTMLElement) => el.scrollHeight > el.clientHeight,
    );
    expect(overflows).toBeTruthy();
  });
});
