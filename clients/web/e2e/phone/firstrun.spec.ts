/**
 * What a phone with no model yet shows, and the sign-in it opens; a toast
 * while the keyboard is up; and a destructive button's red, which has to be
 * readable on a light screen.
 */

import type { Page } from "@playwright/test";

import { signedInStatus } from "../fixtures/backend";
import { expect, test } from "../fixtures/embed";
import { axeViolations, openPhone, settle, sideways, SLOW, smallTargets } from "./phone";

const SHOTS = process.env.IGNI_PHONE_SHOTS;
const shot = async (page: Page, project: string, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${project}-${name}.png` });
};

const tap = (project: string) => (project === "pixel" ? 48 : 44);

for (const theme of ["light", "dark"] as const) {
  test(`no model yet: it says whom to ask, ${theme}`, async ({ page, backend, appUrl }, info) => {
    await openPhone(page, backend, appUrl, theme);
    backend.pushEvent({ ...signedInStatus({ model_configured: false, cloud_email: "ada@acme.test" }), type: "status_update" });
    const setup = page.locator(".welcome-setup");
    await expect(setup).toContainText("ada@acme.test");
    // The note moves the cat's spot up, and the cat goes with it.
    const off = async () => {
      const [cat, spot] = [await page.locator(".phone-cat-fur").boundingBox(), await page.locator(".welcome-cat-spot").boundingBox()];
      return Math.round(Math.abs(cat!.y - spot!.y));
    };
    await expect.poll(off).toBeLessThanOrEqual(2);
    await settle(page);
    await shot(page, info.project.name, `first-run-${theme}`);
    expect(await setup.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
    expect(await sideways(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
  });

  test(`/login asks in an alert, ${theme}`, async ({ page, backend, appUrl }, info) => {
    backend.onRpc("login", () => ({ started: true }));
    await openPhone(page, backend, appUrl, theme);
    const editor = page.getByRole("textbox", { name: "Message" });
    await editor.click();
    await editor.fill("/login ");
    await editor.press("Enter");
    // The backend's answer to the command, which the fixture only records.
    const command = () => backend.received().find((m) => m.type === "command" && String(m.text).trim() === "/login");
    await expect.poll(command).toBeTruthy();
    backend.pushEvent({ type: "command_result", id: command()!.id, kind: "action", content: "", action: "login" });
    const dialog = page.locator(".update-prompt", { hasText: "Sign in to your igni server" });
    await expect(dialog).toBeVisible();
    backend.pushEvent({
      type: "push_notification",
      channel: "login_status",
      payload: { text: "Open this page to sign in:\nhttps://igni.example.com/v1/auth/oidc?state=3f9c1b7a52d84e0c9a6b7f21d0c8e4b5" },
    });
    await expect(dialog).toContainText("Open this page");
    await settle(page);
    await shot(page, info.project.name, `login-${theme}`);
    expect(await sideways(page)).toEqual([]);
    expect(await smallTargets(page, tap(info.project.name))).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
  });
}

test("no model and nobody signed in: one button, across the screen", async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto("/?demo=gallery&theme=light");
  const button = page.getByRole("button", { name: "Sign in to your igni server" }).first();
  await button.scrollIntoViewIfNeeded({ timeout: 30_000 * SLOW });
  await shot(page, info.project.name, "first-run-button");
  const box = (await button.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(tap(info.project.name));
  expect(box.width).toBeGreaterThan(200);
});

/** The keyboard, `height` px tall, as the app is told of it. */
async function keyboard(page: Page, height: number): Promise<void> {
  await page.evaluate((px) => {
    document.documentElement.style.setProperty("--keyboard-inset", `${px}px`);
  }, height);
}

test("a toast stays over the composer, and over the keyboard", async ({ page, backend, appUrl }, info) => {
  await openPhone(page, backend, appUrl);
  const [window] = backend.windows.ids();
  backend.windows.extensionToasts(window, { title: "Scheduled task completed", body: "No new advisories.", category: "background" });
  const toast = page.locator(".toasts");
  await expect(toast).toBeVisible();
  await settle(page);
  /** From the toast's foot to the composer's top. */
  const gap = async () => {
    const [t, c] = [await toast.boundingBox(), await page.locator(".composer").boundingBox()];
    return Math.round(c!.y - (t!.y + t!.height));
  };
  const rest = await gap();
  expect(rest).toBeGreaterThanOrEqual(8);
  await keyboard(page, 336);
  await expect.poll(gap).toBe(rest);
  await shot(page, info.project.name, "toast-keyboard");
  // The composer grows with what is written; the toast goes up with it.
  await page.getByRole("textbox", { name: "Message" }).fill("one\ntwo\nthree\nfour");
  await expect.poll(gap).toBe(rest);
  await keyboard(page, 0);
  await expect.poll(gap).toBe(rest);
});

test("a toast rides the keyboard with the composer", async ({ page, backend, appUrl }, info) => {
  test.slow(); // waits for frames, which CI's browser draws one a second
  const ios = info.project.name === "iphone";
  await page.addInitScript((platform) => {
    // Capacitor's own, set as it loads, is left out: it says "web" here.
    (window as unknown as { Capacitor: object }).Capacitor = Object.defineProperty({}, "getPlatform", {
      get: () => () => platform,
      set: () => undefined,
    });
  }, ios ? "ios" : "android");
  await openPhone(page, backend, appUrl);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const [window_] = backend.windows.ids();
  backend.windows.extensionToasts(window_, { title: "Scheduled task completed", body: "No new advisories.", category: "background" });
  await expect(page.locator(".toasts")).toBeVisible();
  // A pointer on it: it stays up for as long as this takes.
  await page.getByText("No new advisories.").dispatchEvent("mouseover");
  await settle(page);

  if (!ios) {
    // Android shrinks the window itself: there is no ride, only the end.
    const places = () =>
      page.evaluate(() => {
        const top = document.querySelector(".composer")!.getBoundingClientRect().top;
        return { top, gap: top - document.querySelector(".toasts")!.getBoundingClientRect().bottom };
      });
    const rest = await places();
    const { width, height } = page.viewportSize()!;
    for (const [room, lift] of [[height - 336, 336], [height, 0]]) {
      await page.setViewportSize({ width, height: room });
      await expect.poll(async () => Math.abs(rest.top - lift - (await places()).top)).toBeLessThanOrEqual(60);
      await expect.poll(async () => Math.abs((await places()).gap - rest.gap)).toBeLessThanOrEqual(2);
    }
    return;
  }

  // The gap between the two and the composer's top, frame by frame, until
  // the composer has gone its way and stands still: without a GPU, as on
  // CI, a single frame can take longer than the whole ride.
  const during = (event: string) =>
    page.evaluate(
      async ({ event, most }) => {
        const look = () => {
          const top = document.querySelector(".composer")!.getBoundingClientRect().top;
          return { gap: top - document.querySelector(".toasts")!.getBoundingClientRect().bottom, top };
        };
        const seen = [look()];
        window.dispatchEvent(Object.assign(new Event(event), { keyboardHeight: 336 }));
        const start = performance.now();
        let still = 0;
        while (performance.now() - start < most) {
          await new Promise((r) => requestAnimationFrame(r));
          seen.push(look());
          const [was, now] = seen.slice(-2);
          still = now.top === was.top ? still + 1 : 0;
          const arrived = Math.abs(now.top - seen[0].top) > 150 && still >= 3;
          if (arrived && performance.now() - start > 900) break;
        }
        return seen;
      },
      { event, most: 10_000 * SLOW },
    );
  for (const event of ["keyboardWillShow", "keyboardWillHide"]) {
    const seen = await during(event);
    expect(Math.abs(seen.at(-1)!.top - seen[0].top), event).toBeGreaterThan(150);
    const gaps = seen.map((s) => s.gap);
    expect(Math.min(...gaps), event).toBeGreaterThan(8);
    expect(Math.max(...gaps) - Math.min(...gaps), event).toBeLessThanOrEqual(2);
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`a destructive button's red is readable, ${theme}`, async ({ page, backend, appUrl }) => {
    await openPhone(page, backend, appUrl, theme);
    const ratios = await page.evaluate(() => {
      const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const rgb = (...colors: string[]) => {
        canvas.clearRect(0, 0, 1, 1);
        for (const c of colors) {
          canvas.fillStyle = c;
          canvas.fillRect(0, 0, 1, 1);
        }
        return Array.from(canvas.getImageData(0, 0, 1, 1).data.slice(0, 3));
      };
      const light = (c: number[]) => {
        const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const host = document.createElement("div");
      host.innerHTML = '<button class="button button--danger">Delete</button><i></i>';
      document.body.append(host);
      const red = getComputedStyle(host.querySelector("button")!).color;
      const probe = host.querySelector("i")!;
      const color = (v: string) => {
        probe.style.backgroundColor = v;
        return getComputedStyle(probe).backgroundColor;
      };
      // What such a button stands on: the page, a card, a list's cell, a message's bubble.
      const grounds = ["--bg", "--bg-surface", "--ios-cell", "--bg-raised"].map((n) => [color("var(--bg)"), color(`var(${n})`)]);
      const out = grounds.map((g) => {
        const [a, b] = [light(rgb(red)), light(rgb(...g))].sort((x, y) => y - x);
        return (a + 0.05) / (b + 0.05);
      });
      host.remove();
      return out;
    });
    expect(Math.min(...ratios), ratios.map((r) => r.toFixed(2)).join(" ")).toBeGreaterThanOrEqual(4.5);
  });
}
