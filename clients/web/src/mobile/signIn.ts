/**
 * igni mobile's sign-in (APP-4), the steps that need neither the screen
 * nor the phone: an OAuth sign-in for a native app (RFC 8252) against the
 * person's igni server, which federates their company's identity
 * provider and issues the only token igni takes.
 *
 * 1. Which igni server. The one the organization's MDM set
 *    (`oidcIssuer`), else the one the person's email domain publishes
 *    (`https://<domain>/.well-known/igni.json`, as igni's desktop finds
 *    it: nothing vendor-run is asked), else the address they type.
 * 2. The system browser (`ASWebAuthenticationSession`, a Custom Tab)
 *    opens `/v1/auth/oidc` with the app's PKCE challenge (RFC 7636, S256)
 *    and a state. The person signs in to their company there, never in
 *    the app, and taps Continue on igni server's own page.
 * 3. igni server sends the browser to `sh.igni.mobile:/auth/callback`
 *    with a one-time code. Any app may claim that scheme, so the code is
 *    worth nothing without this run's verifier, and a callback whose
 *    state is not this run's is refused.
 * 4. The code and verifier are traded at `/v1/auth/oidc/token` for an
 *    igni session (30 days), the token the portal and the desktop hold.
 *    With them goes the phone's attestation that this is igni's own app
 *    (App Attest, Android key attestation), made over the code and this
 *    run's challenge, so another app claiming to be igni gets nothing.
 * 5. igni server says who that is (`/v1/portal/me`) and where their cloud
 *    igni is (`/v1/me/cloud`), unless the MDM named the gateway.
 *
 * `session.ts` runs these with the phone's browser, HTTP and Keychain or
 * Keystore; here every request goes through the `Http` it is given.
 */

export const CLIENT_ID = "igni-mobile";
/** The app's id, from `clients/mobile/app.xcconfig` (`build.ts`). */
declare const __IGNI_APP_ID__: string;
/** The scheme igni mobile answers: its app id, reversed domain style. */
export const CALLBACK_SCHEME = __IGNI_APP_ID__;

/** Whether an organization built this app under its own id. Only such a
 *  build can be pushed to: Apple and Google push for whoever signed the app,
 *  and Ignite Ember hosts no relay (docs/mobile/OWN_BUILD.md). */
export const isOwnBuild = (appId: string = __IGNI_APP_ID__): boolean => appId !== "sh.igni.mobile";
/** Registered at igni server for `igni-mobile`, character for character. */
export const REDIRECT_URI = `${CALLBACK_SCHEME}:/auth/callback`;

export interface HttpRequest {
  method: "GET" | "POST" | "PUT" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  /** Sent form-encoded, as RFC 6749 asks of a token request. */
  form?: Record<string, string>;
  /** Sent as JSON (a device's registration, `device.ts`). */
  json?: unknown;
  /** Milliseconds; a request that takes longer fails as a network error. */
  timeout?: number;
}

export interface HttpAnswer {
  status: number;
  /** The JSON body, or null when there was none or it was not JSON. */
  body: unknown;
}

export type Http = (request: HttpRequest) => Promise<HttpAnswer>;

/** What the phone keeps, in the Keychain or the Keystore. */
export interface Session {
  /** The igni server signed in to, as an origin: `https://igni.acme.example`. */
  server: string;
  token: string;
  /** Epoch milliseconds. */
  expiresAt: number;
  /** The Fleet gateway igni server named, or "" where it named none. */
  gateway: string;
  /** Why there is no gateway, in igni server's words (`reason`). */
  noGateway: string;
  /** The person, for Settings: their email, else their name. */
  who: string;
  org: string;
}

export type SignInFailure = "cancelled" | "refused" | "network" | "state";

export class SignInError extends Error {
  constructor(
    message: string,
    readonly kind: SignInFailure,
  ) {
    super(message);
    this.name = "SignInError";
  }
}

type Read<T> = { ok: true; value: T } | { ok: false; why: string };

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export interface AddressOptions {
  /** Take `http:` on this machine: a lab server, in a development build only. */
  loopbackHttp?: boolean;
}

/**
 * An igni server's address from what someone typed: `igni.acme.example`
 * reads as `https://igni.acme.example`. https only, because the server
 * named here receives the person's sign-in; no query or fragment.
 */
export function serverAddress(typed: string, opts: AddressOptions = {}): Read<string> {
  const text = typed.trim();
  if (!text) return { ok: false, why: "Enter your work email or your igni server’s address." };
  let parsed: URL;
  try {
    parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return { ok: false, why: `${text} isn’t an address.` };
  }
  const lab = opts.loopbackHttp && parsed.protocol === "http:" && LOOPBACK.has(parsed.hostname);
  if (parsed.protocol !== "https:" && !lab) return { ok: false, why: `${text} isn’t an https address.` };
  if (!parsed.hostname.includes(".") && !lab) return { ok: false, why: `${text} isn’t a server’s address.` };
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return { ok: false, why: "Enter the server’s address alone." };
  }
  const path = parsed.pathname.replace(/\/+$/, "");
  return { ok: true, value: `${parsed.origin}${path}` };
}

/** A server as the field offers it again: without https://, as people type
 *  it, but whole otherwise (a lab server's http://), so Continue reads it
 *  back as the same server. */
export function typedFormOf(url: string): string {
  return url.replace(/^https:\/\//, "");
}

/** The domain of an email address, or "" when it isn't one. */
export function emailDomain(text: string): string {
  const match = /^[^\s@]+@([^\s@]+\.[^\s@]+)$/.exec(text.trim());
  return match ? match[1].toLowerCase().replace(/\.$/, "") : "";
}

/**
 * Where the organization of `email` runs igni, as it publishes on its
 * own domain; "" when it publishes nothing usable. Never throws: most
 * domains publish nothing, and the screen then asks for the address.
 */
export async function discoverServer(http: Http, email: string, opts: AddressOptions = {}): Promise<string> {
  const domain = emailDomain(email);
  if (!domain) return "";
  try {
    const answer = await http({ method: "GET", url: `https://${domain}/.well-known/igni.json`, timeout: 4000 });
    const apiUrl = answer.status === 200 ? field(answer.body, "api_url") : "";
    if (!apiUrl) return "";
    const read = serverAddress(apiUrl, opts);
    return read.ok ? read.value : "";
  } catch {
    return "";
  }
}

function base64url(bytes: Uint8Array): string {
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomText(crypto: Crypto, bytes: number): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** A PKCE verifier: 32 random bytes, 43 characters (RFC 7636 §4.1). */
export function newVerifier(crypto: Crypto = globalThis.crypto): string {
  return randomText(crypto, 32);
}

/** The run's own state, so a callback from another run is refused. */
export function newState(crypto: Crypto = globalThis.crypto): string {
  return randomText(crypto, 16);
}

/** The verifier's S256 challenge (RFC 7636 §4.2). */
export async function challengeOf(verifier: string, crypto: Crypto = globalThis.crypto): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/** What the phone attests to for this sign-in, as igni server computes it
 *  (`app/services/auth/native_attestation.py`): the code, so it is good
 *  once, and this run's own challenge, never another app's. */
export async function signInDigestOf(
  code: string,
  challenge: string,
  crypto: Crypto = globalThis.crypto,
): Promise<string> {
  return challengeOf(`igni-sign-in-v1.${code}.${challenge}`, crypto);
}

/** The phone's word that this is igni's app, or why it can't give it. */
export type SignInAttestation =
  | { format: "apple-app-attest"; key_id: string; object: string }
  | { format: "android-key"; chain: string[] }
  | { format: "none"; why: string };

/** `attest`'s answer (IgniSignInPlugin) in igni server's words. */
export function signInAttestationOf(answer: {
  format?: string;
  keyId?: string;
  object?: string;
  chain?: string[];
  why?: string;
}): SignInAttestation {
  if (answer.format === "apple-app-attest" && answer.keyId && answer.object) {
    return { format: "apple-app-attest", key_id: answer.keyId, object: answer.object };
  }
  if (answer.format === "android-key" && answer.chain?.length) {
    return { format: "android-key", chain: answer.chain };
  }
  return { format: "none", why: answer.why || "unsupported" };
}

/** Where the system browser goes: igni server's sign-in, for this app. */
export function authorizeUrl(server: string, challenge: string, state: string): string {
  const query = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: "code",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  });
  return `${server}/v1/auth/oidc?${query}`;
}

/**
 * The code from igni server's redirect. Refused when the redirect is not
 * the app's, is another run's (its state), or carries an error.
 */
export function readCallback(url: string, state: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SignInError("igni server sent the sign-in back somewhere igni didn’t expect.", "refused");
  }
  if (`${parsed.protocol}${parsed.pathname}` !== REDIRECT_URI) {
    throw new SignInError("igni server sent the sign-in back somewhere igni didn’t expect.", "refused");
  }
  const q = parsed.searchParams;
  if (q.get("state") !== state) {
    throw new SignInError("That sign-in was started somewhere else. Sign in again from here.", "state");
  }
  const error = q.get("error");
  if (error) {
    if (error === "access_denied") throw new SignInError("Sign-in was turned down.", "cancelled");
    throw new SignInError(q.get("error_description") || `igni server couldn’t sign you in (${error}).`, "refused");
  }
  const code = q.get("code");
  if (!code) throw new SignInError("igni server sent no sign-in code.", "refused");
  return code;
}

function field(body: unknown, name: string): string {
  if (body && typeof body === "object" && name in body) {
    const value = (body as Record<string, unknown>)[name];
    if (typeof value === "string") return value;
  }
  return "";
}

async function call(http: Http, request: HttpRequest): Promise<HttpAnswer> {
  try {
    return await http({ timeout: 15_000, ...request });
  } catch {
    throw new SignInError(`igni couldn’t reach ${new URL(request.url).host}. Check your connection and try again.`, "network");
  }
}

/** Trade the code and this run's verifier for an igni session (RFC 6749
 *  §4.1.3), with the phone's attestation, which igni server asks for where
 *  it knows igni's app. */
export async function redeem(
  http: Http,
  server: string,
  code: string,
  verifier: string,
  attestation: SignInAttestation,
  now: number = Date.now(),
): Promise<{ token: string; expiresAt: number }> {
  const answer = await call(http, {
    method: "POST",
    url: `${server}/v1/auth/oidc/token`,
    headers: { Accept: "application/json" },
    form: {
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      client_id: CLIENT_ID,
      code_verifier: verifier,
      attestation: JSON.stringify(attestation),
    },
  });
  const token = field(answer.body, "access_token");
  if (answer.status !== 200 || !token) {
    const why = field(answer.body, "error_description") || field(answer.body, "error");
    throw new SignInError(why ? `igni server refused the sign-in: ${why}` : "igni server refused the sign-in.", "refused");
  }
  const seconds = (answer.body as { expires_in?: unknown }).expires_in;
  const lifetime = typeof seconds === "number" && seconds > 0 ? seconds : 3600;
  return { token, expiresAt: now + lifetime * 1000 };
}

export function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, Accept: "application/json" };
}

/** A token's claims, read without checking it: igni server checks it. */
function claimsOf(token: string): Record<string, unknown> {
  try {
    const part = token.split(".")[1] ?? "";
    const text = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    const claims: unknown = JSON.parse(text);
    return claims && typeof claims === "object" ? (claims as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * The session pinned to the person's organization, as the desktop's is
 * (SRV-3's contract, step 5). The code redeems for a session that names
 * none, and igni server won't trade one of those for a service's token,
 * so DocChain, and with it every ask, would stay out of reach. The
 * organization is the one `/v1/portal/me` names, and `/v1/cli/token`
 * pins the session to it, for its own 30 days. Where it can't be pinned,
 * the session stays as it was: igni still works, only without DocChain.
 */
export async function pinned(
  http: Http,
  server: string,
  session: { token: string; expiresAt: number },
): Promise<{ token: string; expiresAt: number }> {
  if (typeof claimsOf(session.token).org === "string") return session;
  try {
    const me = await http({ method: "GET", url: `${server}/v1/portal/me`, headers: bearer(session.token), timeout: 15_000 });
    const orgId = me.status === 200 ? field(me.body, "org_id") : "";
    if (!orgId) return session;
    const answer = await http({
      method: "POST",
      url: `${server}/v1/cli/token`,
      headers: bearer(session.token),
      json: { org_id: orgId },
      timeout: 15_000,
    });
    const token = field(answer.body, "access_token");
    if (answer.status !== 200 || !token) return session;
    const exp = claimsOf(token).exp;
    return { token, expiresAt: typeof exp === "number" && exp > 0 ? exp * 1000 : session.expiresAt };
  } catch {
    return session;
  }
}

/** Who the token is, for Settings; blank when igni server won't say. */
export async function whoIs(http: Http, server: string, token: string): Promise<{ who: string; org: string }> {
  try {
    const answer = await http({ method: "GET", url: `${server}/v1/portal/me`, headers: bearer(token), timeout: 15_000 });
    if (answer.status !== 200) return { who: "", org: "" };
    return {
      who: field(answer.body, "email") || field(answer.body, "full_name"),
      org: field(answer.body, "org_display_name") || field(answer.body, "org_slug"),
    };
  } catch {
    return { who: "", org: "" };
  }
}

/**
 * The Fleet gateway igni server names for this person (`/v1/me/cloud`,
 * read as its contract says: an unknown `cloud` is unavailable), or why
 * there is none.
 */
export async function gatewayFor(
  http: Http,
  server: string,
  token: string,
): Promise<{ gateway: string; noGateway: string }> {
  let answer: HttpAnswer;
  try {
    answer = await http({ method: "GET", url: `${server}/v1/me/cloud`, headers: bearer(token), timeout: 15_000 });
  } catch {
    return { gateway: "", noGateway: "unreachable" };
  }
  if (answer.status !== 200) return { gateway: "", noGateway: `http_${answer.status}` };
  const gateway = field(answer.body, "gateway_url");
  if (field(answer.body, "cloud") === "available" && /^https:\/\//.test(gateway)) {
    return { gateway: gateway.replace(/\/+$/, ""), noGateway: "" };
  }
  return { gateway: "", noGateway: field(answer.body, "reason") || "unavailable" };
}

/** A kept session, checked: a damaged or expired one is no session. */
export function keptSession(raw: string | null | undefined, now: number = Date.now()): Session | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<Session>;
    if (typeof s.server !== "string" || typeof s.token !== "string" || typeof s.expiresAt !== "number") return null;
    if (!s.server || !s.token || s.expiresAt <= now) return null;
    return {
      server: s.server,
      token: s.token,
      expiresAt: s.expiresAt,
      gateway: typeof s.gateway === "string" ? s.gateway : "",
      noGateway: typeof s.noGateway === "string" ? s.noGateway : "",
      who: typeof s.who === "string" ? s.who : "",
      org: typeof s.org === "string" ? s.org : "",
    };
  } catch {
    return null;
  }
}
