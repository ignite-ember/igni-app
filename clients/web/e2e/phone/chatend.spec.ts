/** Read further up, a chat still runs down to the message box: the down
 *  button floats over it, takes no room of its own, and goes to the end. */

import { expect, test } from "../fixtures/embed";
import { openPhone, settle, SLOW } from "./phone";

test("the down button floats over the chat", async ({ page, backend, appUrl }) => {
  await openPhone(page, backend, appUrl);
  const editor = page.getByRole("textbox", { name: "Message" });
  await editor.click();
  await editor.fill("Why does the build fail?");
  await editor.press("Enter");
  await expect(page.getByText("igni is replying…")).toBeVisible();
  const run = String(backend.received().find((m) => m.type === "user_message")!.id);
  const text = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of the answer.`).join("\n\n");
  backend.pushEvent({ type: "run_started", id: run, run_id: run, parent_run_id: null, agent_name: "igni" });
  backend.pushEvent({ type: "content_delta", id: run, text, is_thinking: false });
  backend.pushEvent({ type: "run_completed", id: run, run_id: run });
  await expect(page.getByText("Line 40 of the answer.")).toBeVisible({ timeout: 30_000 * SLOW });
  await settle(page);

  const chat = page.locator(".conversation");
  const down = page.getByRole("button", { name: "Scroll to latest" });
  const foot = () => chat.evaluate((el) => el.getBoundingClientRect().bottom);
  await chat.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(down).toBeHidden();
  const atEnd = await foot();

  await chat.evaluate((el) => {
    el.scrollTop -= 500;
  });
  await expect(down).toBeVisible();
  await settle(page);
  expect(await foot()).toBe(atEnd);

  const button = (await down.boundingBox())!;
  expect(button.y + button.height).toBeLessThan(atEnd);
  const tap = await down.evaluate((el) => parseFloat(getComputedStyle(el, "::after").height));
  expect(tap).toBeGreaterThanOrEqual(44);

  // One answer taller than the screen: to its end, not its start.
  await down.click();
  await expect.poll(() => chat.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1);
  await expect(down).toBeHidden();
});
