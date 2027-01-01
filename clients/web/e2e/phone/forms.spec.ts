/**
 * The pages a person fills in on a phone: a scheduled task, an extension's
 * settings, a marketplace. Drawn as iOS's forms (`src/mobile/PhoneForm.tsx`),
 * they send what the desktop's do.
 */

import { expect, test } from "../fixtures/embed";
import { fillPages, openPage, PHONE_PAGES } from "./pages";
import { openPhone } from "./phone";

const at = (name: string) => PHONE_PAGES.find((p) => p.name === name)!;

test("a scheduled task is made on the phone's form", async ({ page, backend, appUrl }) => {
  await fillPages(page, backend);
  let sent: Record<string, unknown> | null = null;
  backend.onRpc("create_scheduled_task", (args) => {
    sent = args;
    return { id: "t9", description: "Check the certificates", status: "pending" };
  });
  await openPhone(page, backend, appUrl);
  await openPage(page, backend, at("a new scheduled task"));
  const form = page.getByRole("dialog", { name: "New task" });
  await expect(form).toBeVisible();

  await form.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(form.getByRole("alert")).toHaveText("Say what the task should do.");
  await form.getByRole("textbox", { name: "What to do" }).fill("Check the certificates");
  await form.getByRole("combobox", { name: "Format" }).selectOption("cron");
  await form.getByRole("textbox", { name: "Cron" }).fill("0 9 * * 1-5");
  await form.getByRole("button", { name: /^Time zone/ }).click();
  await form.getByRole("searchbox", { name: "Search time zones" }).fill("tokyo");
  await form.getByRole("radio", { name: /Tokyo/ }).click();
  await expect(form.getByRole("button", { name: /^Time zone/ })).toContainText("Tokyo, UTC+09:00");
  await form.getByRole("combobox", { name: "Retries if it fails" }).selectOption("2");
  await form.getByRole("combobox", { name: "Approvals" }).selectOption("dontAsk");
  await form.getByRole("combobox", { name: "Secrets" }).selectOption({ label: "Only these" });
  await form.getByRole("checkbox", { name: "GITHUB_TOKEN" }).click();
  await form.getByRole("button", { name: "Schedule", exact: true }).click();

  await expect.poll(() => sent).toMatchObject({
    description: "Check the certificates",
    when: "",
    cron: "0 9 * * 1-5",
    time_zone: "Asia/Tokyo",
    retries: 2,
    permission_mode: "dontAsk",
    secrets: ["GITHUB_TOKEN"],
  });
});

test("an extension's settings are changed on the phone's form", async ({ page, backend, appUrl }) => {
  await fillPages(page, backend);
  let sent: Record<string, unknown> | null = null;
  backend.onRpc("set_extension_settings", (args) => {
    sent = args;
    return { extensions: [] };
  });
  await openPhone(page, backend, appUrl);
  await openPage(page, backend, at("an extension's settings"));
  const save = page.getByRole("button", { name: "Save" });
  await expect(save).toBeDisabled();
  const every = page.getByRole("spinbutton", { name: "Check every (min)" });
  await every.fill("");
  await expect(page.getByText("Check every (min) needs a number")).toBeVisible();
  await expect(save).toBeDisabled();
  await every.fill("30");
  await page.getByRole("switch", { name: "Export on save" }).click();
  await page.getByRole("combobox", { name: "Export quality" }).selectOption({ index: 0 });
  await save.click();
  await expect.poll(() => (sent as { values?: Record<string, unknown> } | null)?.values).toBeTruthy();
  const values = Object.values((sent as unknown as { values: Record<string, unknown> }).values);
  expect(values).toContain(30);
  expect(values).toContain(false);
});

test("a marketplace is added and one removed on the phone", async ({ page, backend, appUrl }) => {
  await fillPages(page, backend);
  const asked: string[] = [];
  for (const method of ["add_marketplace", "remove_marketplace", "refresh_marketplaces"]) {
    backend.onRpc(method, (args) => {
      asked.push(`${method} ${Object.values(args).join(" ")}`.trim());
      return {};
    });
  }
  await openPhone(page, backend, appUrl);
  await openPage(page, backend, at("marketplaces"));
  await expect(page.getByRole("button", { name: "Add marketplace" })).toBeDisabled();
  await page.getByRole("textbox", { name: "Repository" }).fill("github.com/acme/plugins");
  await page.getByRole("button", { name: "Add marketplace" }).click();
  await expect.poll(() => asked.some((a) => a.includes("github.com/acme/plugins"))).toBe(true);
  await page.getByRole("button", { name: "Remove claude-plugins-official" }).click();
  await expect.poll(() => asked.some((a) => a.startsWith("remove") && a.includes("claude-plugins-official"))).toBe(true);
});

test("a typed task is asked about before it is thrown away, an empty one is not", async ({ page, backend, appUrl }) => {
  await fillPages(page, backend);
  await openPhone(page, backend, appUrl);
  await openPage(page, backend, at("a new scheduled task"));
  const form = page.getByRole("dialog", { name: "New task" });
  await form.getByRole("textbox", { name: "What to do" }).fill("Check the certificates");
  await form.getByRole("button", { name: "Cancel" }).click();
  const ask = page.getByRole("alertdialog", { name: "Discard this new task?" });
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(ask).toHaveCount(0);
  await expect(form.getByRole("textbox", { name: "What to do" })).toHaveValue("Check the certificates");
  await form.getByRole("button", { name: "Cancel" }).click();
  await ask.getByRole("button", { name: "Discard task" }).click();
  await expect(form).toHaveCount(0);
  await page.getByRole("button", { name: "Schedule a new task" }).click();
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toHaveCount(0);
});

test("a task is cancelled only once the phone has asked", async ({ page, backend, appUrl }) => {
  await fillPages(page, backend);
  const cancelled: unknown[] = [];
  backend.onRpc("cancel_scheduled_task", (args) => {
    cancelled.push(args);
    return {};
  });
  await openPhone(page, backend, appUrl);
  await openPage(page, backend, at("a scheduled task"));
  const cancel = page.locator(".entity-hero-actions").getByRole("button", { name: /^Cancel/ });
  await cancel.click();
  const ask = page.getByRole("alertdialog");
  await ask.getByRole("button", { name: "Keep it" }).click();
  await expect(ask).toHaveCount(0);
  expect(cancelled).toHaveLength(0);
  await cancel.click();
  await ask.getByRole("button", { name: "Cancel task" }).click();
  await expect.poll(() => cancelled.length).toBe(1);
});

test("the form's bar drags down to close it, and asks when something was typed", async ({ page, backend, appUrl }) => {
  await fillPages(page, backend);
  await openPhone(page, backend, appUrl);
  await openPage(page, backend, at("a new scheduled task"));
  const form = page.getByRole("dialog", { name: "New task" });
  const pull = (by: number) =>
    form.locator(".ios-nav").first().evaluate((bar, by) => {
      const r = bar.getBoundingClientRect();
      const send = (type: string, y: number) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        Object.assign(e, { touches: type === "touchend" ? [] : [{ clientX: r.left + r.width / 2, clientY: y }] });
        bar.dispatchEvent(e);
      };
      send("touchstart", r.top + 20);
      send("touchmove", r.top + 20 + by);
      send("touchend", r.top + 20 + by);
    }, by);
  await form.getByRole("textbox", { name: "What to do" }).fill("Check the certificates");
  await pull(200);
  await page.getByRole("alertdialog").getByRole("button", { name: "Keep editing" }).click();
  await expect(form).toBeVisible();
  await form.getByRole("textbox", { name: "What to do" }).fill("");
  await pull(200);
  await expect(form).toHaveCount(0);
});
