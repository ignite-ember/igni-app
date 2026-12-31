/**
 * Dictation on igni mobile (src/mobile/speech.ts, composer/MicButton.tsx).
 * A browser has no on-device recogniser, so the page is handed a stand-in
 * for the `IgniSpeech` plugin and the test says what it hears. Android has
 * no dictation yet; there these check only that nothing shows.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/embed";
import { axeViolations, hold, openPhone, settle, smallTargets } from "./phone";

interface StandIn {
  __igniSpeech: unknown;
  __igniSpeechId: number;
  __igniSpeechCalls: string[];
  __igniSpeechHear: (event: Record<string, unknown>) => void;
}

async function withDictation(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as StandIn;
    w.__igniSpeechCalls = [];
    const note = (name: string) => async ({ id }: { id: number }) => {
      w.__igniSpeechId = id;
      w.__igniSpeechCalls.push(name);
    };
    w.__igniSpeech = {
      languages: async () => ({ languages: ["en-US", "uk-UA"], current: "uk-UA" }),
      start: note("start"),
      stop: note("stop"),
      cancel: note("cancel"),
      addListener: async (_name: string, on: (e: Record<string, unknown>) => void) => {
        w.__igniSpeechHear = on;
      },
      // A Capacitor plugin answers any name, `then` too, and never settles:
      // waited for as if a promise, it would hold `stop` back for good.
      then: () => {},
    };
  });
}

const calls = (page: Page) => page.evaluate(() => (window as unknown as StandIn).__igniSpeechCalls);
const hear = (page: Page, event: Record<string, unknown>) =>
  page.evaluate((e) => {
    const w = window as unknown as StandIn;
    w.__igniSpeechHear({ id: w.__igniSpeechId, ...e });
  }, event);

test("a phone without dictation shows no microphone", async ({ page, backend, appUrl }) => {
  await openPhone(page, backend, appUrl);
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Dictate" })).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`dictate, see the words, send them: ${theme}`, async ({ page, backend, appUrl }, info) => {
    await withDictation(page);
    await openPhone(page, backend, appUrl, theme);
    const least = info.project.name === "pixel" ? 48 : 44;
    const mic = page.getByRole("button", { name: "Dictate" });
    await expect(mic).toBeVisible();
    expect(await smallTargets(page, least)).toEqual([]);
    const resting = (await mic.boundingBox())!;
    await page.locator(".composer").screenshot({ path: info.outputPath("resting.png") });

    await mic.click();
    await expect.poll(() => calls(page)).toEqual(["start"]);
    await hear(page, { kind: "listening", language: "uk-UA" });
    await hear(page, { kind: "level", level: 0.8 });
    await hear(page, { kind: "text", text: "Why does the build fail?" });
    const editor = page.getByRole("textbox", { name: "Message" });
    await expect(editor).toHaveText("Why does the build fail?");
    const stop = page.getByRole("button", { name: "Stop dictating in Ukrainian" });
    await expect(stop).toHaveAttribute("aria-pressed", "true");
    // Nothing moves under the finger, and Send stays a tap apart.
    expect(await stop.boundingBox()).toEqual(resting);
    expect(await smallTargets(page, least)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
    // No keyboard: the words are not typed.
    await expect(editor).not.toBeFocused();
    await page.locator(".composer").screenshot({ path: info.outputPath("listening.png") });

    // Off at the tap, before the last words are in.
    await stop.click();
    await expect(mic).toHaveAttribute("aria-pressed", "false");
    await expect.poll(() => calls(page)).toEqual(["start", "stop"]);
    await hear(page, { kind: "text", text: "Why does the build fail?" });
    await hear(page, { kind: "ended" });
    await expect(editor).not.toBeFocused();
    expect(await calls(page)).toEqual(["start", "stop"]);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator(".msg-user").last()).toContainText("Why does the build fail?");
    await expect(editor).toHaveText("");
  });
}

test("a held microphone chooses the language", async ({ page, backend, appUrl }, info) => {
  await withDictation(page);
  await openPhone(page, backend, appUrl);
  const pixel = info.project.name === "pixel";
  await hold(page, page.getByRole("button", { name: "Dictate" }), pixel);
  const menu = page.getByRole("menu", { name: "Dictation language" });
  await expect(menu).toBeVisible();
  await settle(page);
  expect(await smallTargets(page, pixel ? 48 : 44)).toEqual([]);
  expect(await axeViolations(page)).toEqual([]);
  await page.screenshot({ path: info.outputPath("menu.png") });
  // A tap right after a hold is taken for the finger lifting (longPress.ts).
  await page.waitForTimeout(600);
  await menu.getByRole("menuitemradio", { name: "Ukrainian", exact: true }).click();
  await expect(menu).toHaveCount(0);
  // The hold only opened the menu: nothing listens.
  expect(await calls(page)).toEqual([]);
});

test("why it could not listen is said in full", async ({ page, backend, appUrl }) => {
  await withDictation(page);
  await openPhone(page, backend, appUrl);
  await page.getByRole("button", { name: "Dictate" }).click();
  await expect.poll(() => calls(page)).toEqual(["start"]);
  await hear(page, { kind: "failed", reason: "unsupported" });
  const why = page.getByText("This device can't recognise speech in your language.");
  await expect(why).toBeVisible();
  const cut = await why.evaluate((el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 1);
  expect(cut, "the message is cut off").toBe(false);
});
