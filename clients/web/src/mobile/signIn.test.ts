import { describe, expect, it, vi } from "vitest";

import {
  authorizeUrl,
  challengeOf,
  discoverServer,
  emailDomain,
  gatewayFor,
  keptSession,
  newState,
  newVerifier,
  pinned,
  readCallback,
  redeem,
  REDIRECT_URI,
  serverAddress,
  signInAttestationOf,
  signInDigestOf,
  typedFormOf,
  SignInError,
  whoIs,
  type Http,
  type HttpRequest,
} from "./signIn";

function answering(...answers: { status: number; body?: unknown }[]) {
  const seen: HttpRequest[] = [];
  const http: Http = vi.fn(async (req) => {
    seen.push(req);
    const next = answers.shift();
    if (!next) throw new Error("offline");
    return { status: next.status, body: next.body ?? null };
  });
  return { http, seen };
}

function failure(fn: () => unknown): SignInError {
  try {
    fn();
  } catch (e) {
    if (e instanceof SignInError) return e;
    throw e;
  }
  throw new Error("did not fail");
}

describe("serverAddress", () => {
  it("reads back the server it offers again after Sign Out", () => {
    expect(typedFormOf("https://igni.acme.example")).toBe("igni.acme.example");
    expect(serverAddress(typedFormOf("https://igni.acme.example:8443"))).toEqual({
      ok: true,
      value: "https://igni.acme.example:8443",
    });
    expect(serverAddress(typedFormOf("http://localhost:8787"), { loopbackHttp: true })).toEqual({
      ok: true,
      value: "http://localhost:8787",
    });
  });

  it("reads a bare host as https, and drops a trailing slash", () => {
    expect(serverAddress(" igni.acme.example ")).toEqual({ ok: true, value: "https://igni.acme.example" });
    expect(serverAddress("https://acme.example/igni/")).toEqual({ ok: true, value: "https://acme.example/igni" });
  });

  it("refuses plaintext, a bare word, credentials and queries", () => {
    expect(serverAddress("http://igni.acme.example").ok).toBe(false);
    expect(serverAddress("igni").ok).toBe(false);
    expect(serverAddress("https://ada:pw@igni.acme.example").ok).toBe(false);
    expect(serverAddress("https://igni.acme.example/?next=x").ok).toBe(false);
    expect(serverAddress("   ").ok).toBe(false);
  });

  it("takes a lab server on this machine only when asked to", () => {
    expect(serverAddress("http://localhost:8000").ok).toBe(false);
    expect(serverAddress("http://localhost:8000", { loopbackHttp: true })).toEqual({
      ok: true,
      value: "http://localhost:8000",
    });
  });
});

describe("discoverServer", () => {
  it("reads the server an email's domain publishes", async () => {
    const { http, seen } = answering({ status: 200, body: { api_url: "https://igni.acme.example/" } });
    expect(await discoverServer(http, "Ada@Acme.Example")).toBe("https://igni.acme.example");
    expect(seen[0].url).toBe("https://acme.example/.well-known/igni.json");
  });

  it("finds nothing where the domain publishes nothing, or something unsafe", async () => {
    expect(await discoverServer(answering({ status: 404 }).http, "ada@acme.example")).toBe("");
    expect(await discoverServer(answering({ status: 200, body: { api_url: "http://igni.acme.example" } }).http, "ada@acme.example")).toBe("");
    expect(await discoverServer(answering().http, "ada@acme.example")).toBe("");
    expect(await discoverServer(answering().http, "not an email")).toBe("");
  });

  it("knows an email from an address", () => {
    expect(emailDomain("ada@acme.example")).toBe("acme.example");
    expect(emailDomain("igni.acme.example")).toBe("");
    expect(emailDomain("ada@localhost")).toBe("");
  });
});

describe("PKCE", () => {
  it("makes a 43-character verifier and a fresh state each time", () => {
    const v = newVerifier();
    expect(v).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newVerifier()).not.toBe(v);
    expect(newState()).not.toBe(newState());
  });

  it("derives the S256 challenge RFC 7636 gives", async () => {
    expect(await challengeOf("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("asks igni server's sign-in for this app, with its challenge and state", () => {
    const url = new URL(authorizeUrl("https://igni.acme.example", "c".repeat(43), "s1"));
    expect(url.origin + url.pathname).toBe("https://igni.acme.example/v1/auth/oidc");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "igni-mobile",
      redirect_uri: "sh.igni.mobile:/auth/callback",
      response_type: "code",
      code_challenge: "c".repeat(43),
      code_challenge_method: "S256",
      state: "s1",
    });
  });
});

describe("readCallback", () => {
  it("takes the code from this run's callback", () => {
    expect(readCallback(`${REDIRECT_URI}?code=abc&state=s1`, "s1")).toBe("abc");
  });

  it("refuses another run's callback, before reading anything else", () => {
    expect(failure(() => readCallback(`${REDIRECT_URI}?code=abc&state=other`, "s1")).kind).toBe("state");
    expect(failure(() => readCallback(`${REDIRECT_URI}?error=server_error`, "s1")).kind).toBe("state");
  });

  it("refuses a callback that isn't the app's", () => {
    expect(failure(() => readCallback("https://evil.example/auth/callback?code=abc&state=s1", "s1")).kind).toBe("refused");
    expect(failure(() => readCallback("sh.igni.mobile:/other?code=abc&state=s1", "s1")).kind).toBe("refused");
  });

  it("reads igni server's errors, a turned-down sign-in as cancelled", () => {
    expect(failure(() => readCallback(`${REDIRECT_URI}?error=access_denied&state=s1`, "s1")).kind).toBe("cancelled");
    const refused = failure(() =>
      readCallback(`${REDIRECT_URI}?error=server_error&error_description=IdP+down&state=s1`, "s1"),
    );
    expect(refused.kind).toBe("refused");
    expect(refused.message).toBe("IdP down");
    expect(failure(() => readCallback(`${REDIRECT_URI}?state=s1`, "s1")).kind).toBe("refused");
  });
});

const NONE = { format: "none", why: "unsupported" } as const;

describe("the phone's attestation", () => {
  it("is made over the code and this run's challenge, as igni server checks it", async () => {
    // SHA-256("igni-sign-in-v1.abc.xyz"), igni server's
    // tests/test_igni_mobile_attests_itself_as_it_signs_in.py.
    expect(await signInDigestOf("abc", "xyz")).toBe("y8gf7Elm72-Z7EJuxEjon5iVvXGNPLvByEUgoehlhm4");
  });

  it("goes in igni server's words, or says why there is none", () => {
    expect(signInAttestationOf({ format: "apple-app-attest", keyId: "k", object: "o" })).toEqual({
      format: "apple-app-attest",
      key_id: "k",
      object: "o",
    });
    expect(signInAttestationOf({ format: "android-key", chain: ["leaf", "root"] })).toEqual({
      format: "android-key",
      chain: ["leaf", "root"],
    });
    expect(signInAttestationOf({ format: "android-key", chain: [] })).toEqual(NONE);
    expect(signInAttestationOf({ format: "none", why: "unreachable" })).toEqual({ format: "none", why: "unreachable" });
  });
});

describe("redeem", () => {
  it("trades the code and verifier for a session, form-encoded", async () => {
    const { http, seen } = answering({ status: 200, body: { access_token: "tok", token_type: "Bearer", expires_in: 60 } });
    expect(await redeem(http, "https://igni.acme.example", "abc", "v".repeat(43), NONE, 1000)).toEqual({
      token: "tok",
      expiresAt: 61_000,
    });
    expect(seen[0]).toMatchObject({
      method: "POST",
      url: "https://igni.acme.example/v1/auth/oidc/token",
      form: {
        grant_type: "authorization_code",
        code: "abc",
        redirect_uri: "sh.igni.mobile:/auth/callback",
        client_id: "igni-mobile",
        code_verifier: "v".repeat(43),
        attestation: '{"format":"none","why":"unsupported"}',
      },
    });
  });

  it("says why igni server refused", async () => {
    const { http } = answering({ status: 400, body: { error: "invalid_grant", error_description: "The code has expired" } });
    await expect(redeem(http, "https://igni.acme.example", "abc", "v", NONE)).rejects.toMatchObject({
      kind: "refused",
      message: "igni server refused the sign-in: The code has expired",
    });
  });

  it("says when igni server can't be reached", async () => {
    await expect(redeem(answering().http, "https://igni.acme.example", "abc", "v", NONE)).rejects.toMatchObject({
      kind: "network",
    });
  });
});

describe("who and where", () => {
  it("reads who the token is", async () => {
    const { http, seen } = answering({ status: 200, body: { email: "ada@acme.example", org_display_name: "Acme" } });
    expect(await whoIs(http, "https://igni.acme.example", "tok")).toEqual({ who: "ada@acme.example", org: "Acme" });
    expect(seen[0].headers?.Authorization).toBe("Bearer tok");
    expect(await whoIs(answering({ status: 401 }).http, "https://s.example", "tok")).toEqual({ who: "", org: "" });
  });

  it("takes the gateway igni server names, and why there is none", async () => {
    const available = answering({ status: 200, body: { cloud: "available", gateway_url: "https://fleet.acme.example/" } });
    expect(await gatewayFor(available.http, "https://igni.acme.example", "tok")).toEqual({
      gateway: "https://fleet.acme.example",
      noGateway: "",
    });
    expect(available.seen[0].url).toBe("https://igni.acme.example/v1/me/cloud");
    const off = answering({ status: 200, body: { cloud: "unavailable", reason: "group_local_only", gateway_url: null } });
    expect(await gatewayFor(off.http, "https://s.example", "tok")).toEqual({ gateway: "", noGateway: "group_local_only" });
    const unknown = answering({ status: 200, body: { cloud: "maybe", gateway_url: "https://g.example" } });
    expect((await gatewayFor(unknown.http, "https://s.example", "tok")).gateway).toBe("");
    expect(await gatewayFor(answering().http, "https://s.example", "tok")).toEqual({ gateway: "", noGateway: "unreachable" });
  });
});

describe("keptSession", () => {
  const session = {
    server: "https://igni.acme.example",
    token: "tok",
    expiresAt: 2000,
    gateway: "https://fleet.acme.example",
    noGateway: "",
    who: "ada@acme.example",
    org: "Acme",
  };

  it("reads a kept session back", () => {
    expect(keptSession(JSON.stringify(session), 1000)).toEqual(session);
  });

  it("drops an expired or damaged one", () => {
    expect(keptSession(JSON.stringify(session), 2000)).toBeNull();
    expect(keptSession("{", 0)).toBeNull();
    expect(keptSession(JSON.stringify({ ...session, token: "" }), 0)).toBeNull();
    expect(keptSession(undefined)).toBeNull();
  });
});

describe("pinned", () => {
  const jwt = (claims: Record<string, unknown>) =>
    `h.${btoa(JSON.stringify(claims)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}.s`;
  const unpinned = { token: jwt({ sub: "usr_ada", exp: 2_000 }), expiresAt: 2_000_000 };

  it("pins a session that names no organization to the one igni server says, as the desktop does", async () => {
    const pinnedToken = jwt({ sub: "usr_ada", org: "org_acme", exp: 3_000 });
    const { http, seen } = answering(
      { status: 200, body: { email: "ada@acme.example", org_id: "org_acme" } },
      { status: 200, body: { access_token: pinnedToken, handoff_code: "h", token_type: "bearer" } },
    );
    expect(await pinned(http, "https://igni.acme.example", unpinned)).toEqual({ token: pinnedToken, expiresAt: 3_000_000 });
    expect(seen.map((r) => `${r.method} ${r.url}`)).toEqual([
      "GET https://igni.acme.example/v1/portal/me",
      "POST https://igni.acme.example/v1/cli/token",
    ]);
    expect(seen[1].json).toEqual({ org_id: "org_acme" });
    expect(seen[1].headers?.Authorization).toBe(`Bearer ${unpinned.token}`);
  });

  it("keeps a session that already names its organization, without asking", async () => {
    const session = { token: jwt({ sub: "usr_ada", org: "org_acme" }), expiresAt: 5 };
    const { http, seen } = answering();
    expect(await pinned(http, "https://igni.acme.example", session)).toBe(session);
    expect(seen).toEqual([]);
  });

  it("keeps the session as it was where igni server won't pin it", async () => {
    for (const answers of [
      [{ status: 200, body: { email: "ada@acme.example" } }],
      [{ status: 401 }],
      [{ status: 200, body: { org_id: "org_acme" } }, { status: 403, body: { detail: "not a member" } }],
      [{ status: 200, body: { org_id: "org_acme" } }],
    ]) {
      expect(await pinned(answering(...answers).http, "https://igni.acme.example", unpinned)).toBe(unpinned);
    }
  });
});
