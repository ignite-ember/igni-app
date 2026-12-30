/**
 * igni mobile's lock (src/mobile/appLock.ts, PhoneLock.tsx), on the iPhone
 * (WebKit) and the Pixel (Chromium), in the mobile build. A browser has no
 * Face ID, so the page is handed a stand-in for the `IgniLock` plugin: it
 * notes each call, answers the unlock as the test says, and lets the test
 * send igni away and back as the phone would.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/embed";
import { axeViolations, IGNI_SERVER, igniServer, openSignIn, READY, SLOW } from "./phone";

type Answer = { unlocked: boolean; why?: string };
interface StandIn {
  __igniLockCalls: string[];
  __igniLockAnswer?: (a: Answer) => void;
  __igniLockOn: Record<string, (e?: unknown) => void>;
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as StandIn & { __igniLock: unknown };
    w.__igniLockCalls = [];
    w.__igniLockOn = {};
    w.__igniLock = {
      status: async () => ({ biometry: "faceID" }),
      unlock: ({ reason }: { reason: string }) => {
        w.__igniLockCalls.push(`unlock: ${reason}`);
        return new Promise((resolve) => (w.__igniLockAnswer = resolve));
      },
      guard: async ({ on }: { on: boolean }) => void w.__igniLockCalls.push(`guard: ${on}`),
      reveal: async () => {},
      addListener: async (event: string, listener: (e?: unknown) => void) => {
        w.__igniLockOn[event] = listener;
        return { remove: async () => {} };
      },
    };
  });
});

const calls = (page: Page) => page.evaluate(() => (window as unknown as StandIn).__igniLockCalls);
const answer = (page: Page, a: Answer) => page.evaluate((x) => (window as unknown as StandIn).__igniLockAnswer!(x), a);
const away = (page: Page) => page.evaluate(() => (window as unknown as StandIn).__igniLockOn.away());
const back = (page: Page, awayMs: number) =>
  page.evaluate((ms) => (window as unknown as StandIn).__igniLockOn.back({ awayMs: ms }), awayMs);

/** Signed in, then igni opened again: locked, as a phone opens it. */
async function openLocked(page: Page, context: Parameters<typeof igniServer>[0], backend: never, appUrl: string) {
  await igniServer(context);
  await openSignIn(page, backend, appUrl);
  await page.getByRole("textbox", { name: "Work email or server address" }).fill(IGNI_SERVER.replace("https://", ""));
  await page.getByRole("button", { name: "Continue" }).click();
  const editor = page.getByRole("textbox", { name: "Message" });
  await expect(editor).toHaveAttribute("data-placeholder", READY, { timeout: 15_000 * SLOW });
  // Signing in is the check: igni opens unlocked after it.
  await expect(page.getByRole("dialog", { name: "igni is locked" })).toHaveCount(0);
  expect(await calls(page)).toEqual(["guard: true"]);

  await page.goto(appUrl);
  await expect(page.getByRole("heading", { name: "igni is locked" })).toBeVisible({ timeout: 15_000 * SLOW });
}

test("igni opens locked, asks at once, and opens for its owner", async ({ page, context, backend, appUrl }, info) => {
  await openLocked(page, context, backend as never, appUrl);
  await expect.poll(() => calls(page)).toEqual(["guard: true", "unlock: Unlock igni"]);
  // The app under the cover is out of reach.
  expect(await page.locator("#root").evaluate((el) => (el as HTMLElement).inert)).toBe(true);

  await answer(page, { unlocked: false, why: "cancelled" });
  // Android's prompt offers whatever the phone has, so its button just unlocks.
  const unlock = page.getByRole("button", { name: info.project.name === "pixel" ? "Unlock" : "Unlock with Face ID" });
  await expect(unlock).toBeEnabled();
  expect(await axeViolations(page)).toEqual([]);

  await unlock.click();
  await expect.poll(() => calls(page)).toEqual(["guard: true", "unlock: Unlock igni", "unlock: Unlock igni"]);
  await answer(page, { unlocked: true });
  await expect(page.getByRole("heading", { name: "igni is locked" })).toHaveCount(0);
  expect(await page.locator("#root").evaluate((el) => (el as HTMLElement).inert)).toBe(false);
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
});

test("back after a moment, igni is as it was; after longer, it asks", async ({ page, context, backend, appUrl }) => {
  await openLocked(page, context, backend as never, appUrl);
  await expect.poll(() => calls(page)).toContain("unlock: Unlock igni");
  await answer(page, { unlocked: true });
  const locked = page.getByRole("heading", { name: "igni is locked" });
  await expect(locked).toHaveCount(0);

  await away(page);
  await expect(locked).toBeVisible();
  await back(page, 3_000);
  await expect(locked).toHaveCount(0);

  await away(page);
  await back(page, 60_000);
  await expect(locked).toBeVisible();
  await expect.poll(async () => (await calls(page)).filter((c) => c.startsWith("unlock")).length).toBe(2);
});

test("Settings turns the lock off once its owner says so", async ({ page, context, backend, appUrl }, info) => {
  await openLocked(page, context, backend as never, appUrl);
  await expect.poll(() => calls(page)).toContain("unlock: Unlock igni");
  await answer(page, { unlocked: true });

  await page.evaluate(async () => {
    const managed = "/src/mobile/managed.ts";
    const mod = await import(/* @vite-ignore */ managed);
    mod.openSettingsSheet();
  });
  const sheet = page.getByRole("dialog", { name: "Server" });
  const lock = sheet.getByRole("switch", {
    name: info.project.name === "pixel" ? "Require Screen Lock" : "Require Face ID",
  });
  await expect(lock).toHaveAttribute("aria-checked", "true");
  await lock.click();
  await expect.poll(() => calls(page)).toContain("unlock: Turn off igni’s lock");
  await answer(page, { unlocked: true });
  await expect(lock).toHaveAttribute("aria-checked", "false");
  expect(await page.evaluate(() => localStorage.getItem("igni.mobile.lock"))).toBe("off");

  // igni opens again unlocked.
  await page.goto(appUrl);
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute("data-placeholder", READY, {
    timeout: 15_000 * SLOW,
  });
  await expect(page.getByRole("heading", { name: "igni is locked" })).toHaveCount(0);
});
