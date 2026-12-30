// @vitest-environment jsdom
import { createHash, generateKeyPairSync, sign as nodeSign, webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionPhase } from "./session";
import type { HttpRequest } from "./signIn";

let session: SessionPhase = { kind: "loading" };
const sessionListeners = new Set<() => void>();
const setSession = (next: SessionPhase) => {
  session = next;
  sessionListeners.forEach((l) => l());
};
let leaving: ((s: unknown) => Promise<void>) | null = null;

/** igni server, as SRV-1 answers: the requests it saw, and its devices. */
const server = {
  requests: [] as HttpRequest[],
  devices: [] as string[],
  next: 1,
  offered: true,
  refuse: false,
};
vi.mock("./session", () => ({
  currentSession: () => session,
  isNative: () => false,
  subscribeSession: (l: () => void) => {
    sessionListeners.add(l);
    return () => void sessionListeners.delete(l);
  },
  onSignOut: (step: (s: unknown) => Promise<void>) => {
    leaving = step;
    return () => (leaving = null);
  },
  http: async (request: HttpRequest) => {
    server.requests.push(request);
    const path = new URL(request.url).pathname;
    if (!server.offered) return { status: 404, body: null };
    if (request.method === "POST" && path === "/v1/me/devices/challenge") {
      return { status: 201, body: { challenge: `ch${server.next}`, expires_in: 300 } };
    }
    if (request.method === "POST" && path === "/v1/me/devices") {
      if (server.refuse) return { status: 400, body: { error: "attestation_failed" } };
      const id = `dev_${server.next++}`;
      server.devices.push(id);
      return { status: 201, body: { id } };
    }
    if (request.method === "GET" && path === "/v1/me/devices") {
      return { status: 200, body: { devices: server.devices.map((id) => ({ id })) } };
    }
    if (request.method === "DELETE") {
      const id = decodeURIComponent(path.split("/").pop()!);
      server.devices = server.devices.filter((d) => d !== id);
      return { status: 204, body: null };
    }
    return { status: 404, body: null };
  },
}));
vi.mock("./appLock", () => ({ whenOpen: async () => {} }));
let platform: "ios" | "android" = "ios";
vi.mock("./mobileApp", () => ({ phonePlatform: () => platform }));

import {
  attestationChallengeOf,
  base64url,
  bindingOf,
  currentDevice,
  DEVICE_KEY,
  deviceWords,
  fromBase64url,
  joseSignature,
  jwkOf,
  keyIdOf,
  resetDevice,
  setUpAgain,
  signWith,
  startDevice,
  thumbprint,
  type KeysPlugin,
  type KeysStatus,
} from "./device";

const SESSION = { server: "https://igni.acme.example", token: "tok", who: "ada@acme.test" };
const signedIn = (who = SESSION.who): SessionPhase => ({ kind: "signedIn", session: { ...SESSION, who } }) as SessionPhase;

/** A real P-256 public key, as the plugin answers it. */
async function point(): Promise<string> {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return base64url(new Uint8Array(await webcrypto.subtle.exportKey("raw", pair.publicKey)));
}

/** The phone, as the `IgniKeys` plugin answers for it. */
function phone(over: Partial<KeysStatus> = {}) {
  const p = {
    status: { keys: "none", biometrics: true, hardware: true, name: "iPhone", ...over } as KeysStatus,
    made: [] as string[],
    hashes: [] as string[],
    forgets: 0,
    asked: [] as string[],
    confirm: true,
    plugin: {} as KeysPlugin,
  };
  p.plugin = {
    status: vi.fn(async () => p.status),
    create: vi.fn(async ({ attestationChallenge }) => {
      p.made.push(attestationChallenge);
      p.status = { ...p.status, keys: "ready" };
      return { quick: await point(), strong: await point(), hardware: "secureEnclave" };
    }),
    attest: vi.fn(async ({ clientDataHash }) => {
      p.hashes.push(clientDataHash);
      return { format: "apple-app-attest", keyId: "kid", object: "obj" };
    }),
    sign: vi.fn(async () => ({ signature: "" })),
    forget: vi.fn(async () => {
      p.forgets++;
      p.status = { ...p.status, keys: "none" };
    }),
    ask: vi.fn(async ({ message }) => {
      p.asked.push(message);
      return { confirmed: p.confirm };
    }),
  };
  (window as unknown as { __igniKeys?: KeysPlugin }).__igniKeys = p.plugin;
  return p;
}

const settled = (kind: string) => vi.waitFor(() => expect(currentDevice().kind).toBe(kind));
const kept = () => JSON.parse(localStorage.getItem(DEVICE_KEY) ?? "null");
const posted = () => server.requests.filter((r) => r.method === "POST" && r.url.endsWith("/v1/me/devices"));

beforeEach(() => {
  session = { kind: "loading" };
  sessionListeners.clear();
  leaving = null;
  Object.assign(server, { requests: [], devices: [], next: 1, offered: true, refuse: false });
  platform = "ios";
  localStorage.clear();
});

afterEach(() => {
  resetDevice();
  delete (window as unknown as { __igniKeys?: unknown }).__igniKeys;
});

describe("encodings", () => {
  it("reads a public key's point as the JWK WebCrypto would export", async () => {
    const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
    const raw = new Uint8Array(await webcrypto.subtle.exportKey("raw", pair.publicKey));
    const jwk = await webcrypto.subtle.exportKey("jwk", pair.publicKey);
    expect(jwkOf(base64url(raw))).toEqual({ kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y });
    expect(() => jwkOf(base64url(raw.slice(1)))).toThrow();
  });

  it("names a key by its RFC 7638 thumbprint, members in order", async () => {
    const jwk = jwkOf(await point());
    const canonical = `{"crv":"P-256","kty":"EC","x":"${jwk.x}","y":"${jwk.y}"}`;
    expect(await thumbprint(jwk)).toBe(createHash("sha256").update(canonical).digest("base64url"));
  });

  it("hashes the challenge for Android, and the challenge with both keys for App Attest", async () => {
    const [q, s] = [jwkOf(await point()), jwkOf(await point())];
    const sha = (t: string) => createHash("sha256").update(t).digest("base64url");
    expect(await attestationChallengeOf("abc")).toBe(sha("igni-device-v1.abc"));
    expect(await bindingOf("abc", q, s)).toBe(sha(`igni-device-v1.abc.${await thumbprint(q)}.${await thumbprint(s)}`));
  });

  it("turns the phone's DER signatures into ES256 ones that verify", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const verifier = await webcrypto.subtle.importKey(
      "jwk",
      publicKey.export({ format: "jwk" }),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    // Enough signatures that some have a short r or s, or a leading zero.
    for (let i = 0; i < 40; i++) {
      const data = new TextEncoder().encode(`decision ${i}`);
      const der = nodeSign("sha256", data, { key: privateKey, dsaEncoding: "der" });
      const jose = fromBase64url(joseSignature(base64url(new Uint8Array(der))));
      expect(jose.length).toBe(64);
      expect(await webcrypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifier, jose, data)).toBe(true);
    }
  });
});

describe("registering", () => {
  it("stays off in a browser", async () => {
    setSession(signedIn());
    await startDevice();
    expect(currentDevice()).toEqual({ kind: "off" });
    expect(server.requests).toEqual([]);
  });

  it("registers a new install once signed in, binding its keys to the challenge", async () => {
    const p = phone();
    await startDevice();
    expect(currentDevice().kind).toBe("off");
    setSession(signedIn());
    await settled("ready");

    expect(p.made).toEqual([await attestationChallengeOf("ch1")]);
    const body = posted()[0].json as { platform: string; name: string; challenge: string; keys: { quick: never; strong: never }; attestation: unknown };
    expect(body).toMatchObject({ platform: "ios", name: "iPhone", challenge: "ch1" });
    expect(p.hashes).toEqual([await bindingOf("ch1", body.keys.quick, body.keys.strong)]);
    expect(body.attestation).toEqual({ format: "apple-app-attest", key_id: "kid", object: "obj" });
    expect(posted()[0].headers?.Authorization).toBe("Bearer tok");
    expect(currentDevice()).toEqual({ kind: "ready", id: "dev_1" });
    // Each key's id, as a signed decision names it (APP-7).
    expect(kept()).toEqual({
      server: SESSION.server,
      who: SESSION.who,
      id: "dev_1",
      kids: { quick: await thumbprint(body.keys.quick), strong: await thumbprint(body.keys.strong) },
    });
    expect(keyIdOf("strong")).toBe(await thumbprint(body.keys.strong));
  });

  it("opens again as it was: still listed, nothing registered again", async () => {
    phone();
    setSession(signedIn());
    await startDevice();
    await settled("ready");
    resetDevice();
    server.requests = [];

    const p = phone({ keys: "ready" });
    await startDevice();
    await settled("ready");
    expect(server.requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual(["GET /v1/me/devices"]);
    expect(p.made).toEqual([]);
  });

  it("leaves an igni server without SRV-1 be", async () => {
    const p = phone();
    server.offered = false;
    setSession(signedIn());
    await startDevice();
    await settled("unoffered");
    expect(p.made).toEqual([]);
    expect(deviceWords(currentDevice()).detail).toBe("");
  });

  it("asks for biometrics before making keys", async () => {
    const p = phone({ biometrics: false });
    setSession(signedIn());
    await startDevice();
    await settled("needsBiometrics");
    expect(p.made).toEqual([]);
    expect(deviceWords(currentDevice()).footer).toBe("Add Face ID in Settings to approve from this phone.");
    platform = "android";
    expect(deviceWords(currentDevice()).footer).toBe("Add a fingerprint in Settings to approve from this phone.");
  });

  it("drops its keys when igni server can't verify the phone", async () => {
    const p = phone();
    server.refuse = true;
    setSession(signedIn());
    await startDevice();
    await settled("problem");
    expect(p.forgets).toBeGreaterThan(0);
    expect(kept()).toBe(null);
    expect(currentDevice()).toEqual({
      kind: "problem",
      text: "igni server couldn’t verify this phone, so it can’t approve from it.",
    });
  });
});

describe("removed", () => {
  async function registered() {
    const p = phone();
    setSession(signedIn());
    await startDevice();
    await settled("ready");
    return p;
  }

  it("a phone igni server no longer lists asks, and registers again once told to", async () => {
    await registered();
    server.devices = [];
    resetDevice();
    const p = phone({ keys: "ready" });
    await startDevice();
    await vi.waitFor(() => expect(p.asked).toHaveLength(1));
    expect(p.asked[0]).toBe("This phone was removed from igni’s approvals, so it can’t approve for you now.");
    expect(p.forgets).toBe(1);
    await vi.waitFor(() => expect(currentDevice()).toEqual({ kind: "ready", id: "dev_2" }));
  });

  it("Not Now keeps it removed, across a restart, until Set Up Again", async () => {
    await registered();
    server.devices = [];
    resetDevice();
    let p = phone({ keys: "ready" });
    p.confirm = false;
    await startDevice();
    await vi.waitFor(() => expect(p.asked).toHaveLength(1));
    await settled("removed");
    expect(currentDevice()).toEqual({ kind: "removed", why: "revoked" });
    expect(posted()).toHaveLength(1);

    resetDevice();
    p = phone();
    await startDevice();
    await settled("removed");
    expect(p.asked).toEqual([]);
    expect(deviceWords(currentDevice()).detail).toBe("Removed");

    await setUpAgain();
    expect(currentDevice()).toEqual({ kind: "ready", id: "dev_2" });
  });

  it("a strong key that stopped working deregisters, and asks", async () => {
    await registered();
    resetDevice();
    const p = phone({ keys: "invalid" });
    p.confirm = false;
    await startDevice();
    await vi.waitFor(() => expect(p.asked).toHaveLength(1));
    expect(p.asked[0]).toBe("Face ID changed on this phone, so its approval keys stopped working.");
    expect(server.devices).toEqual([]);
    expect(currentDevice()).toEqual({ kind: "removed", why: "keysChanged" });
  });

  it("another person's sign-in starts afresh", async () => {
    await registered();
    resetDevice();
    const p = phone({ keys: "ready" });
    setSession(signedIn("grace@acme.test"));
    await startDevice();
    await settled("ready");
    expect(p.forgets).toBe(1);
    expect(currentDevice()).toEqual({ kind: "ready", id: "dev_2" });
    expect(kept().who).toBe("grace@acme.test");
  });
});

describe("signing out and signing", () => {
  it("Sign Out deregisters the phone and deletes its keys", async () => {
    const p = phone();
    setSession(signedIn());
    await startDevice();
    await settled("ready");
    await leaving!(SESSION);
    expect(server.devices).toEqual([]);
    expect(p.forgets).toBe(1);
    expect(kept()).toBe(null);
    expect(currentDevice()).toEqual({ kind: "off" });
  });

  it("signs with the key asked for, as ES256", async () => {
    const p = phone();
    setSession(signedIn());
    await startDevice();
    await settled("ready");
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const der = nodeSign("sha256", Buffer.from("x"), { key: privateKey, dsaEncoding: "der" });
    vi.mocked(p.plugin.sign).mockResolvedValue({ signature: base64url(new Uint8Array(der)) });
    const signature = await signWith("strong", "eA", "Approve the deploy");
    expect(p.plugin.sign).toHaveBeenCalledWith({ role: "strong", data: "eA", reason: "Approve the deploy" });
    expect(fromBase64url(signature)).toHaveLength(64);
  });
});
