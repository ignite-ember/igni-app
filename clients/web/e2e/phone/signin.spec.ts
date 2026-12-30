/**
 * igni mobile's sign-in (APP-4), on the iPhone (WebKit) and the Pixel
 * (Chromium), in the mobile build. A stand-in igni server plays the
 * company's sign-in in the popup a browser run uses for the system
 * browser's sheet (`session.ts`), and its API answers as igni server does.
 * The screen meets the checks every phone screen meets (APP-8, APP-9).
 */
import { expect, test } from "../fixtures/embed";
import {
  axeViolations,
  IGNI_SERVER,
  igniServer,
  openSignIn,
  READY,
  sideways,
  SLOW,
  smallTargets,
  WORK_EMAIL,
} from "./phone";

test.describe("the sign-in screen", () => {
  test("fits the phone's width", async ({ page, backend, appUrl }) => {
    await openSignIn(page, backend, appUrl);
    expect(await sideways(page)).toEqual([]);
  });

  test("passes axe", async ({ page, backend, appUrl }) => {
    await openSignIn(page, backend, appUrl);
    expect(await axeViolations(page)).toEqual([]);
  });

  test("has nothing too small to tap", async ({ page, backend, appUrl }, info) => {
    await openSignIn(page, backend, appUrl);
    await page.getByRole("textbox", { name: "Work email or server address" }).fill(WORK_EMAIL);
    expect(await smallTargets(page, info.project.name === "pixel" ? 48 : 44)).toEqual([]);
  });

  test("keeps Continue low, by the thumb", async ({ page, backend, appUrl }) => {
    await openSignIn(page, backend, appUrl);
    const box = await page.getByRole("button", { name: "Continue" }).boundingBox();
    const height = page.viewportSize()!.height;
    expect(box!.y + box!.height).toBeGreaterThan(height * 0.7);
  });
});

test("a work email finds the company's server, signs in in the browser, and opens the chat", async ({
  page,
  context,
  backend,
  appUrl,
}) => {
  const seen = await igniServer(context);
  await openSignIn(page, backend, appUrl);
  const continued = page.getByRole("button", { name: "Continue" });
  await expect(continued).toBeDisabled();
  await page.getByRole("textbox", { name: "Work email or server address" }).fill(WORK_EMAIL);
  await continued.click();

  await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute("data-placeholder", READY, {
    timeout: 15_000 * SLOW,
  });
  expect(seen.authorize?.origin).toBe(IGNI_SERVER);
  expect(seen.authorize?.searchParams.get("client_id")).toBe("igni-mobile");
  expect(seen.authorize?.searchParams.get("code_challenge_method")).toBe("S256");
  expect(seen.token?.get("code")).toBe("abc");
  expect(seen.token?.get("redirect_uri")).toBe("sh.igni.mobile:/auth/callback");
  expect(seen.token?.get("code_verifier")).toMatch(/^[A-Za-z0-9_-]{43}$/);
});

test("the sign-in survives a restart, and Sign Out asks again", async ({ page, context, backend, appUrl }) => {
  await igniServer(context);
  await openSignIn(page, backend, appUrl);
  await page.getByRole("textbox", { name: "Work email or server address" }).fill(IGNI_SERVER.replace("https://", ""));
  await page.getByRole("button", { name: "Continue" }).click();
  const editor = page.getByRole("textbox", { name: "Message" });
  await expect(editor).toHaveAttribute("data-placeholder", READY, { timeout: 15_000 * SLOW });

  // A restart: the page loads again, without the dev server's `sign_in`.
  await page.goto(appUrl);
  await expect(editor).toHaveAttribute("data-placeholder", READY, { timeout: 15_000 * SLOW });
  await expect(page.getByRole("heading", { name: "Sign in to igni" })).toHaveCount(0);

  // Sign Out, from the Server sheet behind the account menu.
  await page.evaluate(async () => {
    // A path the dev server serves, not one TypeScript resolves.
    const managed = "/src/mobile/managed.ts";
    const mod = await import(/* @vite-ignore */ managed);
    mod.openSettingsSheet();
  });
  const sheet = page.getByRole("dialog", { name: "Server" });
  await expect(sheet.getByText(WORK_EMAIL)).toBeVisible();
  await sheet.getByRole("button", { name: "Sign Out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to igni" })).toBeVisible({ timeout: 15_000 * SLOW });
  expect(await page.evaluate(() => localStorage.getItem("igni.mobile.session"))).toBeNull();
  // The server signed in to last is offered again.
  await expect(page.getByRole("textbox", { name: "Work email or server address" })).toHaveValue("igni.test");
});

test("closing the browser sheet leaves the screen as it was", async ({ page, context, backend, appUrl }) => {
  await igniServer(context, { closes: true });
  await openSignIn(page, backend, appUrl);
  await page.getByRole("textbox", { name: "Work email or server address" }).fill(WORK_EMAIL);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled({ timeout: 10_000 * SLOW });
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("an email whose company publishes no server asks for the address", async ({ page, backend, appUrl }) => {
  await openSignIn(page, backend, appUrl);
  await page.route("https://elsewhere.test/**", (route) => route.fulfill({ status: 404 }));
  await page.getByRole("textbox", { name: "Work email or server address" }).fill("ada@elsewhere.test");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toContainText("Enter the server’s address instead");
});

test("the organization's server is offered, locked, with Continue alone", async ({ page, backend, appUrl }) => {
  await page.addInitScript((server) => {
    (window as { __IGNI_MANAGED__?: Record<string, unknown> }).__IGNI_MANAGED__ = { oidcIssuer: server };
  }, IGNI_SERVER);
  await openSignIn(page, backend, appUrl);
  await expect(page.getByText("igni.test", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Work email or server address" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
});
