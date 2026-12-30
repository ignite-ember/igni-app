/**
 * igni mobile's signing keys (APP-5): two P-256 keys made in the phone's
 * own hardware, which never leave it, and the phone registered with igni
 * server (SRV-1) so a decision it signs can be checked.
 *
 * - The quick key signs tier 1 asks. It works after the phone's first
 *   unlock, without a prompt, so a notification can approve with it (APP-12).
 * - The strong key asks for Face ID, Touch ID or a fingerprint each time it
 *   signs, and stops working when the phone's enrolled faces or fingers
 *   change: the phone then asks to be set up again.
 *
 * The `IgniKeys` plugin holds them: the Secure Enclave and App Attest on
 * iOS, the Android Keystore (StrongBox where the phone has it) and key
 * attestation on Android (`clients/mobile`).
 *
 * Registering, as SRV-1 takes it:
 * 1. `POST /v1/me/devices/challenge` gives a one-time `challenge`.
 * 2. The keys are made. On Android each key's attestation carries
 *    `SHA-256("igni-device-v1." + challenge)`; on iOS App Attest's client
 *    data hash is `SHA-256("igni-device-v1." + challenge + "." +
 *    thumbprint(quick) + "." + thumbprint(strong))`, binding both keys.
 * 3. `POST /v1/me/devices` takes the platform, a name, the challenge, both
 *    public keys as JWKs and the attestation, and answers the device's id.
 *    Each key's id (`kid`) is its RFC 7638 thumbprint.
 *
 * A new install registers by itself once signed in. Each time igni comes
 * back it checks `GET /v1/me/devices` still lists this phone: one that igni
 * server no longer lists (an admin removed it) asks the person before it
 * registers again, as does one whose strong key stopped working. Sign Out
 * deregisters the phone (`DELETE /v1/me/devices/{id}`) and deletes its keys.
 * An igni server without SRV-1 answers 404, and the phone leaves it be.
 */
import { useSyncExternalStore } from "react";

import { whenOpen } from "./appLock";
import { phonePlatform } from "./mobileApp";
import { currentSession, http, isNative, onSignOut, subscribeSession } from "./session";
import { bearer, type Http, type Session } from "./signIn";

export interface Jwk {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
}

export type KeyRole = "quick" | "strong";

export type Attestation =
  | { format: "apple-app-attest"; key_id: string; object: string }
  | { format: "android-key"; quick: string[]; strong: string[] }
  | { format: "none"; why: string };

export interface KeysStatus {
  /** "invalid": kept, but the strong key no longer works (the phone's
   *  enrolled faces or fingers changed) or one of the two is gone. */
  keys: "none" | "ready" | "invalid";
  /** Biometrics enrolled, which the strong key needs. */
  biometrics: boolean;
  /** Can hold keys in hardware at all. */
  hardware: boolean;
  /** The phone's model, for igni server's list: "iPhone", "Pixel 9". */
  name: string;
}

export interface KeysPlugin {
  status(): Promise<KeysStatus>;
  /** Makes both keys, replacing any kept. Each public key is the X9.63
   *  point `04 || x || y`, base64url. */
  create(options: { attestationChallenge: string }): Promise<{ quick: string; strong: string; hardware: string }>;
  attest(options: { clientDataHash: string }): Promise<{
    format: string;
    keyId?: string;
    object?: string;
    quick?: string[];
    strong?: string[];
    why?: string;
  }>;
  /** An ES256 signature over `data`, DER-encoded, base64url. The strong
   *  key asks for biometrics first, saying `reason`. */
  sign(options: { role: KeyRole; data: string; reason: string }): Promise<{ signature: string }>;
  forget(): Promise<void>;
  /** A system alert; true when the person picks `confirm`. */
  ask(options: { title: string; message: string; confirm: string; cancel: string }): Promise<{ confirmed: boolean }>;
}

export type Removal = "revoked" | "keysChanged";

export type DevicePhase =
  /** In a browser, or nobody is signed in. */
  | { kind: "off" }
  | { kind: "checking" }
  | { kind: "registering" }
  | { kind: "ready"; id: string }
  /** igni server no longer lists this phone, or its keys stopped working:
   *  it registers again only once the person says so. */
  | { kind: "removed"; why: Removal }
  | { kind: "needsBiometrics" }
  /** This igni server doesn't register phones (no SRV-1). */
  | { kind: "unoffered" }
  | { kind: "problem"; text: string };

/** This phone's registration, for the person signed in: not a secret. */
export const DEVICE_KEY = "igni.mobile.device";

interface Kept {
  server: string;
  who: string;
  id?: string;
  /** Each key's `kid` (its thumbprint), which a signed decision names. */
  kids?: Record<KeyRole, string>;
  removed?: Removal;
}

const TAG = "igni-device-v1";
/** How often coming back to igni checks the registration. */
export const RECHECK_MS = 60_000;

// ---- Encodings ----

export function base64url(bytes: Uint8Array): string {
  let text = "";
  bytes.forEach((b) => (text += String.fromCharCode(b)));
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64url(text: string): Uint8Array<ArrayBuffer> {
  const plain = text.replace(/-/g, "+").replace(/_/g, "/");
  const padded = plain + "=".repeat((4 - (plain.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

/** A P-256 public key, from its X9.63 point, as a JWK. */
export function jwkOf(point: string): Jwk {
  const raw = fromBase64url(point);
  if (raw.length !== 65 || raw[0] !== 4) throw new Error("Not an uncompressed P-256 point.");
  return { kty: "EC", crv: "P-256", x: base64url(raw.slice(1, 33)), y: base64url(raw.slice(33)) };
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** The key's RFC 7638 thumbprint, which is its `kid`. */
export async function thumbprint(jwk: Jwk): Promise<string> {
  return base64url(await sha256(`{"crv":"${jwk.crv}","kty":"${jwk.kty}","x":"${jwk.x}","y":"${jwk.y}"}`));
}

/** What Android's key attestation carries: the challenge, hashed. */
export async function attestationChallengeOf(challenge: string): Promise<string> {
  return base64url(await sha256(`${TAG}.${challenge}`));
}

/** App Attest's client data hash: the challenge and both keys. */
export async function bindingOf(challenge: string, quick: Jwk, strong: Jwk): Promise<string> {
  return base64url(await sha256(`${TAG}.${challenge}.${await thumbprint(quick)}.${await thumbprint(strong)}`));
}

/** A DER ECDSA signature as JOSE's ES256 one: `r || s`, 32 bytes each. */
export function joseSignature(der: string): string {
  const b = fromBase64url(der);
  let at = 0;
  const length = (): number => {
    const first = b[at++];
    if (first < 0x80) return first;
    let n = 0;
    for (let i = 0; i < (first & 0x7f); i++) n = (n << 8) | b[at++];
    return n;
  };
  const integer = (): Uint8Array => {
    if (b[at++] !== 0x02) throw new Error("Not a DER signature.");
    const n = length();
    let part = b.slice(at, at + n);
    at += n;
    while (part.length > 32 && part[0] === 0) part = part.slice(1);
    if (part.length > 32) throw new Error("Not a P-256 signature.");
    const out = new Uint8Array(32);
    out.set(part, 32 - part.length);
    return out;
  };
  if (b[at++] !== 0x30) throw new Error("Not a DER signature.");
  length();
  const r = integer();
  const s = integer();
  const out = new Uint8Array(64);
  out.set(r);
  out.set(s, 32);
  return base64url(out);
}

export function attestationOf(answer: Awaited<ReturnType<KeysPlugin["attest"]>>): Attestation {
  if (answer.format === "apple-app-attest" && answer.keyId && answer.object) {
    return { format: "apple-app-attest", key_id: answer.keyId, object: answer.object };
  }
  if (answer.format === "android-key" && answer.quick?.length && answer.strong?.length) {
    return { format: "android-key", quick: answer.quick, strong: answer.strong };
  }
  return { format: "none", why: answer.why || "unsupported" };
}

// ---- igni server ----

export type Answer<T> = { ok: true; value: T } | { ok: false; status: number };

async function call<T>(
  h: Http,
  request: Parameters<Http>[0],
  read: (body: unknown) => T | null,
): Promise<Answer<T>> {
  let answer;
  try {
    answer = await h(request);
  } catch {
    return { ok: false, status: 0 };
  }
  if (answer.status < 200 || answer.status > 299) return { ok: false, status: answer.status };
  const value = read(answer.body);
  return value === null ? { ok: false, status: 502 } : { ok: true, value };
}

function text(body: unknown, key: string): string {
  const value = (body as Record<string, unknown> | null)?.[key];
  return typeof value === "string" ? value : "";
}

export function challengeFrom(h: Http, s: Session): Promise<Answer<string>> {
  return call(
    h,
    { method: "POST", url: `${s.server}/v1/me/devices/challenge`, headers: bearer(s.token), json: {} },
    (body) => text(body, "challenge") || null,
  );
}

export interface Registration {
  platform: "ios" | "android";
  name: string;
  challenge: string;
  keys: { quick: Jwk; strong: Jwk };
  attestation: Attestation;
}

export function registerAt(h: Http, s: Session, registration: Registration): Promise<Answer<string>> {
  return call(
    h,
    { method: "POST", url: `${s.server}/v1/me/devices`, headers: bearer(s.token), json: registration },
    (body) => text(body, "id") || null,
  );
}

/** The ids of the person's active devices. */
export function devicesOf(h: Http, s: Session): Promise<Answer<string[]>> {
  return call(h, { method: "GET", url: `${s.server}/v1/me/devices`, headers: bearer(s.token) }, (body) => {
    const list = (body as { devices?: unknown } | null)?.devices;
    if (!Array.isArray(list)) return null;
    return list.map((d) => text(d, "id")).filter(Boolean);
  });
}

/** Deregister: done once igni server no longer has it (404 too). */
export async function removeAt(h: Http, s: Session, id: string): Promise<boolean> {
  try {
    const answer = await h({
      method: "DELETE",
      url: `${s.server}/v1/me/devices/${encodeURIComponent(id)}`,
      headers: bearer(s.token),
      timeout: 5_000,
    });
    return (answer.status >= 200 && answer.status < 300) || answer.status === 404;
  } catch {
    return false;
  }
}

// ---- The phone's registration, live ----

let phase: DevicePhase = { kind: "off" };
let plugin: KeysPlugin | null = null;
let started = false;
let token = "";
let checkedAt = 0;
let running: Promise<void> | null = null;
let unfollow: Array<() => void> = [];
const listeners = new Set<() => void>();

function set(next: DevicePhase): void {
  phase = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useDevice(): DevicePhase {
  return useSyncExternalStore(subscribe, () => phase);
}

/** Hear of each change of phase, outside React (push.ts). */
export const subscribeDevice = subscribe;

export function currentDevice(): DevicePhase {
  return phase;
}

function kept(): Kept | null {
  try {
    const value = JSON.parse(localStorage.getItem(DEVICE_KEY) ?? "null") as Kept | null;
    return value && typeof value.server === "string" && typeof value.who === "string" ? value : null;
  } catch {
    return null;
  }
}

function keep(value: Kept | null): void {
  try {
    if (value) localStorage.setItem(DEVICE_KEY, JSON.stringify(value));
    else localStorage.removeItem(DEVICE_KEY);
  } catch {
    // No storage: the phone checks again next time.
  }
}

function signedIn(): Session | null {
  const s = currentSession();
  return s.kind === "signedIn" ? s.session : null;
}

function ios(w: Window = window): boolean {
  return phonePlatform(w) === "ios";
}

function biometricsName(w: Window = window): string {
  return ios(w) ? "Face ID" : "a fingerprint";
}

const SET_UP_FAILED = "igni couldn’t set up this phone for approvals. Try again.";

// Boxed: Capacitor's plugin answers every property, `then` too (appLock.ts).
async function nativePlugin(w: Window): Promise<{ keys: KeysPlugin } | null> {
  // The phone e2e checks stand in for the plugin (e2e/phone/device.spec.ts).
  const standIn = import.meta.env.DEV ? (w as { __igniKeys?: KeysPlugin }).__igniKeys : undefined;
  if (standIn) return { keys: standIn };
  if (!isNative(w)) return null;
  const { registerPlugin } = await import("@capacitor/core");
  return { keys: registerPlugin<KeysPlugin>("IgniKeys") };
}

/** Start following the session, as igni mobile starts; in a browser it
 *  stays off. */
export async function startDevice(w: Window = window): Promise<void> {
  if (started) return;
  started = true;
  const boxed = await nativePlugin(w);
  if (!boxed) return;
  plugin = boxed.keys;
  unfollow = [
    subscribeSession(follow),
    onSignOut(leave),
    () => w.document.removeEventListener("visibilitychange", onVisible),
  ];
  w.document.addEventListener("visibilitychange", onVisible);
  follow();
}

function follow(): void {
  const s = signedIn();
  if (!s) {
    token = "";
    if (phase.kind !== "off") set({ kind: "off" });
    return;
  }
  if (s.token === token) return;
  token = s.token;
  void check();
}

function onVisible(): void {
  if (document.visibilityState !== "visible" || !signedIn()) return;
  // Back from adding a face or a finger in Settings: check at once.
  if (phase.kind !== "needsBiometrics" && Date.now() - checkedAt < RECHECK_MS) return;
  void check();
}

/** Check the registration, and register a phone that has none. One at a
 *  time: a second call waits on the first. */
export function check(): Promise<void> {
  running ??= checking().finally(() => (running = null));
  return running;
}

async function checking(): Promise<void> {
  const s = signedIn();
  if (!s || !plugin) return;
  checkedAt = Date.now();
  if (phase.kind === "off" || phase.kind === "problem") set({ kind: "checking" });
  const status = await plugin.status().catch((): KeysStatus => ({ keys: "none", biometrics: false, hardware: false, name: "" }));
  let mine = kept();
  // Another person, or another server: this phone's keys aren't theirs.
  if (mine && (mine.server !== s.server || mine.who !== s.who)) {
    await plugin.forget().catch(() => {});
    keep(null);
    mine = null;
  }
  if (mine?.removed) return removed(mine.removed, false);

  if (mine?.id) {
    if (status.keys !== "ready") {
      // The strong key stopped working: igni server's record is no use.
      await removeAt(http, s, mine.id);
      await plugin.forget().catch(() => {});
      keep({ server: s.server, who: s.who, removed: "keysChanged" });
      return removed("keysChanged", true);
    }
    const listed = await devicesOf(http, s);
    if (listed.ok && !listed.value.includes(mine.id)) {
      await plugin.forget().catch(() => {});
      keep({ server: s.server, who: s.who, removed: "revoked" });
      return removed("revoked", true);
    }
    if (!listed.ok && listed.status === 404) return set({ kind: "unoffered" });
    // Listed, or igni server out of reach: as it was.
    return set({ kind: "ready", id: mine.id });
  }
  return register(status);
}

function removed(why: Removal, ask: boolean): void {
  set({ kind: "removed", why });
  // Asked apart from the check, which ends now: a Set Up waits on it.
  if (ask && !askingAgain) void askAgain(why);
}

let askingAgain = false;

async function askAgain(why: Removal): Promise<void> {
  if (!plugin) return;
  askingAgain = true;
  await whenOpen();
  const message =
    why === "revoked"
      ? "This phone was removed from igni’s approvals, so it can’t approve for you now."
      : ios()
        ? "Face ID changed on this phone, so its approval keys stopped working."
        : "The fingerprints on this phone changed, so its approval keys stopped working.";
  const { confirmed } = await plugin
    .ask(
      ios()
        ? { title: "Set Up Approvals Again?", message, confirm: "Set Up", cancel: "Not Now" }
        : { title: "Set up approvals again?", message, confirm: "Set up", cancel: "Not now" },
    )
    .catch(() => ({ confirmed: false }));
  askingAgain = false;
  if (confirmed && phase.kind === "removed") await setUpAgain();
}

async function register(known?: KeysStatus): Promise<void> {
  const s = signedIn();
  if (!s || !plugin) return;
  const status = known ?? (await plugin.status().catch(() => null));
  if (!status?.hardware) return set({ kind: "problem", text: "This phone can’t keep signing keys, so it can’t approve." });
  if (!status.biometrics) return set({ kind: "needsBiometrics" });
  set({ kind: "registering" });

  const challenge = await challengeFrom(http, s);
  if (!challenge.ok) {
    return set(challenge.status === 404 ? { kind: "unoffered" } : { kind: "problem", text: SET_UP_FAILED });
  }
  try {
    const made = await plugin.create({ attestationChallenge: await attestationChallengeOf(challenge.value) });
    const keys = { quick: jwkOf(made.quick), strong: jwkOf(made.strong) };
    const attestation = attestationOf(
      await plugin.attest({ clientDataHash: await bindingOf(challenge.value, keys.quick, keys.strong) }),
    );
    const registered = await registerAt(http, s, {
      platform: ios() ? "ios" : "android",
      name: status.name || (ios() ? "iPhone" : "Android phone"),
      challenge: challenge.value,
      keys,
      attestation,
    });
    if (!registered.ok) {
      await plugin.forget().catch(() => {});
      return set({
        kind: "problem",
        text:
          registered.status === 400 || registered.status === 422
            ? "igni server couldn’t verify this phone, so it can’t approve from it."
            : SET_UP_FAILED,
      });
    }
    const kids = { quick: await thumbprint(keys.quick), strong: await thumbprint(keys.strong) };
    keep({ server: s.server, who: s.who, id: registered.value, kids });
    set({ kind: "ready", id: registered.value });
  } catch (error) {
    await plugin.forget().catch(() => {});
    const code = (error as { code?: unknown } | null)?.code;
    set(code === "noBiometrics" ? { kind: "needsBiometrics" } : { kind: "problem", text: SET_UP_FAILED });
  }
}

/** Settings' Set Up Again, or Try Again: register this phone afresh. */
export async function setUpAgain(): Promise<void> {
  const s = signedIn();
  if (!s) return;
  keep(null);
  await (running ?? Promise.resolve());
  running = register().finally(() => (running = null));
  return running;
}

/** As the person signs out: igni server forgets this phone, and the
 *  phone its keys. */
async function leave(s: Session): Promise<void> {
  const mine = kept();
  if (mine?.id && mine.server === s.server) await removeAt(http, s, mine.id);
  keep(null);
  await plugin?.forget().catch(() => {});
  token = "";
  set({ kind: "off" });
}

/** Sign `data` (base64url) with this phone's key, as JOSE's ES256: the
 *  approvals (APP-7) and notification actions (APP-12) use it. */
export async function signWith(role: KeyRole, data: string, reason: string): Promise<string> {
  if (!plugin || phase.kind !== "ready") throw new Error("This phone isn’t set up for approvals.");
  const { signature } = await plugin.sign({ role, data, reason });
  return joseSignature(signature);
}

/** The `kid` of this phone's key in that role, as igni server holds it
 *  (SRV-2's JWK set), or "" where the phone isn't set up. */
export function keyIdOf(role: KeyRole): string {
  const mine = kept();
  const s = signedIn();
  if (phase.kind !== "ready" || !mine?.kids || !s || mine.server !== s.server) return "";
  return mine.kids[role] ?? "";
}

/** What Settings says, in the platform's words. */
export function deviceWords(p: DevicePhase, w: Window = window): { detail: string; footer: string } {
  const strong = ios(w) ? "Face ID" : "your fingerprint";
  switch (p.kind) {
    case "ready":
      return {
        detail: "Set Up",
        footer: `igni signs your approvals with keys that never leave this phone, and asks for ${strong} where an approval needs it.`,
      };
    case "checking":
    case "registering":
      return { detail: "Setting Up…", footer: "" };
    case "removed":
      return {
        detail: "Removed",
        footer:
          p.why === "revoked"
            ? "This phone was removed from igni’s approvals. Set it up again to approve from it."
            : `${ios(w) ? "Face ID" : "The fingerprints on this phone"} changed, so its approval keys stopped working. Set it up again to approve from it.`,
      };
    case "needsBiometrics":
      return {
        detail: "Off",
        footer: `Add ${biometricsName(w)} in Settings to approve from this phone.`,
      };
    case "problem":
      return { detail: "Not Set Up", footer: p.text };
    default:
      return { detail: "", footer: "" };
  }
}

/** For the checks: forget everything this module holds. */
export function resetDevice(): void {
  unfollow.forEach((stop) => stop());
  unfollow = [];
  phase = { kind: "off" };
  plugin = null;
  started = false;
  token = "";
  checkedAt = 0;
  running = null;
  askingAgain = false;
  listeners.clear();
}
