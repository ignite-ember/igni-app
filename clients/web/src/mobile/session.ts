/**
 * igni mobile's session, live (APP-4): the sign-in steps of `signIn.ts`
 * run with the phone's own pieces, and the result kept.
 *
 * - The system browser and the callback: the `IgniSignIn` plugin, with
 *   `ASWebAuthenticationSession` on iOS and a Custom Tab on Android
 *   (`clients/mobile`). Signing in happens in the browser, never in the
 *   app's web view: the company's single sign-on and its passkeys work
 *   there, and the app never sees a password.
 * - The session is kept by the same plugin, in the Keychain (this device
 *   only, after first unlock) on iOS and under an Android Keystore key on
 *   Android, so it survives a restart; Sign Out deletes it.
 * - HTTP to igni server goes through Capacitor's native HTTP, which a web
 *   page's cross-origin rules don't stop: igni server need not admit the
 *   app's origin.
 *
 * In a browser (the dev server, the e2e checks) the browser is a popup
 * that posts the callback back, and the session is kept in local storage:
 * neither runs in the app.
 *
 * The connection then goes to the gateway the MDM set, the one the person
 * chose, or the one igni server named, carrying the session as the
 * `igni.bearer.<token>` subprotocol the Fleet gateway reads, the one a web
 * page can set (`protocol/wsEndpoint.ts`).
 */
import { useSyncExternalStore } from "react";

import { currentManaged, mobileWsUrl as managedWsUrl, READ_OPTIONS } from "./managed";
import { connectUrlOf } from "./managedConfig";
import { isMobileApp } from "./mobileApp";
import { forgetSpace, keptSpace, withSpace } from "./spaceChoice";
import {
  authorizeUrl,
  CALLBACK_SCHEME,
  challengeOf,
  discoverServer,
  emailDomain,
  gatewayFor,
  pinned,
  keptSession,
  newState,
  newVerifier,
  readCallback,
  redeem,
  serverAddress,
  signInAttestationOf,
  signInDigestOf,
  SignInError,
  whoIs,
  type Http,
  type Session,
  type SignInAttestation,
} from "./signIn";

export type SessionPhase =
  | { kind: "loading" }
  | { kind: "signedOut"; problem: string }
  | { kind: "signingIn"; server: string }
  | { kind: "signedIn"; session: Session };

interface SignInPlugin {
  authenticate(options: { url: string; callbackScheme: string }): Promise<{ url: string }>;
  /** The phone's attestation, over a base64url SHA-256, that this is igni's app. */
  attest(options: { digest: string }): Promise<Parameters<typeof signInAttestationOf>[0]>;
  read(): Promise<{ session?: string }>;
  keep(options: { session: string }): Promise<void>;
  forget(): Promise<void>;
}

/** The last server signed in to, to offer it again: not a secret. */
export const SERVER_KEY = "igni.mobile.server";
/** A browser run's session (dev, e2e): never the app's. */
const WEB_SESSION_KEY = "igni.mobile.session";

declare global {
  interface Window {
    Capacitor?: { isNativePlatform?: () => boolean };
  }
}

/** Whether this runs in the app, rather than in a browser. */
export function isNative(w: Window = window): boolean {
  return Boolean(w.Capacitor?.isNativePlatform?.());
}

/** A browser run's stand-in: the sign-in in a popup, which posts its
 *  callback back (the e2e checks' igni server does), kept in local storage. */
const webSignIn: SignInPlugin = {
  authenticate: ({ url }) =>
    new Promise((resolve, reject) => {
      const popup = window.open(url, "igni-sign-in", "popup,width=480,height=680");
      if (!popup) {
        reject(Object.assign(new Error("The sign-in window didn’t open."), { code: "cancelled" }));
        return;
      }
      const stop = () => {
        window.removeEventListener("message", onMessage);
        window.clearInterval(watch);
      };
      const onMessage = (e: MessageEvent) => {
        const data = e.data as { type?: unknown; url?: unknown } | null;
        if (e.source !== popup || data?.type !== "igni-sign-in" || typeof data.url !== "string") return;
        stop();
        popup.close();
        resolve({ url: data.url });
      };
      const watch = window.setInterval(() => {
        if (!popup.closed) return;
        stop();
        reject(Object.assign(new Error("Sign-in was closed."), { code: "cancelled" }));
      }, 300);
      window.addEventListener("message", onMessage);
    }),
  attest: async () => ({ format: "none", why: "browser" }),
  read: async () => ({ session: localStorage.getItem(WEB_SESSION_KEY) ?? undefined }),
  keep: async ({ session }) => localStorage.setItem(WEB_SESSION_KEY, session),
  forget: async () => localStorage.removeItem(WEB_SESSION_KEY),
};

/** Boxed: a Capacitor plugin answers every property, `then` too, so a
 *  promise must never resolve to one (managed.ts). */
let plugin: Promise<{ signIn: SignInPlugin }> | null = null;
function signInPlugin(): Promise<{ signIn: SignInPlugin }> {
  plugin ??= isNative()
    ? import("@capacitor/core").then(({ registerPlugin }) => ({ signIn: registerPlugin<SignInPlugin>("IgniSignIn") }))
    : Promise.resolve({ signIn: webSignIn });
  return plugin;
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** igni server's HTTP: native in the app, `fetch` in a browser. */
export const http: Http = async ({ method, url, headers = {}, form, json, timeout = 15_000 }) => {
  const type: Record<string, string> = form
    ? { "Content-Type": "application/x-www-form-urlencoded" }
    : json !== undefined
      ? { "Content-Type": "application/json" }
      : {};
  if (isNative()) {
    const { CapacitorHttp } = await import("@capacitor/core");
    const answer = await CapacitorHttp.request({
      method,
      url,
      headers: { ...headers, ...type },
      data: form ?? json,
      connectTimeout: timeout,
      readTimeout: timeout,
    });
    const data: unknown = answer.data;
    return { status: answer.status, body: typeof data === "string" ? parse(data) : (data ?? null) };
  }
  const answer = await fetch(url, {
    method,
    headers: { ...headers, ...type },
    body: form ? new URLSearchParams(form) : json !== undefined ? JSON.stringify(json) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  });
  return { status: answer.status, body: parse(await answer.text()) };
};

let phase: SessionPhase = { kind: "loading" };
const listeners = new Set<() => void>();
let started = false;

function publish(next: SessionPhase): void {
  phase = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Hear of each change of the session (the app lock follows it). */
export const subscribeSession = subscribe;

export function useSession(): SessionPhase {
  return useSyncExternalStore(subscribe, () => phase);
}

export function currentSession(): SessionPhase {
  return phase;
}

/** The server the organization set (`oidcIssuer`), or "". */
export function managedServer(): string {
  return currentManaged().state.settings.oidcIssuer;
}

/** The server to offer: the organization's, else the last one used. */
export function offeredServer(): string {
  const managed = managedServer();
  if (managed) return managed;
  try {
    return localStorage.getItem(SERVER_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Whether the app asks for sign-in at all. Always in the app; in a
 *  browser only where a server is set (the MDM's, one signed in to before,
 *  a kept session) or the dev server's `?sign_in=1` asks, so the fixture
 *  checks of every other screen run as they did. */
export function signInRequired(w: Window = window): boolean {
  if (!isMobileApp()) return false;
  if (isNative(w) || managedServer()) return true;
  if (phase.kind === "signedIn") return true;
  try {
    if (w.localStorage.getItem(SERVER_KEY)) return true;
  } catch {
    // No storage: nothing signed in to before.
  }
  return import.meta.env.DEV && new URLSearchParams(w.location.search).has("sign_in");
}

/** Read the kept session, as the app starts. */
export function startSession(): void {
  if (started || !isMobileApp()) return;
  started = true;
  void signInPlugin()
    .then(({ signIn }) => signIn.read())
    .then(({ session }) => {
      const kept = keptSession(session);
      const managed = managedServer();
      // The organization moved igni to another server: sign in there.
      if (kept && managed && kept.server !== managed) {
        publish({ kind: "signedOut", problem: "" });
        return;
      }
      publish(kept ? { kind: "signedIn", session: kept } : { kind: "signedOut", problem: "" });
    })
    .catch(() => publish({ kind: "signedOut", problem: "" }));
  document.addEventListener("visibilitychange", checkExpiry);
}

/** A session that ran out while the app was away asks to sign in again. */
function checkExpiry(): void {
  if (document.visibilityState !== "visible" || phase.kind !== "signedIn") return;
  if (phase.session.expiresAt <= Date.now()) {
    void forget().then(() =>
      endSession("Your sign-in expired. Sign in again to keep using igni."),
    );
  }
}

/**
 * The server for what the person typed: an email finds its company's
 * published server, anything else is read as an address.
 */
export async function findServer(typed: string): Promise<{ ok: true; value: string } | { ok: false; why: string }> {
  if (emailDomain(typed)) {
    const found = await discoverServer(http, typed, READ_OPTIONS);
    return found
      ? { ok: true, value: found }
      : {
          ok: false,
          why: `${emailDomain(typed)} doesn’t say where its igni server is. Enter the server’s address instead; your IT team has it.`,
        };
  }
  return serverAddress(typed, READ_OPTIONS);
}

function failure(error: unknown): string {
  if (error instanceof SignInError) return error.kind === "cancelled" ? "" : error.message;
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "cancelled") return "";
  return "Sign-in didn’t finish. Try again.";
}

/** igni server says whether it needs one: a phone that can't attest says
 *  why, and the sign-in goes on. */
async function attested(signIn: SignInPlugin, code: string, challenge: string): Promise<SignInAttestation> {
  try {
    return signInAttestationOf(await signIn.attest({ digest: await signInDigestOf(code, challenge) }));
  } catch {
    return { format: "none", why: "failed" };
  }
}

/** Sign in to `server` in the system browser, then keep the session. */
export async function signInTo(server: string): Promise<void> {
  if (phase.kind === "signingIn") return;
  publish({ kind: "signingIn", server });
  try {
    const verifier = newVerifier();
    const state = newState();
    const challenge = await challengeOf(verifier);
    const url = authorizeUrl(server, challenge, state);
    const { signIn } = await signInPlugin();
    const back = await signIn.authenticate({ url, callbackScheme: CALLBACK_SCHEME });
    const code = readCallback(back.url, state);
    const attestation = await attested(signIn, code, challenge);
    const { token, expiresAt } = await pinned(http, server, await redeem(http, server, code, verifier, attestation));
    const [who, cloud] = await Promise.all([whoIs(http, server, token), gatewayFor(http, server, token)]);
    const session: Session = { server, token, expiresAt, ...cloud, ...who };
    await signIn.keep({ session: JSON.stringify(session) });
    try {
      localStorage.setItem(SERVER_KEY, server);
    } catch {
      // Private storage off: the server is offered from the MDM or typed again.
    }
    publish({ kind: "signedIn", session });
  } catch (error) {
    publish({ kind: "signedOut", problem: failure(error) });
  }
}

async function forget(): Promise<void> {
  try {
    const { signIn } = await signInPlugin();
    await signIn.forget();
  } catch {
    // Nothing kept, or the store is gone: signed out all the same.
  }
}

/** Back to the sign-in screen. The app's connection, opened with the old
 *  session, goes with the page: a fresh one opens on the next sign-in. */
function endSession(problem: string): void {
  const wasIn = phase.kind === "signedIn";
  publish({ kind: "signedOut", problem });
  if (wasIn) window.location.reload();
}

type Leaving = (session: Session) => Promise<void>;
const leaving = new Set<Leaving>();

/** Run `step` as the person signs out, while the session still works
 *  (the device keys deregister the phone, `device.ts`). */
export function onSignOut(step: Leaving): () => void {
  leaving.add(step);
  return () => void leaving.delete(step);
}

/** Sign out: the kept session is deleted, and the app asks again. */
export async function signOut(): Promise<void> {
  if (phase.kind === "signedIn") {
    const session = phase.session;
    await Promise.all([...leaving].map((step) => step(session).catch(() => {})));
  }
  // The next person to sign in on this phone opens their own VM.
  forgetSpace();
  await forget();
  endSession("");
}

/** The account menu's Log out, on the phone: where the phone holds a
 *  session, it signs the phone out (not the cloud igni behind the gateway)
 *  and says so; otherwise the menu's own Log out runs. */
export function phoneSignOut(): boolean {
  if (phase.kind !== "signedIn") return false;
  void signOut();
  return true;
}

/** The gateway in use: the organization's, the person's, or igni
 *  server's for this person; "" where there is none. */
export function sessionGateway(): string {
  return phase.kind === "signedIn" ? phase.session.gateway : "";
}

/** The WebSocket the app connects to (`protocol/wsEndpoint.ts`): the
 *  managed or chosen gateway, else the one igni server named; naming the
 *  further space the person picked in the Chats panel, if any
 *  (`spaceChoice.ts`). */
export function mobileWsUrl(): string {
  const managed = managedWsUrl();
  if (!managed && !isMobileApp()) return "";
  const url = managed || connectUrlOf(sessionGateway());
  return phase.kind === "signedIn" ? withSpace(url, keptSpace(phase.session.server)) : url;
}

/** The subprotocols carrying the session to a gateway; none where the
 *  app connects to no gateway (the dev server's `?ws=` backend). */
export function mobileWsProtocols(): string[] | undefined {
  if (phase.kind !== "signedIn" || !mobileWsUrl()) return undefined;
  return ["igni.v1", `igni.bearer.${phase.session.token}`];
}

/** For the checks: forget everything this module holds. */
export function resetSession(): void {
  phase = { kind: "loading" };
  started = false;
  plugin = null;
  listeners.clear();
  leaving.clear();
  document.removeEventListener("visibilitychange", checkExpiry);
}
