/**
 * igni mobile's approvals inbox (src/mobile/approvals.ts, PhoneApprovals.tsx,
 * APP-7), on the iPhone (WebKit) and the Pixel (Chromium), in the mobile
 * build: the asks waiting on the person in DocChain, at the top of the
 * Inbox, and a decision signed by the phone's key. The page is handed a
 * stand-in for the `IgniKeys` plugin whose keys are WebCrypto's, and igni
 * server (its extensions, its token exchange, SRV-1) and DocChain are stood
 * in for here.
 */
import { createHash } from "node:crypto";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "../fixtures/embed";
import { axeViolations, IGNI_SERVER, igniServer, openSignIn, READY, SLOW } from "./phone";

const DOCCHAIN = "https://docchain.e2e.test";

interface StandIn {
  __igniPairs: Record<"quick" | "strong", CryptoKeyPair>;
  __igniSigned: Array<{ role: string; reason: string }>;
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as StandIn & { __igniKeys: unknown };
    w.__igniSigned = [];
    const b64 = (bytes: Uint8Array) =>
      btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const bytesOf = (text: string) =>
      Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    // WebCrypto signs as r || s; the phone's keys answer in DER, as the
    // Secure Enclave and Android Keystore do.
    const der = (raw: Uint8Array) => {
      const int = (b: Uint8Array) => {
        let i = 0;
        while (i < b.length - 1 && b[i] === 0) i++;
        const v = b.slice(i);
        return v[0] & 0x80 ? [0x02, v.length + 1, 0, ...v] : [0x02, v.length, ...v];
      };
      const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
      return new Uint8Array([0x30, body.length, ...body]);
    };
    const pair = () => crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const point = async (p: CryptoKeyPair) => b64(new Uint8Array(await crypto.subtle.exportKey("raw", p.publicKey)));
    w.__igniKeys = {
      status: async () => ({ keys: w.__igniPairs ? "ready" : "none", biometrics: true, hardware: true, name: "Test Phone" }),
      create: async () => {
        w.__igniPairs = { quick: await pair(), strong: await pair() };
        return { quick: await point(w.__igniPairs.quick), strong: await point(w.__igniPairs.strong), hardware: "secureEnclave" };
      },
      attest: async () => ({ format: "none", why: "unsupported" }),
      sign: async ({ role, data, reason }: { role: "quick" | "strong"; data: string; reason: string }) => {
        w.__igniSigned.push({ role, reason });
        const raw = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, w.__igniPairs[role].privateKey, bytesOf(data));
        return { signature: b64(der(new Uint8Array(raw))) };
      },
      forget: async () => {},
      ask: async () => ({ confirmed: false }),
    };
  });
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, accept, content-type",
  "Access-Control-Allow-Methods": "GET, POST, DELETE",
};

interface Jwk {
  kty: string;
  crv: string;
  x: string;
  y: string;
}

interface Ask {
  slug: string;
  n: number;
  hash: string;
  fields: Record<string, unknown>;
}

const thumbprint = (k: Jwk) =>
  createHash("sha256").update(`{"crv":"${k.crv}","kty":"${k.kty}","x":"${k.x}","y":"${k.y}"}`).digest("base64url");
const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;

/** igni server's SRV-1 routes, its extensions and its token exchange, and
 *  DocChain with two asks waiting on Ada. */
async function servers(context: BrowserContext) {
  const seen = {
    keys: null as Record<"quick" | "strong", Jwk> | null,
    audience: "",
    asks: [
      {
        slug: "ask_deploy",
        n: 1,
        hash: "hash_deploy",
        fields: {
          tool: "run_shell",
          summary: "Deploy the api to production",
          input: JSON.stringify({ command: "make deploy ENV=prod", cwd: "/work/api" }),
          action_digest: "digest_deploy",
          nonce: "nonce_deploy",
          tier: 2,
          chat_id: "chat_1",
        },
      },
      {
        slug: "ask_cache",
        n: 1,
        hash: "hash_cache",
        fields: {
          tool: "run_shell",
          summary: "Clear the build cache",
          input: JSON.stringify({ command: "rm -rf .cache" }),
          action_digest: "digest_cache",
          nonce: "nonce_cache",
          tier: 1,
          chat_id: "chat_1",
        },
      },
    ] as Ask[],
    decided: [] as Array<{ slug: string; decision: string; body: Record<string, string> }>,
  };
  await context.route(`${IGNI_SERVER}/v1/me/devices**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (path === "/v1/me/devices/challenge") return route.fulfill({ status: 201, json: { challenge: "ch1" }, headers: CORS });
    if (request.method() === "POST") {
      seen.keys = (request.postDataJSON() as { keys: Record<"quick" | "strong", Jwk> }).keys;
      return route.fulfill({ status: 201, json: { id: "dev_1" }, headers: CORS });
    }
    return route.fulfill({ json: { devices: seen.keys ? [{ id: "dev_1" }] : [] }, headers: CORS });
  });
  await context.route(`${IGNI_SERVER}/v1/extensions`, (route) =>
    route.fulfill({
      json: { extensions: [{ extension_id: "igni.docchain", name: "DocChain", service_url: DOCCHAIN }] },
      headers: CORS,
    }),
  );
  await context.route(`${IGNI_SERVER}/v1/oauth/token`, async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    seen.audience = new URLSearchParams(route.request().postData() ?? "").get("audience") ?? "";
    return route.fulfill({ json: { access_token: jwt({ sub: "usr_ada", org: "org_acme" }), expires_in: 600 }, headers: CORS });
  });
  await context.route(`${DOCCHAIN}/**`, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const path = new URL(request.url()).pathname;
    if (path === "/v1/docchain/decisions/due") {
      return route.fulfill({
        json: {
          rows: seen.asks.map((a) => ({
            document_id: a.slug,
            slug: a.slug,
            title: "",
            n: a.n,
            kind: "awaiting",
            at: null,
            approvers: ["usr_ada"],
          })),
        },
        headers: CORS,
      });
    }
    const m = path.match(/^\/v1\/docchain\/shared\/([^/]+)\/(fields|chain|versions\/\d+\/(approve|reject))$/);
    const ask = m && seen.asks.find((a) => a.slug === m[1]);
    if (!m || !ask) return route.fulfill({ status: 404, json: { detail: "Not found" }, headers: CORS });
    if (m[2] === "fields") {
      return route.fulfill({
        json: {
          type: { definition: { name: "agent_action" } },
          fields: Object.entries(ask.fields).map(([name, value]) => ({ field: { name }, value })),
        },
        headers: CORS,
      });
    }
    if (m[2] === "chain") return route.fulfill({ json: { ok: true, head_n: ask.n, head_hash: ask.hash }, headers: CORS });
    seen.decided.push({ slug: ask.slug, decision: m[3], body: request.postDataJSON() as Record<string, string> });
    seen.asks = seen.asks.filter((a) => a !== ask);
    return route.fulfill({ json: {}, headers: CORS });
  });
  return seen;
}

async function signIn(page: Page, context: BrowserContext, backend: never, appUrl: string) {
  await igniServer(context);
  const seen = await servers(context);
  await openSignIn(page, backend, appUrl);
  await page.getByRole("textbox", { name: "Work email or server address" }).fill(IGNI_SERVER.replace("https://", ""));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute("data-placeholder", READY, {
    timeout: 15_000 * SLOW,
  });
  await expect.poll(() => seen.keys, { timeout: 10_000 * SLOW }).not.toBeNull();
  return seen;
}

const inboxTab = (page: Page) => page.locator(".phone-tab", { hasText: "Inbox" });

test("the asks waiting in DocChain head the Inbox, and count on its tab", async ({ page, context, backend, appUrl }) => {
  const seen = await signIn(page, context, backend as never, appUrl);
  await expect(inboxTab(page)).toHaveAccessibleName(/^Inbox ?, 2 waiting on you\b/, { timeout: 10_000 * SLOW });
  expect(seen.audience).toBe(DOCCHAIN);

  await inboxTab(page).click();
  const inbox = page.getByRole("region", { name: "Inbox" });
  const section = inbox.locator(".ios-section", { hasText: "Waiting on You" });
  await expect(section.getByRole("button")).toHaveText([/Deploy the api to production/, /Clear the build cache/]);
  expect(await axeViolations(page)).toEqual([]);
});

test("allowing an ask signs DC-2's payload with the strong key, and the ask leaves", async ({ page, context, backend, appUrl }) => {
  const seen = await signIn(page, context, backend as never, appUrl);
  await inboxTab(page).click();
  await page.getByRole("button", { name: /Deploy the api to production/ }).click();

  const ask = page.getByRole("region", { name: "Allow run_shell?" });
  await expect(ask.getByRole("heading", { name: "Allow run_shell?" })).toBeVisible();
  await expect(ask).toContainText("make deploy ENV=prod");
  await expect(ask).toContainText(/Allowing it needs (Face ID|your fingerprint)\./);
  expect(await axeViolations(page)).toEqual([]);

  await ask.getByRole("button", { name: "Allow once" }).click();
  await expect.poll(() => seen.decided.length, { timeout: 10_000 * SLOW }).toBe(1);
  const sent = seen.decided[0];
  expect(sent).toMatchObject({ slug: "ask_deploy", decision: "approve" });
  const signed = await page.evaluate(() => (window as unknown as StandIn).__igniSigned);
  expect(signed).toEqual([{ role: "strong", reason: "Allow run_shell" }]);

  const bytes = Buffer.from(sent.body.signed_payload, "base64url");
  const payload = JSON.parse(bytes.toString("utf8"));
  expect(payload).toMatchObject({
    kind: "igni.approval.v1",
    org: "org_acme",
    approver: "usr_ada",
    docchain_slug: "ask_deploy",
    version_hash: "hash_deploy",
    action_digest: "digest_deploy",
    nonce: "nonce_deploy",
    decision: "approve",
    device_key_id: thumbprint(seen.keys!.strong),
  });
  expect(sent.body.device_key_id).toBe(thumbprint(seen.keys!.strong));
  // The phone's ES256 signature verifies with the key igni server registered.
  const valid = await page.evaluate(
    async ({ jwk, data, signature }) => {
      const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      const bytes = (t: string) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
      return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, bytes(signature), bytes(data));
    },
    { jwk: seen.keys!.strong, data: sent.body.signed_payload, signature: sent.body.signature },
  );
  expect(valid).toBe(true);

  // The page goes back, and the Inbox lists only what still waits.
  await expect(ask).toHaveCount(0);
  const section = page.locator(".ios-section", { hasText: "Waiting on You" });
  await expect(section.getByRole("button")).toHaveText([/Clear the build cache/]);
  await expect(inboxTab(page)).toHaveAccessibleName(/^Inbox ?, 1 waiting on you\b/);
});

test("rejecting asks why, signs it with the quick key, and the last ask leaves the Inbox", async ({ page, context, backend, appUrl }) => {
  const seen = await signIn(page, context, backend as never, appUrl);
  seen.asks = seen.asks.slice(1);
  await inboxTab(page).click();
  await page.getByRole("button", { name: /Clear the build cache/ }).click();
  const ask = page.getByRole("region", { name: "Allow run_shell?" });
  await expect(ask).not.toContainText("Allowing it needs");
  await ask.getByRole("button", { name: "Reject" }).click();
  // Why, asked in place of the two buttons; Reject waits for a reason, and Cancel puts them back.
  const why = ask.getByRole("textbox", { name: "Why reject run_shell?" });
  await expect(why).toBeFocused();
  await expect(ask.getByRole("button", { name: "Reject" })).toBeDisabled();
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask.getByRole("button", { name: "Allow once" })).toBeVisible();
  await ask.getByRole("button", { name: "Reject" }).click();
  await why.fill("Not on a Friday");
  await ask.getByRole("button", { name: "Reject" }).click();
  await expect.poll(() => seen.decided.map((d) => d.decision), { timeout: 10_000 * SLOW }).toEqual(["reject"]);
  expect(seen.decided[0].body.device_key_id).toBe(thumbprint(seen.keys!.quick));
  expect(seen.decided[0].body.reason).toBe("Not on a Friday");
  await expect(ask).toHaveCount(0);
  await expect(page.locator(".ios-section", { hasText: "Waiting on You" })).toHaveCount(0);
  await expect(inboxTab(page)).toHaveAccessibleName(/^Inbox( ?, \d+ unread)?$/);
});

test("an ask that arrives while igni is open shows within seconds, and its notice once (SRV-5)", async ({ page, context, backend, appUrl }) => {
  const NOTICE = {
    id: "ntf_build",
    origin: "server",
    source: "igni.docchain",
    kind: "approval",
    title: "An agent is waiting for your approval",
    body: "",
    actor: "",
    target: { page: "igni.docchain", params: { slug: "ask_build" } },
    created_at: new Date().toISOString(),
    read: false,
  };
  const counts = (unread: number) => ({ unread, by_source: unread ? { "igni.docchain": unread } : {} });
  let notices = [NOTICE];
  const marked: unknown[] = [];
  backend.onRpc("notifications_list", () => ({ notifications: notices, counts: counts(notices.filter((n) => !n.read).length) }));
  backend.onRpc("notifications_mark_read", (args) => {
    marked.push(args.ids);
    notices = notices.map((n) => ({ ...n, read: true }));
    return { counts: counts(0) };
  });
  // igni-core pushes the counts again once something is marked read.
  backend.onRpcAfter("notifications_mark_read", (_args, _id, send) =>
    send({ type: "push_notification", channel: "notifications_changed", payload: { counts: counts(0) } }),
  );
  const seen = await signIn(page, context, backend as never, appUrl);
  await expect(inboxTab(page)).toHaveAccessibleName(/^Inbox ?, 2 waiting on you$/, { timeout: 10_000 * SLOW });

  // The ask starts waiting in DocChain; igni server tells igni, whose counts move.
  seen.asks.push({
    slug: "ask_build",
    n: 1,
    hash: "hash_build",
    fields: {
      tool: "run_shell",
      summary: "Build the release",
      input: JSON.stringify({ command: "make release" }),
      action_digest: "digest_build",
      nonce: "nonce_build",
      tier: 1,
      chat_id: "chat_1",
    },
  });
  backend.pushEvent({ type: "push_notification", channel: "notifications_changed", payload: { counts: counts(1) } });

  // Long before the minute's read: counted once, as waiting, not again as unread.
  await expect(inboxTab(page)).toHaveAccessibleName(/^Inbox ?, 3 waiting on you$/, { timeout: 5_000 * SLOW });
  expect(marked).toEqual([["ntf_build"]]);
  await inboxTab(page).click();
  const inbox = page.getByRole("region", { name: "Inbox" });
  const section = inbox.locator(".ios-section", { hasText: "Waiting on You" });
  await expect(section.getByRole("button")).toHaveText([
    /Deploy the api to production/,
    /Clear the build cache/,
    /Build the release/,
  ]);
  await expect(inbox.getByText("An agent is waiting for your approval")).toHaveCount(0);
});
