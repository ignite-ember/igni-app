/**
 * igni mobile's signing keys and registration (src/mobile/device.ts,
 * PhoneDevice.tsx), on the iPhone (WebKit) and the Pixel (Chromium), in the
 * mobile build. A browser has no Secure Enclave, so the page is handed a
 * stand-in for the `IgniKeys` plugin, whose keys are WebCrypto's, and igni
 * server's SRV-1 routes are stood in for here.
 */
import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "../fixtures/embed";
import { axeViolations, IGNI_SERVER, igniServer, openSignIn, READY, SLOW } from "./phone";

interface StandIn {
  __igniKeysCalls: string[];
  __igniKeysAnswer?: (a: { confirmed: boolean }) => void;
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as StandIn & { __igniKeys: unknown };
    w.__igniKeysCalls = [];
    const b64 = (bytes: Uint8Array) =>
      btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const point = async () => {
      const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
      return b64(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
    };
    // The keys outlive a reload, as the Secure Enclave's do.
    const KEPT = "__igniKeysKept";
    w.__igniKeys = {
      status: async () => ({
        keys: localStorage.getItem(KEPT) ? "ready" : "none",
        biometrics: true,
        hardware: true,
        name: "Test Phone",
      }),
      create: async () => {
        w.__igniKeysCalls.push("create");
        localStorage.setItem(KEPT, "1");
        return { quick: await point(), strong: await point(), hardware: "secureEnclave" };
      },
      attest: async () => ({ format: "none", why: "unsupported" }),
      sign: async () => ({ signature: "" }),
      forget: async () => {
        w.__igniKeysCalls.push("forget");
        localStorage.removeItem(KEPT);
      },
      ask: ({ message }: { message: string }) => {
        w.__igniKeysCalls.push(`ask: ${message}`);
        return new Promise((resolve) => (w.__igniKeysAnswer = resolve));
      },
    };
  });
});

const calls = (page: Page) => page.evaluate(() => (window as unknown as StandIn).__igniKeysCalls);
const answer = (page: Page, confirmed: boolean) =>
  page.evaluate((c) => (window as unknown as StandIn).__igniKeysAnswer!({ confirmed: c }), confirmed);

interface Registered {
  platform: string;
  name: string;
  challenge: string;
  keys: Record<"quick" | "strong", { kty: string; crv: string; x: string; y: string }>;
  attestation: unknown;
}

/** igni server's devices, as SRV-1 answers them. */
async function devicesServer(context: BrowserContext) {
  const seen = { devices: [] as string[], registered: [] as Registered[], deleted: [] as string[], next: 1 };
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, accept, content-type",
    "Access-Control-Allow-Methods": "GET, POST, DELETE",
  };
  await context.route(`${IGNI_SERVER}/v1/me/devices**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (request.method() === "POST" && path === "/v1/me/devices/challenge") {
      return route.fulfill({ status: 201, json: { challenge: `ch${seen.next}`, expires_in: 300 }, headers: cors });
    }
    if (request.method() === "POST" && path === "/v1/me/devices") {
      seen.registered.push(request.postDataJSON() as Registered);
      const id = `dev_${seen.next++}`;
      seen.devices.push(id);
      return route.fulfill({ status: 201, json: { id }, headers: cors });
    }
    if (request.method() === "GET" && path === "/v1/me/devices") {
      return route.fulfill({ json: { devices: seen.devices.map((id) => ({ id })) }, headers: cors });
    }
    if (request.method() === "DELETE") {
      const id = path.split("/").pop()!;
      seen.deleted.push(id);
      seen.devices = seen.devices.filter((d) => d !== id);
      return route.fulfill({ status: 204, headers: cors });
    }
    return route.fulfill({ status: 404, headers: cors });
  });
  return seen;
}

async function signIn(page: Page, context: BrowserContext, backend: never, appUrl: string) {
  await igniServer(context);
  const seen = await devicesServer(context);
  await openSignIn(page, backend, appUrl);
  await page.getByRole("textbox", { name: "Work email or server address" }).fill(IGNI_SERVER.replace("https://", ""));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute("data-placeholder", READY, {
    timeout: 15_000 * SLOW,
  });
  return seen;
}

async function openSettings(page: Page) {
  await page.evaluate(async () => {
    const managed = "/src/mobile/managed.ts";
    const mod = await import(/* @vite-ignore */ managed);
    mod.openSettingsSheet();
  });
  return page.getByRole("dialog", { name: "Server" });
}

const thisPhone = (sheet: ReturnType<Page["getByRole"]>) => sheet.locator(".ios-row", { hasText: "This Phone" });

test("a new install sets itself up for approvals, and Settings says so", async ({ page, context, backend, appUrl }, info) => {
  const seen = await signIn(page, context, backend as never, appUrl);
  await expect.poll(() => seen.registered.length, { timeout: 10_000 * SLOW }).toBe(1);
  const body = seen.registered[0];
  expect(body).toMatchObject({
    platform: info.project.name === "pixel" ? "android" : "ios",
    name: "Test Phone",
    challenge: "ch1",
    attestation: { format: "none", why: "unsupported" },
  });
  for (const key of [body.keys.quick, body.keys.strong]) {
    expect(key).toMatchObject({ kty: "EC", crv: "P-256" });
    expect(key.x).toMatch(/^[\w-]{43}$/);
  }

  const sheet = await openSettings(page);
  await expect(thisPhone(sheet)).toContainText("Set Up");
  await expect(sheet.getByText("igni signs your approvals with keys that never leave this phone")).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
});

test("a phone removed from approvals asks, and Set Up Again registers it", async ({ page, context, backend, appUrl }) => {
  const seen = await signIn(page, context, backend as never, appUrl);
  await expect.poll(() => seen.devices).toEqual(["dev_1"]);

  // An admin removes it; igni opens again.
  seen.devices = [];
  await page.goto(appUrl);
  await expect
    .poll(() => calls(page), { timeout: 15_000 * SLOW })
    .toEqual(["forget", "ask: This phone was removed from igni’s approvals, so it can’t approve for you now."]);
  await answer(page, false);

  const sheet = await openSettings(page);
  await expect(thisPhone(sheet)).toContainText("Removed");
  await expect(sheet.getByText("This phone was removed from igni’s approvals. Set it up again")).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
  await sheet.getByRole("button", { name: "Set Up Again" }).click();
  await expect(thisPhone(sheet)).toContainText("Set Up");
  await expect(sheet.getByRole("button", { name: "Set Up Again" })).toHaveCount(0);
  expect(seen.devices).toEqual(["dev_2"]);
});

test("Sign Out deregisters the phone and deletes its keys", async ({ page, context, backend, appUrl }) => {
  const seen = await signIn(page, context, backend as never, appUrl);
  await expect.poll(() => seen.devices).toEqual(["dev_1"]);

  const sheet = await openSettings(page);
  await sheet.getByRole("button", { name: "Sign Out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to igni" })).toBeVisible({ timeout: 15_000 * SLOW });
  expect(seen.deleted).toEqual(["dev_1"]);
  expect(await page.evaluate(() => localStorage.getItem("__igniKeysKept"))).toBe(null);
  expect(await page.evaluate(() => localStorage.getItem("igni.mobile.device"))).toBe(null);
});
