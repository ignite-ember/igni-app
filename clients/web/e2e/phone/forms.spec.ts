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
  await expect(page.locator(".app-header .page-title")).toHaveText("New task");

  await page.getByRole("button", { name: "Schedule" }).click();
  await expect(page.getByRole("alert")).toHaveText("Say what the task should do.");
  await page.getByRole("textbox", { name: "What to do" }).fill("Check the certificates");
  await page.getByRole("tab", { name: "Cron" }).click();
  await page.getByRole("textbox", { name: "Cron expression" }).fill("0 9 * * 1-5");
  const zone = page.getByRole("combobox", { name: "Time zone" });
  await zone.click();
  await zone.fill("tokyo");
  await page.getByRole("option", { name: /Asia\/Tokyo/ }).click();
  await page.getByRole("combobox", { name: "Retries if it fails" }).selectOption("2");
  await page.getByRole("radio", { name: /^Don't ask/ }).click();
  await page.getByRole("radio", { name: /^Only these/ }).click();
  await page.getByRole("checkbox", { name: "GITHUB_TOKEN" }).click();
  await page.getByRole("button", { name: "Schedule" }).click();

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
