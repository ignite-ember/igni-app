/**
 * The component gallery (``?demo=gallery``) scrolls under the wheel from
 * anywhere on the page: no component drawn open there (a menu and its
 * full-window backdrop, a toast, a dialog) may cover the page and eat
 * the wheel, and a frame that scrolls itself hands the wheel on to the
 * page at its end.
 */
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

const scrollY = (page: import("@playwright/test").Page) => page.evaluate(() => window.scrollY);

test("the gallery scrolls under the wheel from points all down the page", async ({ page }) => {
  await page.goto("/?demo=gallery");
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[data-gallery-section]").first()).toBeVisible();

  const height = await page.evaluate(() => document.scrollingElement!.scrollHeight);
  expect(height).toBeGreaterThan(5000);

  // From the top, then from a run of points further down: each wheel
  // turn moves the page, wherever the pointer is.
  const points = [
    [720, 450],
    [200, 300],
    [1200, 700],
  ] as const;
  for (const frac of [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9]) {
    await page.evaluate((y) => window.scrollTo(0, y), Math.floor((height - 900) * frac));
    for (const [x, y] of points) {
      const before = await scrollY(page);
      await page.mouse.move(x, y);
      // Over a frame that scrolls itself (a page, a menu) the wheel
      // scrolls it first and moves on to the page at its end.
      await expect
        .poll(
          async () => {
            await page.mouse.wheel(0, frac < 0.9 ? 600 : -600);
            return scrollY(page);
          },
          { timeout: 10_000, intervals: [150] },
        )
        .not.toBe(before);
    }
  }
});

test("nothing fixed inside an item covers the page", async ({ page }) => {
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
