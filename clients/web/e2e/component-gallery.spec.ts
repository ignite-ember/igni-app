/**
 * The component gallery (``?demo=gallery``) scrolls under the wheel from
 * anywhere on the page: no component drawn open there (a menu and its
 * full-window backdrop, a toast, a dialog) may cover the page and eat
 * the wheel. Every item's stage is the containing block of its
 * `position: fixed` children, which is what this holds.
 */
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

const scrollY = (page: import("@playwright/test").Page) => page.evaluate(() => window.scrollY);

test("the gallery scrolls under the wheel from points all down the page", async ({ page }) => {
  // The page is very long and this wheel's steps are small: give the
  // test room rather than the 30 s default.
  test.setTimeout(180_000);
  await page.goto("/?demo=gallery");
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[data-gallery-section]").first()).toBeVisible();

  const height = await page.evaluate(() => document.scrollingElement!.scrollHeight);
  expect(height).toBeGreaterThan(5000);

  // A few points down the page, and a couple of pointer places: each
  // wheel turn must move the page, wherever the pointer is.
  for (const frac of [0, 0.35, 0.7]) {
    await page.evaluate((y) => window.scrollTo(0, y), Math.floor((height - 900) * frac));
    for (const [x, y] of [
      [720, 450],
      [200, 300],
    ]) {
      const before = await scrollY(page);
      await page.mouse.move(x, y);
      // Over a frame that scrolls itself (a page, a menu) the wheel
      // scrolls it first and moves on to the page at its end.
      await expect
        .poll(
          async () => {
            await page.mouse.wheel(0, 600);
            return scrollY(page);
          },
          { timeout: 20_000, intervals: [200] },
        )
        .not.toBe(before);
    }
  }
});

test("nothing fixed inside an item covers the page", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/?demo=gallery");
  await page.waitForLoadState("networkidle");
  // A fixed element that escaped its stage would span the window.
  const escaped = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".gallery-body *")]
      .filter((el) => getComputedStyle(el).position === "fixed")
      .filter((el) => !el.closest(".gallery-item-stage"))
      .map((el) => el.className),
  );
  expect(escaped).toEqual([]);
});
