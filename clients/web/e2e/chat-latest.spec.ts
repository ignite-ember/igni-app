/** The chat's down button goes to the end of the last message, also when
 *  that message is taller than the window. */

import { expect, test } from "./fixtures/embed";
import { signedInStatus } from "./fixtures/backend";
import { SLOW } from "./phone/phone";

test("the down button goes to the end of a long answer", async ({ page, backend, appUrl }) => {
  backend.onRpc("get_status", () => signedInStatus({ model_configured: true }));
  await page.goto(appUrl);
  const editor = page.getByRole("textbox", { name: "Message" });
  await expect(editor).toHaveAttribute("data-placeholder", /Message (Ember|igni)/, { timeout: 30_000 * SLOW });
  await expect(page.locator("html")).not.toHaveAttribute("data-opening", /./, { timeout: 10_000 * SLOW });
  await editor.click();
  await editor.fill("Why does the build fail?");
  await editor.press("Enter");
  await expect.poll(() => backend.received().find((m) => m.type === "user_message")).toBeTruthy();
  const run = String(backend.received().find((m) => m.type === "user_message")!.id);
  await expect(page.getByText("igni is replying…")).toBeVisible();
  const text = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of the answer.`).join("\n\n");
  backend.pushEvent({ type: "run_started", id: run, run_id: run, parent_run_id: null, agent_name: "igni" });
  backend.pushEvent({ type: "content_delta", id: run, text, is_thinking: false });
  backend.pushEvent({ type: "run_completed", id: run, run_id: run });
  await expect(page.getByText("Line 60 of the answer.")).toBeAttached({ timeout: 30_000 * SLOW });

  const chat = page.locator(".conversation");
  const down = page.getByRole("button", { name: "Scroll to latest" });
  const left = () => chat.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  await chat.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(down).toBeHidden();
  await chat.evaluate((el) => {
    el.scrollTop -= 700;
  });
  await expect(down).toBeVisible();
  await down.click();
  await expect.poll(left).toBeLessThanOrEqual(1);
  await expect(down).toBeHidden();
});
