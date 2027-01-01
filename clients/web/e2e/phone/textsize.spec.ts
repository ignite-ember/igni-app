/**
 * Every screen with the iPhone's text at twice its size, which Apple asks
 * an app to hold: nothing runs off the side, no word of igni's own is cut.
 */
import { mkdirSync } from "node:fs";

import type { Page } from "@playwright/test";

import { applyTextSize, textSize } from "../../src/mobile/textSize";
import { expect, test } from "../fixtures/embed";
import { cutText, fillPages, openPage, PHONE_PAGES } from "./pages";
import { openPhone, settle, sideways } from "./phone";
import { PHONE_SCREENS } from "./screens";

const SHOTS = process.env.IGNI_PHONE_SHOTS;
/** iOS's body at its second accessibility size, and past it. */
const SIZES = process.env.IGNI_PHONE_TEXT ? [Number(process.env.IGNI_PHONE_TEXT)] : [34];

test.use({ viewport: { width: 375, height: 812 } });
async function grow(page: Page, px: number): Promise<void> {
  await page.evaluate(`(${applyTextSize})(document.documentElement, ${JSON.stringify(textSize(px))})`);
  await settle(page);
}

async function check(page: Page, name: string, px: number, root: string): Promise<void> {
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/big${px}-${name.replaceAll(" ", "-")}.png` });
  }
  expect.soft(await sideways(page), "sideways").toEqual([]);
  expect.soft(await cutText(page, root), "cut").toEqual([]);
  const title = page.locator("#app-header-title .page-title");
  if (root.startsWith(".page") && (await title.count()) > 0) {
    const room = await title.first().evaluate((el) => {
      const words = document.createRange();
      words.selectNodeContents(el);
      return document.querySelector("#app-header-title")!.getBoundingClientRect().right - words.getBoundingClientRect().right;
    });
    expect.soft(room, "the page's name beside its buttons").toBeGreaterThanOrEqual(0);
  }
}

for (const px of SIZES) {
  for (const to of PHONE_PAGES) {
    test(`${to.name}, text at ${px} pt`, async ({ page, backend, appUrl }) => {
      await fillPages(page, backend);
      await openPhone(page, backend, appUrl);
      await openPage(page, backend, to);
      await grow(page, px);
      await check(page, to.name, px, ".page, .ios-sheet");
    });
  }
  for (const s of PHONE_SCREENS) {
    test(`${s.name} (screen), text at ${px} pt`, async ({ page, backend, appUrl }) => {
      await openPhone(page, backend, appUrl);
      await s.open(page, backend);
      await grow(page, px);
      await check(page, `s-${s.name}`, px, "body");
    });
  }
}
