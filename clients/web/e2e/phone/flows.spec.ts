/**
 * igni mobile's main flows, by touch, on an iPhone (WebKit) and a Pixel
 * (Chromium), in the mobile build against the fixture backend (APP-8):
 * a message out, the chats by a swipe, the tab bar, an approval answered
 * both ways, the Server sheet, and a task followed, answered, stopped and
 * its file read (APP-10).
 */

import { expect, test } from "../fixtures/embed";
import { hold, openPhone, PAUSED, PHONE_CHATS, settle, swipe } from "./phone";
import { finishTask, PHONE_SCREENS, startTask, TASK_FILE } from "./screens";

test("a message goes out from the composer's Send", async ({ page, backend, appUrl }) => {
  await openPhone(page, backend, appUrl);
  await page.getByRole("textbox", { name: "Message" }).click();
  await page.keyboard.type("Why does the build fail?");
  await page.getByRole("button", { name: "Send" }).click();

  await expect
    .poll(() => backend.received().find((m) => m.type === "user_message")?.text)
    .toBe("Why does the build fail?");
  await expect(page.locator(".conversation").getByText("Why does the build fail?")).toBeVisible();
});

test("a swipe right shows the chats, and a swipe left puts them away", async ({ page, backend, appUrl }) => {
  await openPhone(page, backend, appUrl);
  const width = page.viewportSize()!.width;

  await swipe(page, 24, width - 40);
  await expect(page.getByRole("button", { name: "Hide chats" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "New chat", exact: true })).toBeVisible();
  await settle(page);

  // The chat peeks out at the right; a swipe on it brings it back.
  await swipe(page, width - 24, 40);
  await expect(page.getByRole("button", { name: "Show chats" })).toHaveAttribute("aria-pressed", "false");
});

test("the card is ready before it has to move, and a scroll or a tap leaves nothing behind", async ({
  page,
  backend,
  appUrl,
}) => {
  await openPhone(page, backend, appUrl);
  // One finger from (100, 330) through `moves`, then up; what the page
  // was after each: ready to move, and moved.
  const touch = (moves: [number, number][]) =>
    page.evaluate((moves) => {
      const target = document.elementFromPoint(100, 330)!;
      const fire = (type: string, x: number, y: number) => {
        const p = { identifier: 1, target, clientX: x, clientY: y };
        const down = type === "touchend" ? [] : [p];
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperties(event, {
          touches: { value: down },
          targetTouches: { value: down },
          changedTouches: { value: [p] },
        });
        target.dispatchEvent(event);
        const ready = document.documentElement.classList.contains("phone-chats-dragging");
        return `${ready ? "ready" : "idle"}${document.querySelector<HTMLElement>(".main")!.style.transform ? " moved" : ""}`;
      };
      const seen = [fire("touchstart", 100, 330), ...moves.map(([x, y]) => fire("touchmove", x, y))];
      const [x, y] = moves[moves.length - 1];
      return [...seen, fire("touchend", x, y)];
    }, moves);

  // A few pixels sideways, and lifted: a tap.
  expect(await touch([[101, 330], [103, 330]])).toEqual(["idle", "idle", "ready", "idle"]);
  // A few pixels sideways, then down the page: a scroll.
  expect(await touch([[103, 330], [103, 380]])).toEqual(["idle", "ready", "idle", "idle"]);
  // A swipe: ready first, then moved.
  expect((await touch([[103, 330], [160, 330]])).slice(0, 3)).toEqual(["idle", "ready", "ready moved"]);
});

test("the search's Clear empties it", async ({ page, backend, appUrl }) => {
  await openPhone(page, backend, appUrl);
  // An empty chat has nothing to search.
  await page.getByRole("textbox", { name: "Message" }).fill("Why does the build fail?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByRole("button", { name: "Find in conversation" }).click({ timeout: 10_000 });
  const field = page.getByRole("searchbox", { name: "Search This Chat" });
  await field.fill("webhook");
  await page.getByRole("button", { name: "Clear text" }).click({ timeout: 5000 });
  await expect(field).toHaveValue("");
});

test("the tab bar opens each page, and Chat comes back", async ({ page, backend, appUrl }) => {
  await openPhone(page, backend, appUrl);
  const tabs = page.getByRole("navigation", { name: "Main" });
  for (const name of ["Files", "Terminal", "Inbox", "Chat"]) {
    const tab = tabs.getByRole("button", { name });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-current", "page");
  }
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
});

test("Allow once answers the approval", async ({ page, backend, appUrl }) => {
  await openPhone(page, backend, appUrl);
  backend.pushEvent(PAUSED);
  const ask = page.getByRole("region", { name: "Allow Run command?" });
  await expect(ask).toBeVisible();
  await expect(ask.getByText("rm -rf build && npm run build")).toBeVisible();

  await ask.getByRole("button", { name: "Allow once" }).click();
  await expect(ask).toHaveCount(0);
  const batch = () => backend.received().find((m) => m.type === "hitl_response_batch");
  await expect.poll(() => batch()?.decisions).toEqual([{ requirement_id: "req-1", action: "confirm", choice: "once" }]);
  // The composer is back for the next message.
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
});

test("Reject answers the approval", async ({ page, backend, appUrl }) => {
  await openPhone(page, backend, appUrl);
  backend.pushEvent(PAUSED);
  const ask = page.getByRole("region", { name: "Allow Run command?" });
  await ask.getByRole("button", { name: "Reject" }).click();
  await expect(ask).toHaveCount(0);
  const batch = () => backend.received().find((m) => m.type === "hitl_response_batch");
  await expect
    .poll(() => (batch()?.decisions as unknown[] | undefined)?.[0])
    .toMatchObject({ requirement_id: "req-1", action: "reject" });
});

test("the Server sheet opens from the account menu, and Done closes it", async ({ page, backend, appUrl }) => {
  await openPhone(page, backend, appUrl);
  await swipe(page, 24, page.viewportSize()!.width - 40);
  await expect(page.getByRole("button", { name: "Hide chats" })).toHaveAttribute("aria-pressed", "true");
  await settle(page);

  await page.getByTitle(/^Account/).click();
  await page.getByRole("button", { name: /^Server/ }).click();
  const sheet = page.getByRole("dialog", { name: "Server" });
  await expect(sheet.getByRole("textbox", { name: "Gateway address" })).toBeVisible();
  await expect(sheet.getByText("No organization manages igni on this phone.")).toBeVisible();

  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toHaveCount(0);
});

test("holding your message shows Edit and Delete, and a touch elsewhere puts them away", async ({
  page,
  backend,
  appUrl,
}, info) => {
  // A message can be edited once its turn is over: the conversation
  // screen sends one and plays the reply to its end.
  await openPhone(page, backend, appUrl);
  await PHONE_SCREENS.find((s) => s.name === "conversation")!.open(page, backend);
  const message = page.locator(".msg-user").filter({ hasText: "Why does the build fail?" });
  const actions = message.locator(".msg-user-actions");
  await expect(actions).toHaveCSS("opacity", "0");

  await hold(page, message, info.project.name === "pixel");
  await expect(actions).toHaveCSS("opacity", "1");
  await expect(actions.getByRole("button", { name: "Edit message" })).toBeVisible();
  await expect(actions.getByRole("button", { name: "Delete message" })).toBeVisible();

  // A touch on the reply, away from the message.
  const reply = await page.getByText("The tests pass.").boundingBox();
  await swipe(page, reply!.x + 10, reply!.x + 10, reply!.y + reply!.height / 2);
  await expect(actions).toHaveCSS("opacity", "0");
});

test("holding the open chat in the chats opens its menu", async ({ page, backend, appUrl }, info) => {
  await openPhone(page, backend, appUrl);
  await swipe(page, 24, page.viewportSize()!.width - 40);
  await expect(page.getByRole("button", { name: "Hide chats" })).toHaveAttribute("aria-pressed", "true");
  await settle(page);

  await hold(page, page.getByText(PHONE_CHATS[0].name, { exact: true }).first(), info.project.name === "pixel");
  const menu = page.getByRole("menu", { name: "Chat" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem").first()).toBeVisible();
});

test("a running task shows its steps, takes a reply, and stops", async ({ page, backend, appUrl }) => {
  await openPhone(page, backend, appUrl);
  await startTask(page, backend);
  const head = page.locator(".activity-head");
  await expect(head).toContainText("bash");

  // The markers are one target on a phone: a tap on them opens the steps.
  await page.getByRole("toolbar", { name: "Steps" }).tap();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".activity-body")).toContainText("pytest tests/test_middleware.py");

  // A reply while igni works waits for the turn.
  const editor = page.getByRole("textbox", { name: "Message" });
  await editor.click();
  await editor.fill("Cover an expired token too");
  await editor.press("Enter");
  await expect
    .poll(() => backend.received().find((m) => m.type === "queue_message")?.text)
    .toBe("Cover an expired token too");
  await expect(page.getByText("Queued — will run after the current turn.")).toBeVisible();

  await page.getByRole("button", { name: "Stop" }).click();
  await expect.poll(() => backend.received().some((m) => m.type === "cancel")).toBe(true);
});

test("a finished task's file opens over the chat, and a swipe right brings the chat back", async ({
  page,
  backend,
  appUrl,
}) => {
  await openPhone(page, backend, appUrl);
  await finishTask(page, backend, await startTask(page, backend));

  await page.getByRole("button", { name: `Open ${TASK_FILE}` }).tap();
  const file = page.getByRole("region", { name: "test_middleware.py" });
  await expect(file.getByRole("heading", { name: "test_middleware.py" })).toBeVisible();
  await expect(file).toContainText("def test_a_request_without_a_token_is_refused");
  // Read with the chat's tab still the one in use, not Files.
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Chat" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await settle(page);

  await swipe(page, 40, page.viewportSize()!.width - 40, 400);
  await expect(file).toHaveCount(0);
  await expect(page.getByText("They pass.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
});

test("the Chat tab puts a file read over the chat away", async ({ page, backend, appUrl }) => {
  await openPhone(page, backend, appUrl);
  await finishTask(page, backend, await startTask(page, backend));
  await page.getByRole("button", { name: `Open ${TASK_FILE}` }).tap();
  const file = page.getByRole("region", { name: "test_middleware.py" });
  await expect(file).toBeVisible();

  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Chat" }).click();
  await expect(file).toHaveCount(0);
  await expect(page.getByText("They pass.")).toBeVisible();
});
