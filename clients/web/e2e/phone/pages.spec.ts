/**
 * igni's pages on an iPhone and a Pixel: each fits the screen, says its
 * words whole, and has nothing smaller than a finger or shown only by a
 * hover. With background processes running, whose badge belongs to the
 * chat and once covered every page's icon.
 */

import { mkdirSync } from "node:fs";

import { expect, test } from "../fixtures/embed";
import { cutText, fillPages, openPage, PHONE_PAGES } from "./pages";
import { hoverOnly, openPhone, sideways, smallTargets } from "./phone";

/** The least a finger can hit on this project's phone. */
const tap = (project: string) => (project === "pixel" ? 48 : 44);
/** A folder for a picture of every page, to look at (not compared). */
const SHOTS = process.env.IGNI_PHONE_SHOTS;

for (const to of PHONE_PAGES) {
  test(`${to.name}: fits, is whole, and works by touch`, async ({ page, backend, appUrl }, info) => {
    await fillPages(page, backend);
    await openPhone(page, backend, appUrl, process.env.IGNI_PHONE_THEME === "dark" ? "dark" : "light");
    await openPage(page, backend, to);

    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: `${SHOTS}/${info.project.name}-${to.name.replaceAll(" ", "-")}.png` });
    }
    await expect.soft(page.locator(".header-status-chips")).toBeHidden();
    expect.soft(await sideways(page), "sideways").toEqual([]);
    expect.soft(await cutText(page), "cut").toEqual([]);
    expect.soft(await smallTargets(page, tap(info.project.name), true), "small").toEqual([]);
    expect.soft(await hoverOnly(page), "hover").toEqual([]);

    // And its foot, where a long page ends in its buttons.
    const scrolled = await page.evaluate(() => {
      const body = Array.from(document.querySelectorAll<HTMLElement>(".page, .page *")).find(
        (e) => e.scrollHeight > e.clientHeight + 40 && e.clientHeight > 250 && /auto|scroll/.test(getComputedStyle(e).overflowY),
      );
      if (!body) return false;
      body.scrollTop = body.scrollHeight;
      return true;
    });
    if (!scrolled) return;
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${info.project.name}-${to.name.replaceAll(" ", "-")}-foot.png` });
    expect.soft(await sideways(page), "sideways at the foot").toEqual([]);
    expect.soft(await smallTargets(page, tap(info.project.name), true), "small at the foot").toEqual([]);
  });
}
