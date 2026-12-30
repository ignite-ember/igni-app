/**
 * Every control works by touch (APP-9), on an iPhone and a Pixel: on each
 * main screen nothing a finger presses is smaller than the platform's
 * least (44 pt on iOS, 48 dp on Android, measured where a tap actually
 * lands), and nothing is shown only by a hover a finger can't make.
 */

import { expect, test } from "../fixtures/embed";
import { hold, hoverOnly, openPhone, smallTargets } from "./phone";
import { PHONE_SCREENS } from "./screens";

/** The least a finger can hit on this project's phone. */
const tap = (project: string) => (project === "pixel" ? 48 : 44);

for (const screen of PHONE_SCREENS) {
  test(`${screen.name}: every control is a tap wide, and none needs a hover`, async ({
    page,
    backend,
    appUrl,
  }, info) => {
    await openPhone(page, backend, appUrl);
    await screen.open(page, backend);
    expect(await smallTargets(page, tap(info.project.name))).toEqual([]);
    expect(await hoverOnly(page)).toEqual([]);
  });
}

test("a held message's actions are a tap wide", async ({ page, backend, appUrl }, info) => {
  await openPhone(page, backend, appUrl);
  await PHONE_SCREENS.find((s) => s.name === "conversation")!.open(page, backend);
  await hold(page, page.locator(".msg-user").first(), info.project.name === "pixel");
  await expect(page.locator(".msg-user-actions").first()).toHaveCSS("opacity", "1");
  expect(await smallTargets(page, tap(info.project.name))).toEqual([]);
});

test("a control too small, or shown only on hover, fails the checks", async ({ page, backend, appUrl }, info) => {
  await openPhone(page, backend, appUrl);
  await page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = `
      #probe-row .probe-action { opacity: 0; }
      #probe-row:hover .probe-action { opacity: 1; }
    `;
    document.head.append(style);
    const box = document.createElement("div");
    box.id = "probe-row";
    box.style.cssText =
      "position:fixed;top:300px;left:40px;z-index:2147483647;display:flex;gap:4px;padding:8px;background:#888";
    box.innerHTML =
      '<button type="button" style="width:20px;height:20px" aria-label="Tiny">·</button>' +
      '<button type="button" class="probe-action" style="width:60px;height:60px" aria-label="Archive">A</button>';
    document.body.append(box);
  });
  const small = await smallTargets(page, tap(info.project.name));
  expect(small.some((s) => s.includes('"Tiny"'))).toBe(true);
  const hovered = await hoverOnly(page);
  expect(hovered.some((s) => s.includes('"Archive" shows only on hover'))).toBe(true);
});
