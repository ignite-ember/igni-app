/**
 * Every main screen of igni mobile fits the phone: nothing scrolls
 * sideways and nothing runs off the right edge (APP-8). On an iPhone
 * (WebKit) and a Pixel (Chromium), in the mobile build.
 */

import { expect, test } from "../fixtures/embed";
import { openPhone, sideways } from "./phone";
import { PHONE_SCREENS } from "./screens";

for (const screen of PHONE_SCREENS) {
  test(`${screen.name} fits the phone's width`, async ({ page, backend, appUrl }) => {
    await openPhone(page, backend, appUrl);
    await screen.open(page, backend);
    const found = await sideways(page);
    expect(found, found.join("\n")).toEqual([]);
  });
}

test("a row wider than the phone fails the check", async ({ page, backend, appUrl }) => {
  // The check itself, so a broken one cannot pass every screen.
  await openPhone(page, backend, appUrl);
  await page.evaluate(() => {
    // On top of everything, mid-screen, as a real row would be.
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;top:280px;left:0;right:0;z-index:2147483647;background:#fff";
    const row = document.createElement("nav");
    row.style.cssText = "display:flex;overflow-x:auto;height:44px";
    row.innerHTML = Array.from({ length: 12 }, (_, i) => `<a href="#" style="flex:none;padding:12px 24px">Section ${i + 1}</a>`).join("");
    const wide = document.createElement("div");
    wide.style.cssText = "width:640px;height:44px";
    wide.textContent = "too wide";
    box.append(row, wide);
    document.body.append(box);
  });
  const found = await sideways(page);
  expect(found.some((f) => f.includes("scrolls sideways"))).toBe(true);
  expect(found.some((f) => f.includes("past the right edge"))).toBe(true);
});

test("the commands row swipes, and the chat around it stays put", async ({ page, backend, appUrl }) => {
  // The one row allowed to scroll sideways (SWIPES); its cards' hidden
  // descriptions once escaped it and panned the whole conversation.
  await openPhone(page, backend, appUrl);
  const row = page.locator(".welcome-caps");
  const widths = await row.evaluate((el) => ({ row: el.scrollWidth, shown: el.clientWidth }));
  expect(widths.row).toBeGreaterThan(widths.shown);
  const conversation = page.locator(".conversation");
  const panned = await conversation.evaluate((el) => {
    el.scrollLeft = 200;
    return el.scrollLeft;
  });
  expect(panned, "the conversation pans sideways").toBe(0);
});

test("the cat sits on its spot in the empty chat, though a row under it comes late", async ({ page, backend, appUrl }) => {
  await openPhone(page, backend, appUrl);
  const top = (selector: string) => page.locator(selector).evaluate((el) => el.getBoundingClientRect().top);
  const apart = async () => Math.abs((await top(".phone-cat-fur")) - (await top(".welcome-cat-spot")));
  await expect.poll(apart).toBeLessThan(0.5);

  // The welcome is centred over what is under it, so this moves the spot.
  const before = await top(".welcome-cat-spot");
  await page.locator(".conversation").evaluate((el) => {
    el.style.marginBottom = "40px";
  });
  await expect.poll(() => top(".welcome-cat-spot")).toBeLessThan(before - 5);
  await expect.poll(apart).toBeLessThan(0.5);
});
