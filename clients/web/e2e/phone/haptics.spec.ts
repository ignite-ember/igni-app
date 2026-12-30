/**
 * igni mobile's taps under the finger (src/mobile/haptics.ts): which
 * controls play one, on the iPhone (WebKit) and the Pixel (Chromium). A
 * browser has no haptics, so the page notes what it would play in
 * `window.__igniHaptics`, which these tests set up.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/embed";
import { igniServer, openPhone, openSignIn, WORK_EMAIL } from "./phone";

const played = (page: Page) => page.evaluate(() => (window as { __igniHaptics?: string[] }).__igniHaptics ?? []);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as { __igniHaptics?: string[] }).__igniHaptics = [];
  });
});

test("Send taps; another tab ticks, the open one does not", async ({ page, backend, appUrl }) => {
  await openPhone(page, backend, appUrl);
  await page.getByRole("textbox", { name: "Message" }).click();
  await page.keyboard.type("Why does the build fail?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect.poll(() => played(page)).toEqual(["tap"]);

  const tabs = page.getByRole("navigation", { name: "Main" });
  await tabs.getByRole("button", { name: "Chat" }).click();
  await tabs.getByRole("button", { name: "Files" }).click();
  await expect.poll(() => played(page)).toEqual(["tap", "select"]);
});

test("Continue taps on the sign-in screen", async ({ page, context, backend, appUrl }) => {
  await igniServer(context);
  await openSignIn(page, backend, appUrl);
  await page.getByRole("textbox", { name: "Work email or server address" }).fill(WORK_EMAIL);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect.poll(() => played(page)).toEqual(["tap"]);
});
