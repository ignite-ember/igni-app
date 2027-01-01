/** The app's opening, frame by frame: the cat is seen in the middle of the
 *  screen, then at its place, and nowhere between; and never at its big
 *  size at its small place. */

import { expect, test } from "../fixtures/embed";
import { signedInStatus } from "../fixtures/backend";
import { SLOW } from "./phone";

interface Seen {
  x: number;
  y: number;
  width: number;
}

test("the cat goes in the middle and comes in at its place", async ({ page, backend, appUrl }) => {
  backend.onRpc("get_status", () => signedInStatus({ model_configured: true }));
  await page.addInitScript(() => {
    const seen: unknown[] = [];
    (window as unknown as { seen: unknown[] }).seen = seen;
    const look = () => {
      const cat = document.querySelector<HTMLElement>(".phone-cat-fur > *");
      if (cat) {
        let shown = 1;
        for (let el: HTMLElement | null = cat; el; el = el.parentElement) shown *= Number(getComputedStyle(el).opacity);
        const r = cat.getBoundingClientRect();
        if (shown > 0.02) seen.push({ x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width });
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.goto(appUrl);
  await expect(page.locator("html")).toHaveAttribute("data-opening", "in", { timeout: 30_000 * SLOW });
  await expect(page.locator("html")).not.toHaveAttribute("data-opening", /./, { timeout: 10_000 * SLOW });
  await page.waitForTimeout(500);

  const seen = await page.evaluate(() => (window as unknown as { seen: Seen[] }).seen);
  const { width, height } = page.viewportSize()!;
  const place = seen.at(-1)!;
  const near = (a: Seen, x: number, y: number) => Math.hypot(a.x - x, a.y - y) < 3;
  const middle = seen.filter((s) => near(s, width / 2, height / 2));
  expect(middle.length).toBeGreaterThan(0);
  // Else the two places are one, and there is nothing to see.
  expect(near(place, width / 2, height / 2)).toBe(false);
  const elsewhere = seen.filter((s) => !near(s, width / 2, height / 2));
  expect(elsewhere.filter((s) => !near(s, place.x, place.y) || Math.abs(s.width - place.width) > 1)).toEqual([]);
});
