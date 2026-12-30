// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const signIn = {
  authenticate: vi.fn(),
  attest: vi.fn(),
  read: vi.fn(),
  keep: vi.fn(),
  forget: vi.fn(),
};
const managed = {
  read: vi.fn(async () => ({})),
  report: vi.fn(async () => undefined),
  addListener: vi.fn(async () => ({ remove() {} })),
};
const request = vi.fn();
vi.mock("@capacitor/core", () => ({
  registerPlugin: (name: string) => (name === "IgniSignIn" ? signIn : managed),
  CapacitorHttp: { request: (options: unknown) => request(options) },
}));

import { resetManaged } from "./managed";
import {
  currentSession,
  findServer,
  mobileWsProtocols,
  mobileWsUrl,
  phoneSignOut,
  resetSession,
  signInTo,
  startSession,
} from "./session";

import { challengeOf, signInDigestOf } from "./signIn";

const SERVER = "https://igni.acme.example";
type Options = { method: string; url: string; data?: Record<string, string> };

/** igni server, as the app's native HTTP reaches it. */
function server(cloud: object = { cloud: "available", gateway_url: "https://fleet.acme.example" }) {
  request.mockImplementation(async ({ url }: Options) => {
    if (url.endsWith("/v1/auth/oidc/token")) return { status: 200, data: { access_token: "tok", expires_in: 2_592_000 } };
    if (url.endsWith("/v1/portal/me")) return { status: 200, data: { email: "ada@acme.example", org_display_name: "Acme" } };
    if (url.endsWith("/v1/me/cloud")) return { status: 200, data: cloud };
    if (url === "https://acme.example/.well-known/igni.json") return { status: 200, data: { api_url: SERVER } };
    return { status: 404, data: null };
  });
}

/** The browser sheet: signs in and comes back with this run's state. */
function browserSignsIn(state?: string) {
  signIn.authenticate.mockImplementation(async ({ url }: { url: string }) => ({
    url: `sh.igni.mobile:/auth/callback?code=abc&state=${state ?? new URL(url).searchParams.get("state")}`,
  }));
}

async function settle() {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true, getPlatform: () => "ios" };
  signIn.read.mockResolvedValue({});
  signIn.attest.mockResolvedValue({ format: "android-key", chain: ["leaf", "root"] });
  signIn.keep.mockResolvedValue(undefined);
  signIn.forget.mockResolvedValue(undefined);
});

afterEach(() => {
  resetSession();
  resetManaged();
  vi.clearAllMocks();
  localStorage.clear();
  delete (window as { Capacitor?: unknown }).Capacitor;
});

describe("the kept session", () => {
  it("is read back as the app starts", async () => {
    const kept = { server: SERVER, token: "tok", expiresAt: Date.now() + 60_000, gateway: "https://fleet.acme.example" };
    signIn.read.mockResolvedValue({ session: JSON.stringify(kept) });
    startSession();
    expect(currentSession().kind).toBe("loading");
    await settle();
    expect(currentSession()).toMatchObject({ kind: "signedIn", session: { token: "tok" } });
  });

  it("is no session once it has expired", async () => {
    signIn.read.mockResolvedValue({ session: JSON.stringify({ server: SERVER, token: "tok", expiresAt: Date.now() - 1 }) });
    startSession();
    await settle();
    expect(currentSession()).toEqual({ kind: "signedOut", problem: "" });
  });
});

describe("signing in", () => {
  it("runs the browser sign-in, keeps the session and connects with it", async () => {
    server();
    browserSignsIn();
    await signInTo(SERVER);

    const [{ url, callbackScheme }] = signIn.authenticate.mock.calls[0] as [{ url: string; callbackScheme: string }];
    expect(callbackScheme).toBe("sh.igni.mobile");
    expect(new URL(url).searchParams.get("code_challenge_method")).toBe("S256");
    const token = (request.mock.calls as [Options][]).find(([o]) => o.url.endsWith("/token"))![0];
    expect(token.data).toMatchObject({ grant_type: "authorization_code", code: "abc" });
    expect(token.data!.code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Attested over this run's code and challenge.
    expect(JSON.parse(token.data!.attestation)).toEqual({ format: "android-key", chain: ["leaf", "root"] });
    expect(signIn.attest).toHaveBeenCalledWith({
      digest: await signInDigestOf("abc", await challengeOf(token.data!.code_verifier)),
    });

    expect(currentSession()).toMatchObject({
      kind: "signedIn",
      session: { server: SERVER, token: "tok", who: "ada@acme.example", org: "Acme", gateway: "https://fleet.acme.example" },
    });
    expect(JSON.parse((signIn.keep.mock.calls[0] as [{ session: string }])[0].session)).toMatchObject({ token: "tok" });
    expect(mobileWsUrl()).toBe("wss://fleet.acme.example/v1/connect");
    expect(mobileWsProtocols()).toEqual(["igni.v1", "igni.bearer.tok"]);
    expect(localStorage.getItem("igni.mobile.server")).toBe(SERVER);
  });

  it("says nothing when the person closes the browser sheet", async () => {
    signIn.authenticate.mockRejectedValue(Object.assign(new Error("closed"), { code: "cancelled" }));
    await signInTo(SERVER);
    expect(currentSession()).toEqual({ kind: "signedOut", problem: "" });
    expect(signIn.keep).not.toHaveBeenCalled();
  });

  it("goes on without an attestation the phone can't make, saying so", async () => {
    server();
    browserSignsIn();
    signIn.attest.mockRejectedValue(new Error("no"));
    await signInTo(SERVER);
    const token = (request.mock.calls as [Options][]).find(([o]) => o.url.endsWith("/token"))![0];
    expect(JSON.parse(token.data!.attestation)).toEqual({ format: "none", why: "failed" });
    expect(currentSession()).toMatchObject({ kind: "signedIn" });
  });

  it("refuses a callback from another run, and never redeems its code", async () => {
    server();
    browserSignsIn("not-this-run");
    await signInTo(SERVER);
    expect(currentSession()).toMatchObject({ kind: "signedOut", problem: expect.stringContaining("somewhere else") });
    expect(request).not.toHaveBeenCalled();
    expect(signIn.attest).not.toHaveBeenCalled();
  });

  it("connects nowhere and offers no token where igni server names no gateway", async () => {
    server({ cloud: "unavailable", reason: "group_local_only", gateway_url: null });
    browserSignsIn();
    await signInTo(SERVER);
    expect(currentSession()).toMatchObject({ kind: "signedIn", session: { gateway: "", noGateway: "group_local_only" } });
    expect(mobileWsUrl()).toBe("");
    expect(mobileWsProtocols()).toBeUndefined();
  });
});

describe("finding the server", () => {
  it("finds it from a work email, or reads an address", async () => {
    server();
    expect(await findServer("ada@acme.example")).toEqual({ ok: true, value: SERVER });
    expect(await findServer("igni.acme.example")).toEqual({ ok: true, value: SERVER });
  });

  it("asks for the address where the email's domain publishes none", async () => {
    request.mockResolvedValue({ status: 404, data: null });
    const found = await findServer("ada@elsewhere.example");
    expect(found.ok).toBe(false);
  });
});

describe("signing out", () => {
  it("leaves the account menu's own Log out alone when the phone holds no session", () => {
    expect(phoneSignOut()).toBe(false);
    expect(signIn.forget).not.toHaveBeenCalled();
  });
});
