/**
 * igni mobile's managed configuration, schema v1: what a company's MDM
 * (Intune, Jamf, Workspace ONE, Google's Android Enterprise) pushes to the
 * app. iOS hands it over as the `com.apple.configuration.managed`
 * dictionary, Android as the app's restrictions (`app_restrictions.xml`
 * lists the keys for the MDM's console); both reach the page through the
 * `IgniManaged` plugin, as one plain object.
 *
 * Each key the MDM sets is read, checked and locked: the app shows it as
 * set by the organization and offers no way to change it. A value the app
 * cannot read is left out, with the reason, which goes back to the MDM
 * (`stateFor`), and the key keeps its default. Keys this version does not
 * know are skipped, so an older app reads a newer schema's keys it knows
 * (`configVersion`).
 */

export const SCHEMA_VERSION = 1;

export type PushMode = "relay" | "none";
export type ClientIdentity = "none" | "managed";

/** The settings as the app uses them, managed or not. */
export interface ManagedSettings {
  /** The organization's Fleet gateway; "" for igni's own. */
  gatewayUrl: string;
  tenantId: string;
  /** "" until igni server's discovery says. */
  oidcIssuer: string;
  oidcClientId: string;
  allowUserGatewayChange: boolean;
  pushMode: PushMode;
  allowNotificationApprovals: boolean;
  requireBiometrics: boolean;
  blockScreenshots: boolean;
  allowCopyOut: boolean;
  offlineCacheMB: number;
  clientIdentity: ClientIdentity;
  supportUrl: string;
  configVersion: number;
}

export type ManagedKey = keyof ManagedSettings;

export const DEFAULTS: Readonly<ManagedSettings> = {
  gatewayUrl: "",
  tenantId: "",
  oidcIssuer: "",
  oidcClientId: "",
  allowUserGatewayChange: true,
  pushMode: "relay",
  allowNotificationApprovals: false,
  requireBiometrics: true,
  blockScreenshots: false,
  allowCopyOut: true,
  offlineCacheMB: 100,
  clientIdentity: "none",
  supportUrl: "",
  configVersion: SCHEMA_VERSION,
};

/** Every key, in the order the settings screen lists them. */
export const KEYS = Object.keys(DEFAULTS) as ManagedKey[];

/** A value the MDM sent that the app could not use. */
export interface Ignored {
  key: string;
  why: string;
}

export interface ManagedState {
  /** Whether the MDM sent a configuration at all. */
  present: boolean;
  settings: ManagedSettings;
  /** The keys the MDM set, each locked. */
  managed: ReadonlySet<ManagedKey>;
  ignored: Ignored[];
}

export const UNMANAGED: ManagedState = { present: false, settings: { ...DEFAULTS }, managed: new Set(), ignored: [] };

type Read<T> = { ok: true; value: T } | { ok: false; why: string };

const ok = <T>(value: T): Read<T> => ({ ok: true, value });
const no = (why: string): Read<never> => ({ ok: false, why });

/** An MDM console may send any value as text: "true", "1", "yes". */
function bool(v: unknown): Read<boolean> {
  if (typeof v === "boolean") return ok(v);
  if (typeof v === "number" && (v === 0 || v === 1)) return ok(v === 1);
  if (typeof v === "string") {
    const t = v.trim().toLowerCase();
    if (["true", "1", "yes"].includes(t)) return ok(true);
    if (["false", "0", "no"].includes(t)) return ok(false);
  }
  return no("is not true or false");
}

function whole(v: unknown, min = 0): Read<number> {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v.trim()) : v;
  if (typeof n === "number" && Number.isInteger(n) && n >= min) return ok(n);
  return no(min > 0 ? `is not a whole number of ${min} or more` : "is not a whole number of 0 or more");
}

function text(v: unknown): Read<string> {
  if (typeof v === "string" && v.trim()) return ok(v.trim());
  if (typeof v === "number") return ok(String(v));
  return no("is empty");
}

export interface ReadOptions {
  /** Take an `http:` gateway on this machine (`localhost`, `127.0.0.1`):
   *  a lab gateway, in a development build only, as the SDK's
   *  `IGNI_DEV_GATEWAY_INSECURE` does. */
  loopbackHttp?: boolean;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** An address, `https:` only where the app sends a person's data. */
function url(v: unknown, https: boolean, opts: ReadOptions = {}): Read<string> {
  const t = text(v);
  if (!t.ok) return t;
  let parsed: URL;
  try {
    parsed = new URL(t.value);
  } catch {
    return no("is not an address");
  }
  const lab = opts.loopbackHttp && parsed.protocol === "http:" && LOOPBACK.has(parsed.hostname);
  if (https && parsed.protocol !== "https:" && !lab) return no("is not an https address");
  if (!https && !["https:", "http:", "mailto:"].includes(parsed.protocol)) return no("is not a web or mail address");
  return ok(t.value.replace(/\/+$/, ""));
}

function oneOf<T extends string>(choices: readonly T[]): (v: unknown) => Read<T> {
  return (v) => {
    const t = typeof v === "string" ? v.trim().toLowerCase() : "";
    return (choices as readonly string[]).includes(t) ? ok(t as T) : no(`is not ${choices.join(" or ")}`);
  };
}

const READERS: { [K in ManagedKey]: (v: unknown, opts: ReadOptions) => Read<ManagedSettings[K]> } = {
  gatewayUrl: (v, opts) => url(v, true, opts),
  tenantId: text,
  oidcIssuer: (v, opts) => url(v, true, opts),
  oidcClientId: text,
  allowUserGatewayChange: bool,
  pushMode: oneOf(["relay", "none"] as const),
  allowNotificationApprovals: bool,
  requireBiometrics: bool,
  blockScreenshots: bool,
  allowCopyOut: bool,
  offlineCacheMB: (v) => whole(v),
  clientIdentity: oneOf(["none", "managed"] as const),
  supportUrl: (v) => url(v, false),
  configVersion: (v) => whole(v, 1),
};

/** What the MDM sent, read: the settings, which of them it set, and what
 *  it sent that the app could not use. */
export function readManaged(raw: unknown, opts: ReadOptions = {}): ManagedState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Object.keys(raw).length) return UNMANAGED;
  const given = raw as Record<string, unknown>;
  const settings: ManagedSettings = { ...DEFAULTS };
  const managed = new Set<ManagedKey>();
  const ignored: Ignored[] = [];
  for (const key of KEYS) {
    if (!(key in given) || given[key] === null || given[key] === "") continue;
    const read = READERS[key](given[key], opts);
    if (read.ok) {
      (settings as unknown as Record<string, unknown>)[key] = read.value;
      managed.add(key);
    } else {
      ignored.push({ key, why: read.why });
    }
  }
  // A gateway the organization sets is the gateway: the person cannot
  // point the app elsewhere, whatever else was sent. A `true` here is no
  // error: consoles send each key's default (Android's restrictions list
  // has `true`), and the schema has it off whenever the gateway is set.
  if (managed.has("gatewayUrl")) {
    settings.allowUserGatewayChange = false;
    managed.add("allowUserGatewayChange");
  }
  return { present: true, settings, managed, ignored };
}

/** Where the app goes: the organization's gateway, else the person's own
 *  where they may choose one, else igni's (""). */
export function gatewayOf(state: ManagedState, own: string): string {
  if (state.managed.has("gatewayUrl")) return state.settings.gatewayUrl;
  return state.settings.allowUserGatewayChange ? own : "";
}

/** A gateway the person typed, as the app keeps it; or why it cannot be. */
export function ownGateway(
  typed: string,
  opts: ReadOptions = {},
): { ok: true; value: string } | { ok: false; why: string } {
  if (!typed.trim()) return { ok: true, value: "" };
  const read = url(typed.includes("://") ? typed.trim() : `https://${typed.trim()}`, true, opts);
  return read.ok ? read : { ok: false, why: `That ${read.why}.` };
}

/** The gateway's WebSocket, where igni's frames go: `/v1/connect` under
 *  it, `wss:` for an `https:` gateway, as the SDK's `Fleet` makes it. */
export function connectUrlOf(gateway: string): string {
  if (!gateway) return "";
  const parsed = new URL(gateway);
  const path = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
  return `${parsed.protocol === "https:" ? "wss" : "ws"}://${parsed.host}${path}/v1/connect`;
}

/** What goes back to the MDM: the schema this app reads, what it applied,
 *  and what it left out and why. Flat strings and numbers, which every
 *  MDM's feedback reader takes. The native side adds the app's version. */
export function stateFor(state: ManagedState): Record<string, string | number> {
  return {
    schemaVersion: SCHEMA_VERSION,
    configVersion: state.settings.configVersion,
    applied: KEYS.filter((k) => state.managed.has(k)).join(","),
    ignored: state.ignored.map((i) => `${i.key}: ${i.why}`).join("; "),
    status: !state.present ? "unmanaged" : state.ignored.length ? "applied with errors" : "applied",
  };
}
