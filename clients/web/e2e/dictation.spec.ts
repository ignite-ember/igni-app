/**
 * Dictation in the Mac app: the microphone beside Send, its bars moving
 * with the voice, and the caret after the words. The Tauri shell is a
 * stand-in; the recogniser itself is checked by `clients/apple/check.sh`.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/embed";

interface StandIn {
  __TAURI__: unknown;
  __heard?: { onmessage: (m: unknown) => void };
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as StandIn;
    w.__TAURI__ = {
      core: {
        Channel: class {
          onmessage: (m: unknown) => void = () => {};
        },
        invoke: async (cmd: string, args?: { events?: StandIn["__heard"] }) => {
          if (cmd === "igni_speech_languages") return { languages: ["en-US", "uk-UA"], current: "uk-UA" };
          if (cmd === "igni_speech_start") {
            w.__heard = args!.events;
            return 1;
          }
          return null;
        },
      },
    };
  });
});

const hear = (page: Page, event: Record<string, unknown>) =>
  page.evaluate((e) => (window as unknown as StandIn).__heard!.onmessage(e), event);

/** How tall the bars stand, in all. */
const height = (page: Page) =>
  page.locator(".mic-wave i").evaluateAll((bars) => bars.reduce((sum, b) => sum + Number(getComputedStyle(b).scale.split(" ")[1]), 0));

test("the bars rise with the voice, and the words land with the caret after them", async ({ page, appUrl }, info) => {
  await page.goto(appUrl);
  const mic = page.getByRole("button", { name: "Dictate" });
  await expect(mic).toBeEnabled({ timeout: 15_000 });
  await page.locator(".composer").screenshot({ path: info.outputPath("resting.png") });
  await mic.click();
  await hear(page, { kind: "listening", language: "uk-UA" });
  // Once the bars are drawn: five at their resting fifth.
  await expect.poll(() => height(page)).toBeCloseTo(1, 1);
  const quiet = await height(page);
  await hear(page, { kind: "level", level: 0.9 });
  await expect.poll(() => height(page)).toBeGreaterThan(quiet * 2);
  await hear(page, { kind: "text", text: "Run the tests" });
  await page.locator(".composer").screenshot({ path: info.outputPath("listening.png") });

  await page.getByRole("button", { name: "Stop dictating in Ukrainian" }).click();
  await hear(page, { kind: "text", text: "Run the tests." });
  await hear(page, { kind: "ended" });
  const editor = page.getByRole("textbox", { name: "Message" });
  await expect(editor).toBeFocused();
  await page.keyboard.type(" Then stop.");
  await expect(editor).toHaveText("Run the tests. Then stop.");
});

test("with reduced motion the bars stand still", async ({ page, appUrl }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(appUrl);
  await page.getByRole("button", { name: "Dictate" }).click({ timeout: 15_000 });
  await hear(page, { kind: "listening", language: "uk-UA" });
  await expect(page.locator(".mic-wave i").first()).toHaveCSS("animation-name", "none");
});

test("a right-click on the microphone chooses the language", async ({ page, appUrl }, info) => {
  await page.goto(appUrl);
  const mic = page.getByRole("button", { name: "Dictate" });
  await mic.click({ button: "right", timeout: 15_000 });
  const menu = page.getByRole("menu", { name: "Dictation language" });
  await expect(menu.getByRole("menuitemradio", { name: "Keyboard language" })).toBeFocused();
  await page.screenshot({ path: info.outputPath("menu.png") });
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await mic.click({ button: "right" });
  await expect(menu.getByRole("menuitemradio", { name: "English", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.mouse.click(5, 300);
  await expect(menu).toHaveCount(0);
});
