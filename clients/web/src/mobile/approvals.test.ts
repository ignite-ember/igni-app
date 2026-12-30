// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionPhase } from "./session";
import type { HttpRequest } from "./signIn";

let session: SessionPhase = { kind: "loading" };
const sessionListeners = new Set<() => void>();
const setSession = (next: SessionPhase) => {
  session = next;
  sessionListeners.forEach((l) => l());
};

const b64u = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const jwt = (claims: object) => `h.${b64u(new TextEncoder().encode(JSON.stringify(claims)))}.s`;

interface Doc {
  slug: string;
  n: number;
  type: string;
  fields: Record<string, unknown>;
  hash: string;
  ok?: boolean;
}

/** igni server and DocChain, as the phone sees them. */
const world = {
  requests: [] as HttpRequest[],
  listed: true,
  exchanges: 0,
  refuseOnce: false,
  noSignedDecisions: false,
  docs: [] as Doc[],
  decided: [] as Array<{ slug: string; n: number; decision: string; body: Record<string, unknown> }>,
};

vi.mock("./session", () => ({
  currentSession: () => session,
  isNative: () => false,
  subscribeSession: (l: () => void) => {
    sessionListeners.add(l);
    return () => void sessionListeners.delete(l);
  },
  onSignOut: () => () => {},
  http: async (request: HttpRequest) => {
    world.requests.push(request);
    const url = new URL(request.url);
    const path = url.pathname;
    if (url.origin === "https://igni.test") {
      if (path === "/v1/extensions") {
        return {
          status: 200,
          body: {
            extensions: world.listed
              ? [
                  { extension_id: "igni.codeindex", service_url: "https://ci.test" },
                  { extension_id: "igni.docchain", service_url: "https://dc.test/" },
                ]
              : [],
          },
        };
      }
      if (path === "/v1/oauth/token") {
        world.exchanges++;
        return { status: 200, body: { access_token: jwt({ sub: "usr_ada", org: "org_acme" }), expires_in: 600 } };
      }
      return { status: 404, body: null };
    }
    if (world.refuseOnce) {
      world.refuseOnce = false;
      return { status: 401, body: { detail: "expired" } };
    }
    if (path === "/v1/docchain/decisions/due") {
      return {
        status: 200,
        body: {
          rows: world.docs.map((d) => ({
            document_id: `id_${d.slug}`,
            slug: d.slug,
            title: `Ask ${d.slug}`,
            n: d.n,
            kind: "awaiting",
            at: null,
            approvers: [url.searchParams.get("approver")],
          })),
        },
      };
    }
    const m = path.match(/^\/v1\/docchain\/shared\/([^/]+)\/(fields|chain|versions\/(\d+)\/(approve|reject))$/);
    const doc = m && world.docs.find((d) => d.slug === decodeURIComponent(m[1]));
    if (!m || !doc) return { status: 404, body: { detail: "Not found" } };
    if (m[2] === "fields") {
      return {
        status: 200,
        body: { type: { definition: { name: doc.type } }, fields: Object.entries(doc.fields).map(([name, value]) => ({ field: { name }, value })) },
      };
    }
    if (m[2] === "chain") return { status: 200, body: { ok: doc.ok ?? true, head_n: doc.n, head_hash: doc.hash } };
    if (world.noSignedDecisions && request.json && "signature" in (request.json as object)) {
      return { status: 422, body: { detail: [{ type: "extra_forbidden", loc: ["body", "signature"] }] } };
    }
    world.decided.push({ slug: doc.slug, n: Number(m[3]), decision: m[4], body: request.json as Record<string, unknown> });
    world.docs = world.docs.filter((d) => d !== doc);
    return { status: 200, body: {} };
  },
}));
vi.mock("./appLock", () => ({ whenOpen: async () => {} }));
vi.mock("./mobileApp", () => ({ phonePlatform: () => "ios" }));

/** This phone's keys, as the device module holds them. */
const keys = {
  ready: true,
  quick: null as CryptoKeyPair | null,
  strong: null as CryptoKeyPair | null,
  signed: [] as Array<{ role: string; data: string; reason: string }>,
  cancel: false,
};
vi.mock("./device", async (original) => ({
  ...(await original<typeof import("./device")>()),
  currentDevice: () => (keys.ready ? { kind: "ready", id: "dev_1" } : { kind: "removed", why: "revoked" }),
  keyIdOf: (role: "quick" | "strong") => (keys.ready ? `kid_${role}` : ""),
  signWith: async (role: "quick" | "strong", data: string, reason: string) => {
    if (keys.cancel) throw Object.assign(new Error("Cancelled."), { code: "cancelled" });
    keys.signed.push({ role, data, reason });
    const pair = role === "quick" ? keys.quick! : keys.strong!;
    const raw = await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, Buffer.from(data, "base64url"));
    return b64u(new Uint8Array(raw));
  },
}));

import {
  askForRequest,
  askOf,
  currentApprovals,
  decide,
  expiryWords,
  jcs,
  openAsk,
  refreshApprovals,
  resetApprovals,
  roleFor,
  signedAt,
  signRequest,
  startApprovals,
  unsignableWords,
} from "./approvals";
import { claimsOf, findDocChain } from "./docchain";
import { forgetSpace, keepSpace } from "./spaceChoice";

const SIGNED_IN: SessionPhase = {
  kind: "signedIn",
  session: { server: "https://igni.test", token: "sess_1", expiresAt: 0, gateway: "", noGateway: "", who: "ada@acme.test", org: "Acme" },
};

function ask(slug: string, tier: number, extra: Record<string, unknown> = {}): Doc {
  return {
    slug,
    n: 1,
    type: "agent_action",
    hash: `hash_${slug}`,
    fields: {
      tool: "run_shell",
      summary: `Run the deploy (${slug})`,
      input: JSON.stringify({ command: "make deploy" }),
      action_digest: `digest_${slug}`,
      nonce: `nonce_${slug}`,
      tier,
      chat_id: "chat_1",
      ...extra,
    },
  };
}

const online = (on: boolean) => Object.defineProperty(window.navigator, "onLine", { value: on, configurable: true });

beforeEach(async () => {
  world.requests = [];
  world.listed = true;
  world.exchanges = 0;
  world.refuseOnce = false;
  world.noSignedDecisions = false;
  world.docs = [ask("dc_a", 2), ask("dc_b", 1)];
  world.decided = [];
  keys.ready = true;
  keys.cancel = false;
  keys.signed = [];
  const pair = () =>
    webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]) as Promise<CryptoKeyPair>;
  keys.quick = await pair();
  keys.strong = await pair();
  online(true);
  setSession(SIGNED_IN);
});

afterEach(() => {
  resetApprovals();
  sessionListeners.clear();
  session = { kind: "loading" };
});

describe("what the phone signs", () => {
  it("canonicalizes JSON as RFC 8785 does", () => {
    // RFC 8785 §3.2.2's sample, with its numbers, escapes and order.
    const input = JSON.parse(
      '{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],' +
        '"string":"\\u20ac$\\u000F\\u000aA\'\\u0042\\u0022\\u005c\\\\\\"\\/","literals":[null,true,false]}',
    );
    expect(jcs(input)).toBe(
      '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],' +
        '"string":"€$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}',
    );
    // Members sort by UTF-16 code units, not by code point.
    expect(jcs({ "\u{1F600}": 1, "\uFB33": 2, a: { z: 1, b: [2, { y: 1, x: 2 }] } })).toBe(
      '{"a":{"b":[2,{"x":2,"y":1}],"z":1},"\u{1F600}":1,"\uFB33":2}',
    );
    expect(() => jcs({ n: NaN })).toThrow();
  });

  it("signs an allowed tier 1 ask with the quick key, and above it with the strong one", () => {
    expect(roleFor("approve", 1)).toBe("quick");
    expect(roleFor("approve", 2)).toBe("strong");
    expect(roleFor("approve", 3)).toBe("strong");
    // A rejection can only stop the action.
    expect(roleFor("reject", 3)).toBe("quick");
  });

  it("writes the time in whole seconds, UTC", () => {
    expect(signedAt(Date.UTC(2026, 11, 25, 10, 42, 7, 645))).toBe("2026-12-25T10:42:07Z");
  });
});

describe("the asks", () => {
  it("lists the agent_action asks waiting on this person, through DocChain's own token", async () => {
    world.docs.push({ slug: "doc_policy", n: 3, type: "policy", hash: "h", fields: {} });
    startApprovals(window);
    await refreshApprovals();
    const state = currentApprovals();
    expect(state.on).toBe(true);
    expect(state.asks.map((a) => a.slug).sort()).toEqual(["dc_a", "dc_b"]);
    const exchange = world.requests.find((r) => r.url.endsWith("/v1/oauth/token"))!;
    expect(exchange.form).toEqual({
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      subject_token: "sess_1",
      subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
      audience: "https://dc.test",
    });
    const due = world.requests.find((r) => r.url.includes("/decisions/due"))!;
    expect(new URL(due.url).searchParams.get("approver")).toBe("usr_ada");
    expect(due.headers?.Authorization).toBe(`Bearer ${jwt({ sub: "usr_ada", org: "org_acme" })}`);
    // The token is kept: reading again trades nothing.
    await refreshApprovals();
    expect(world.exchanges).toBe(1);
  });

  it("lists an ask from the person's other space under that space's name, whichever space is open (APP-18)", async () => {
    // igni-core names a further space in the summary it writes (CORE-10);
    // the Inbox reads the person's asks from DocChain, not from the open space.
    world.docs = [ask("dc_c", 1, { summary: "In Release work: Run the deploy" })];
    keepSpace("https://igni.test", "sp-research"); // the phone has a third space open
    startApprovals(window);
    await refreshApprovals();
    forgetSpace();
    expect(currentApprovals().asks.map((a) => a.summary)).toEqual(["In Release work: Run the deploy"]);
  });

  it("shows nothing where igni server lists no DocChain", async () => {
    world.listed = false;
    startApprovals(window);
    await refreshApprovals();
    expect(currentApprovals()).toMatchObject({ on: false, loaded: true, asks: [] });
    expect(world.requests.some((r) => r.url.startsWith("https://dc.test"))).toBe(false);
  });

  it("forgets the asks when the person signs out", async () => {
    startApprovals(window);
    await refreshApprovals();
    setSession({ kind: "signedOut", problem: "" });
    expect(currentApprovals()).toMatchObject({ on: false, asks: [] });
  });

  it("reads an ask's fields, its input as JSON, and treats an ask with no tier as needing the strong key", () => {
    const row = { document_id: "d", slug: "s", title: "T", n: 2, kind: "awaiting" as const, at: null, approvers: [] };
    const typed = (fields: Record<string, unknown>) => ({
      type: { definition: { name: "agent_action" } },
      fields: Object.entries(fields).map(([name, value]) => ({ field: { name }, value })),
    });
    expect(askOf(row, typed({ tool: "edit", input: '{"path":"a.ts"}', expires_at: "2026-12-25T11:00:00Z" }))).toMatchObject({
      n: 2,
      tool: "edit",
      input: { path: "a.ts" },
      tier: 2,
      expiresAt: Date.UTC(2026, 11, 25, 11),
    });
    expect(askOf(row, typed({ input: "rm -rf build" }))?.input).toEqual({ input: "rm -rf build" });
    expect(askOf(row, { type: { definition: { name: "policy" } }, fields: [] })).toBeNull();
  });

  it("says when an ask expires", () => {
    const a = { expiresAt: 10 * 60_000 } as Parameters<typeof expiryWords>[0];
    expect(expiryWords(a, 0)).toBe("Expires in 10 min");
    expect(expiryWords({ ...a, expiresAt: 3 * 3_600_000 }, 0)).toBe("Expires in 3 h");
    expect(expiryWords(a, 11 * 60_000)).toBe("Expired");
    expect(expiryWords({ ...a, expiresAt: null }, 0)).toBe("");
  });

  it("reads JWT claims without checking them", () => {
    expect(claimsOf(jwt({ sub: "u", org: "o" }))).toEqual({ sub: "u", org: "o" });
    expect(claimsOf("not a token")).toEqual({});
  });

  it("finds DocChain by its extension id, without a trailing slash", async () => {
    const { http } = await import("./session");
    if (SIGNED_IN.kind !== "signedIn") throw new Error("signed in");
    expect(await findDocChain(http, SIGNED_IN.session)).toBe("https://dc.test");
  });
});

describe("a decision", () => {
  async function ready() {
    startApprovals(window);
    await refreshApprovals();
  }

  it("allows a tier 2 ask signed by the strong key over DC-2's payload, bound to the chain's head", async () => {
    await ready();
    const now = Date.UTC(2026, 11, 25, 10, 42, 7);
    expect(await decide("dc_a", "approve", window, () => now)).toBe(true);

    expect(keys.signed).toHaveLength(1);
    expect(keys.signed[0]).toMatchObject({ role: "strong", reason: "Allow run_shell" });
    const sent = world.decided[0];
    expect(sent).toMatchObject({ slug: "dc_a", n: 1, decision: "approve" });
    expect(sent.body.device_key_id).toBe("kid_strong");
    const bytes = Buffer.from(String(sent.body.signed_payload), "base64url");
    const payload = JSON.parse(bytes.toString("utf8"));
    expect(payload).toEqual({
      kind: "igni.approval.v1",
      org: "org_acme",
      approver: "usr_ada",
      docchain_slug: "dc_a",
      version_hash: "hash_dc_a",
      action_digest: "digest_dc_a",
      nonce: "nonce_dc_a",
      decision: "approve",
      reason: "",
      device_key_id: "kid_strong",
      signed_at: "2026-12-25T10:42:07Z",
    });
    // The very bytes signed are the payload's canonical form.
    expect(bytes.toString("utf8")).toBe(jcs(payload));
    const valid = await webcrypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      keys.strong!.publicKey,
      Buffer.from(String(sent.body.signature), "base64url"),
      bytes,
    );
    expect(valid).toBe(true);
    expect(currentApprovals().asks.map((a) => a.slug)).toEqual(["dc_b"]);
  });

  it("allows a tier 1 ask with the quick key, and rejects any with it", async () => {
    await ready();
    expect(await decide("dc_b", "approve")).toBe(true);
    expect(await decide("dc_a", { decision: "reject", reason: "Not on Friday" })).toBe(true);
    expect(keys.signed.map((s) => s.role)).toEqual(["quick", "quick"]);
    expect(world.decided.map((d) => [d.slug, d.decision, d.body.device_key_id])).toEqual([
      ["dc_b", "approve", "kid_quick"],
      ["dc_a", "reject", "kid_quick"],
    ]);
  });

  it("signs a rejection's reason, trimmed, and sends the same", async () => {
    await ready();
    expect(await decide("dc_a", { decision: "reject", reason: "  Not on Friday \n" })).toBe(true);

    const sent = world.decided[0];
    expect(sent.body.reason).toBe("Not on Friday");
    const payload = JSON.parse(Buffer.from(String(sent.body.signed_payload), "base64url").toString("utf8"));
    expect(payload).toMatchObject({ decision: "reject", reason: "Not on Friday" });
  });

  it("refuses a rejection without a reason, signing nothing: DocChain asks one", async () => {
    await ready();
    expect(await decide("dc_a", { decision: "reject", reason: "   " })).toBe(false);
    expect(await decide("dc_a", "reject")).toBe(false);

    expect(keys.signed).toEqual([]);
    expect(world.decided).toEqual([]);
    expect(currentApprovals().error).toEqual({ slug: "dc_a", text: "Say why you’re rejecting it." });
  });

  it("signs nothing offline: there is no queue", async () => {
    await ready();
    online(false);
    expect(await decide("dc_a", "approve")).toBe(false);
    expect(currentApprovals().error?.text).toMatch(/offline/);
    expect(keys.signed).toHaveLength(0);
    expect(world.decided).toHaveLength(0);
  });

  it("signs nothing when the ask moved on since it was listed, or its chain doesn't verify", async () => {
    await ready();
    world.docs[0].n = 2;
    expect(await decide("dc_a", "approve")).toBe(false);
    expect(currentApprovals().error?.text).toMatch(/changed/);
    world.docs[1].ok = false;
    expect(await decide("dc_b", "approve")).toBe(false);
    expect(currentApprovals().error?.text).toMatch(/verify/);
    expect(keys.signed).toHaveLength(0);
  });

  it("sends nothing, and says nothing, when Face ID is cancelled", async () => {
    await ready();
    keys.cancel = true;
    expect(await decide("dc_a", "approve")).toBe(false);
    expect(currentApprovals().error).toBeNull();
    expect(currentApprovals().busy).toBeNull();
    expect(world.decided).toHaveLength(0);
  });

  it("asks for the phone to be set up first", async () => {
    await ready();
    keys.ready = false;
    expect(await decide("dc_a", "approve")).toBe(false);
    expect(currentApprovals().error?.text).toMatch(/Set up approvals/);
  });

  it("says so where DocChain can't take a signed decision yet", async () => {
    await ready();
    world.noSignedDecisions = true;
    expect(await decide("dc_a", "approve")).toBe(false);
    expect(currentApprovals().error?.text).toBe("DocChain on this server can’t take a signed decision yet.");
  });

  it("refuses to allow an expired ask", async () => {
    world.docs = [ask("dc_old", 1, { expires_at: "2026-12-25T10:00:00Z" })];
    await ready();
    expect(await decide("dc_old", "approve", window, () => Date.UTC(2026, 11, 25, 10, 1))).toBe(false);
    expect(currentApprovals().error?.text).toMatch(/expired/);
  });

  it("trades the session again after DocChain refuses its token", async () => {
    await ready();
    world.refuseOnce = true;
    expect(await decide("dc_b", "approve")).toBe(true);
    expect(world.exchanges).toBe(2);
  });

  it("keeps the open ask on its page after its decision takes it off the list", async () => {
    await ready();
    openAsk("dc_a");
    expect(await decide("dc_a", { decision: "reject", reason: "Wrong branch" })).toBe(true);
    expect(currentApprovals().open?.slug).toBe("dc_a");
    expect(currentApprovals().asks.some((a) => a.slug === "dc_a")).toBe(false);
  });
});

describe("a chat's request, signed here (CORE-6)", () => {
  it("finds the ask by the request's nonce, or by the call's digest when that is the only one", async () => {
    startApprovals(window);
    await refreshApprovals();
    const asks = currentApprovals().asks;
    expect(askForRequest({ nonce: "nonce_dc_a", action_digest: "digest_dc_b" }, asks)?.slug).toBe("dc_a");
    expect(askForRequest({ nonce: "nonce_gone", action_digest: "digest_dc_a" }, asks)).toBeNull();
    expect(askForRequest({ action_digest: "digest_dc_b" }, asks)?.slug).toBe("dc_b");
    const twins = [...asks, { ...asks[0]!, slug: "dc_twin", nonce: "nonce_twin" }];
    expect(askForRequest({ action_digest: "digest_dc_a" }, twins)).toBeNull();
    expect(askForRequest({}, asks)).toBeNull();
  });

  it("signs the request's ask with the strong key, as its page in the Inbox would", async () => {
    startApprovals(window);
    await refreshApprovals();
    expect(await signRequest("req_1", { nonce: "nonce_dc_a" }, "approve")).toBe(true);
    expect(keys.signed[0]).toMatchObject({ role: "strong", reason: "Allow run_shell" });
    expect(world.decided[0]).toMatchObject({ slug: "dc_a", decision: "approve" });
    const payload = JSON.parse(Buffer.from(String(world.decided[0]!.body.signed_payload), "base64url").toString("utf8"));
    expect(payload).toMatchObject({ docchain_slug: "dc_a", nonce: "nonce_dc_a", action_digest: "digest_dc_a" });
  });

  it("reads the Inbox again for an ask not listed yet", async () => {
    world.docs = [ask("dc_b", 1)];
    startApprovals(window);
    await refreshApprovals();
    world.docs = [ask("dc_b", 1), ask("dc_new", 2)];
    expect(await signRequest("req_1", { nonce: "nonce_dc_new" }, "approve")).toBe(true);
    expect(world.decided[0]).toMatchObject({ slug: "dc_new", decision: "approve" });
  });

  it("says why, under the request, when there is no ask to sign", async () => {
    startApprovals(window);
    await refreshApprovals();
    expect(await signRequest("req_1", { nonce: "nonce_nowhere" }, "approve")).toBe(false);
    expect(currentApprovals().error).toEqual({ slug: "req_1", text: "This ask hasn’t reached your Inbox yet. Try again in a moment." });
    expect(world.decided).toEqual([]);
    expect(keys.signed).toEqual([]);
  });

  it("says a call can only be rejected where this person has no DocChain approvals", () => {
    expect(unsignableWords({ on: false, loaded: true, problem: "" })).toBe(
      "DocChain approvals aren’t on for you on this server, so this call can only be rejected.",
    );
    expect(unsignableWords({ on: true, loaded: true, problem: "No DocChain." })).toBe("No DocChain.");
  });

  it("keeps a refusal from DocChain under the request it was for", async () => {
    keys.ready = false;
    startApprovals(window);
    await refreshApprovals();
    expect(await signRequest("req_1", { nonce: "nonce_dc_a" }, "approve")).toBe(false);
    expect(currentApprovals().error?.slug).toBe("req_1");
    expect(currentApprovals().error?.text).toBe("Set up approvals for this phone in Settings to decide from here.");
  });
});
