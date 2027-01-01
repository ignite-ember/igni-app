/** The menus that offer a choice, as iOS draws them: rows a finger hits,
 *  one checkmark, before the picked one, and the whole menu on screen. */

import { expect, test } from "../fixtures/embed";
import { fillPages, openPage, PHONE_PAGES } from "./pages";
import { openPhone, settle } from "./phone";

const at = (name: string) => PHONE_PAGES.find((p) => p.name === name)!;
const REGISTRY = { registry: { "test-model": {}, "claude-sonnet-5-6": {}, "gpt-5": {} }, default: "test-model" };

const MENUS = [
  { name: "the model", button: /^test-model/, page: null, picked: 1 },
  { name: "the permission mode", button: /^Execute/, page: null, picked: 1 },
  { name: "the project", button: /^test-project/, page: null, picked: 1 },
  { name: "a page's filter", button: "Source", page: "agents", picked: 1 },
  // Filter and Sort in one, so the bar holds no more than three buttons.
  { name: "a filter with the sort under it", button: "Filter", page: "mcp servers", picked: 2 },
];

for (const m of MENUS) {
  test(`${m.name}: an iOS menu`, async ({ page, backend, appUrl }, info) => {
    await fillPages(page, backend);
    backend.onRpc("get_model_registry", () => REGISTRY);
    await openPhone(page, backend, appUrl);
    if (m.page) await openPage(page, backend, at(m.page));
    await page.locator("#app-header-actions, .main").getByRole("button", { name: m.button }).last().click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await settle(page);

    const box = (await menu.boundingBox())!;
    const { width, height } = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(8);
    expect(box.x + box.width).toBeLessThanOrEqual(width - 8);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(height);

    const seen = await menu.evaluate((el) => {
      const rows = Array.from(el.querySelectorAll<HTMLElement>(".control-menu-item, .popup-item"));
      return {
        heights: rows.map((r) => r.getBoundingClientRect().height),
        ours: rows.filter((r) => getComputedStyle(r, "::before").content !== "none").length,
        desktops: Array.from(el.querySelectorAll("svg")).filter((s) => s.getBoundingClientRect().width > 0).length,
      };
    });
    expect(Math.min(...seen.heights)).toBeGreaterThanOrEqual(info.project.name === "pixel" ? 48 : 44);
    expect(seen.ours).toBe(m.picked);
    expect(seen.desktops).toBe(0);
  });
}
