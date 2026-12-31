/**
 * The desktop's cat: in the empty chat, in place of igni's mark, then on
 * the composer's top edge once the chat has a message.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/embed";

const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;

test("the cat goes from the empty chat to the composer, and the account menu hides it", async ({ page, appUrl }, info) => {
  await page.goto(appUrl);
  await expect(page.locator(".welcome-cat-spot")).toBeVisible({ timeout: 15_000 });
  const cat = page.locator(".chat-cat .bot-avatar");
  const apart = async () => Math.abs((await cat.boundingBox())!.y - (await box(page, ".welcome-cat-spot")).y);
  await expect.poll(apart).toBeLessThan(1);
  await page.waitForTimeout(800);
  await page.screenshot({ path: info.outputPath("empty.png") });

  const editor = page.getByRole("textbox", { name: "Message" });
  await editor.fill("Reply with exactly HELLO");
  await editor.press("Enter");
  await expect(page.locator(".welcome")).toHaveCount(0);
  // Sitting: its feet, at 86 % of its height, on the composer's edge.
  const off = async () => {
    const c = (await cat.boundingBox())!;
    return Math.abs(c.y + 0.86 * c.height - (await box(page, ".composer")).y);
  };
  await expect.poll(off).toBeLessThan(1);
  await page.waitForTimeout(800);
  await page.screenshot({ path: info.outputPath("chat.png") });

  // It follows the composer as the message grows, and takes no click.
  await editor.fill("one\ntwo\nthree\nfour");
  await expect.poll(off).toBeLessThan(1);
  const c = (await cat.boundingBox())!;
  const under = await page.evaluate(
    ([x, y]) => !!document.elementFromPoint(x, y)?.closest(".chat-cat"),
    [c.x + c.width / 2, c.y + c.height / 2],
  );
  expect(under).toBe(false);

  await page.locator(".sidebar-footer .chip").first().click();
  await expect(page.getByText("Cat in the chat")).toBeVisible();
  await page.screenshot({ path: info.outputPath("menu.png") });
  await page.locator(".account-menu-theme", { hasText: "Cat in the chat" }).getByRole("switch").click();
  await expect(cat).toHaveCount(0);
});

test("the cat lands on its spot however slowly the welcome slides in", async ({ page, appUrl }) => {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const slow = document.createElement("style");
      slow.textContent = ".col > * { animation-duration: 1.5s !important; }";
      document.head.append(slow);
    });
  });
  await page.goto(appUrl);
  await expect(page.locator(".welcome-cat-spot")).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(2000);
  const [cat, spot] = [await box(page, ".chat-cat .bot-avatar"), await box(page, ".welcome-cat-spot")];
  expect(Math.abs(cat.y - spot.y)).toBeLessThan(0.5);
});
