/**
 * The managed configuration, live. The native side hands the page what
 * the MDM set before any of the page's code runs (iOS: a document-start
 * script setting `window.__IGNI_MANAGED__`; Android: the
 * `IgniManagedNative` interface), so the first connection already goes to
 * the organization's gateway (`mobileWsUrl`, read by
 * `protocol/wsEndpoint.ts`). After that the `IgniManaged` plugin says when
 * the MDM changes it, and the page reads it again whenever the app comes
 * back to the front. A change of gateway reloads the page, which connects
 * anew; the rest applies in place. Each configuration read goes back to
 * the MDM (`stateFor`). The screens read it through `useManaged`.
 *
 * The native side applies `blockScreenshots` itself; the page applies
 * `allowCopyOut` (`applyCopyOut`) and shows the rest, each managed key
 * locked (`PhoneSettings.tsx`). Sign-in reads `oidcIssuer` (session.ts),
 * the lock `requireBiometrics` (appLock.ts), and push `pushMode` and
 * `allowNotificationApprovals` (push.ts). The other keys wait for what
 * they govern: the tenant and client (`tenantId`, `oidcClientId`; igni
 * server names both at sign-in), the read cache (`offlineCacheMB`) and
 * mTLS (`clientIdentity`). docs/mobile/MANAGED_CONFIGURATION.md says the
 * same for admins.
 */
import { useSyncExternalStore } from "react";

import { isMobileApp } from "./mobileApp";
import {
  connectUrlOf,
  gatewayOf,
  ownGateway,
  readManaged,
  stateFor,
  UNMANAGED,
  type ManagedState,
  type ReadOptions,
} from "./managedConfig";

interface ManagedPlugin {
  read(): Promise<{ config?: Record<string, unknown> }>;
  report(options: { state: Record<string, string | number> }): Promise<void>;
  addListener(event: "change", listener: (event: { config?: Record<string, unknown> }) => void): Promise<unknown>;
}

declare global {
  interface Window {
    /** iOS: what the MDM set, as the page loaded. */
    __IGNI_MANAGED__?: Record<string, unknown>;
    /** Android: what the MDM set, now, as JSON. */
    IgniManagedNative?: { config(): string };
  }
}

/** Boxed: a Capacitor plugin answers every property, `then` too, so a
 *  promise must never resolve to one, or awaiting it waits forever. */
let plugin: Promise<{ managed: ManagedPlugin }> | null = null;
function managedPlugin(): Promise<{ managed: ManagedPlugin }> {
  plugin ??= import("@capacitor/core").then(({ registerPlugin }) => ({
    managed: registerPlugin<ManagedPlugin>("IgniManaged"),
  }));
  return plugin;
}

/** A lab gateway on this machine is taken in a development build only. */
export const READ_OPTIONS: ReadOptions = { loopbackHttp: import.meta.env.DEV };

/** Where the person's own gateway is kept, on this phone. */
export const OWN_GATEWAY_KEY = "igni.mobile.gateway";

export interface ManagedSnapshot {
  state: ManagedState;
  /** The gateway the person chose, kept whether or not it is in use. */
  own: string;
  /** The gateway in use: the organization's, the person's, or igni's (""). */
  gateway: string;
  /** Whether the settings sheet is open. */
  sheet: boolean;
}

/** What the native side handed the page as it loaded. */
export function nativeConfig(w: Window = window): unknown {
  try {
    const android = w.IgniManagedNative?.config();
    if (android) return JSON.parse(android);
  } catch {
    // Not JSON: read as nothing set.
  }
  return w.__IGNI_MANAGED__ ?? null;
}

function readOwn(): string {
  try {
    const kept = ownGateway(localStorage.getItem(OWN_GATEWAY_KEY) ?? "", READ_OPTIONS);
    return kept.ok ? kept.value : "";
  } catch {
    return "";
  }
}

function snap(state: ManagedState, own: string, sheet = false): ManagedSnapshot {
  return { state, own, gateway: gatewayOf(state, own), sheet };
}

let snapshot: ManagedSnapshot = snap(UNMANAGED, "");
const listeners = new Set<() => void>();

function publish(next: ManagedSnapshot): void {
  snapshot = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The managed configuration and the gateway in use, kept current. */
export function useManaged(): ManagedSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot);
}

/** The same, read once: for code outside a screen (sign-in, `session.ts`). */
export function currentManaged(): ManagedSnapshot {
  if (isMobileApp() && !started) startManaged();
  return snapshot;
}

/** The WebSocket the app connects to: the gateway's `/v1/connect` where
 *  there is a gateway, else "" (the shell's `?ws=`, as before). */
export function mobileWsUrl(): string {
  if (!isMobileApp()) return "";
  if (!started) startManaged();
  return connectUrlOf(snapshot.gateway);
}

export function openSettingsSheet(): void {
  publish({ ...snapshot, sheet: true });
}

export function closeSettingsSheet(): void {
  publish({ ...snapshot, sheet: false });
}

/** A page connects once, as it loads: a new gateway takes a fresh page.
 *  Not more than a few times in a row, should the gateway keep changing. */
function reconnect(w: Window = window): void {
  try {
    const now = Date.now();
    const recent = (JSON.parse(w.sessionStorage.getItem("igni.mobile.reloads") ?? "[]") as number[]).filter(
      (t) => now - t < 30_000,
    );
    if (recent.length >= 3) return;
    w.sessionStorage.setItem("igni.mobile.reloads", JSON.stringify([...recent, now]));
  } catch {
    // No session storage: reload all the same.
  }
  w.location.reload();
}

/** Keep the gateway the person typed. Where the organization lets them
 *  choose, the app connects there anew. */
export function setOwnGateway(value: string): void {
  try {
    if (value) localStorage.setItem(OWN_GATEWAY_KEY, value);
    else localStorage.removeItem(OWN_GATEWAY_KEY);
  } catch {
    // Private storage off: kept for this run only.
  }
  const before = snapshot.gateway;
  publish(snap(snapshot.state, value, snapshot.sheet));
  if (snapshot.gateway !== before) reconnect();
}

/** Apply what the MDM sent: copy out at once, a new gateway by a fresh
 *  page. */
export function applyManaged(raw: unknown, doc: Document = document): ManagedState {
  const state = readManaged(raw, READ_OPTIONS);
  applyCopyOut(state.settings.allowCopyOut, doc);
  const before = snapshot.gateway;
  publish(snap(state, snapshot.own, snapshot.sheet));
  if (started && snapshot.gateway !== before) reconnect(doc.defaultView ?? window);
  return state;
}

let started = false;

/** Read the configuration the page was handed, then follow the MDM: on
 *  each change it announces, and each time the app comes back to the
 *  front (a change made while it was away is not always announced). */
export function startManaged(doc: Document = document): void {
  if (started || !isMobileApp()) return;
  snapshot = snap(snapshot.state, readOwn());
  let last = "";
  const take = (config: unknown) => {
    const seen = JSON.stringify(config ?? {});
    if (seen === last) return;
    last = seen;
    const state = applyManaged(config, doc);
    void managedPlugin()
      .then(({ managed }) => managed.report({ state: stateFor(state) }))
      .catch(() => {});
  };
  take(nativeConfig(doc.defaultView ?? window));
  started = true;
  const read = () =>
    void managedPlugin()
      .then(({ managed }) => managed.read())
      .then((r) => take(r?.config))
      .catch(() => {});
  read();
  void managedPlugin()
    .then(({ managed }) => managed.addListener("change", (e) => take(e?.config)))
    .catch(() => {});
  doc.addEventListener("visibilitychange", () => {
    if (doc.visibilityState === "visible") read();
  });
}

/** For tests: back to a page that has read nothing. */
export function resetManaged(): void {
  started = false;
  restoreCopy?.();
  restoreCopy = null;
  snapshot = snap(UNMANAGED, "");
}

const NO_COPY = "Copying is turned off by your organization.";
let restoreCopy: (() => void) | null = null;

/** Say why nothing was copied, for a moment, over the page: a copy that
 *  silently does nothing reads as a broken button. */
export function showCopyNotice(doc: Document = document): void {
  doc.querySelector(".phone-copy-notice")?.remove();
  const notice = doc.createElement("div");
  notice.className = "phone-copy-notice";
  notice.setAttribute("role", "status");
  notice.textContent = NO_COPY;
  doc.body.append(notice);
  doc.defaultView?.setTimeout(() => notice.remove(), 2400);
}

/** `allowCopyOut: false`: nothing leaves the app through the clipboard,
 *  neither the system's Copy and Cut nor the app's own copy buttons, and
 *  text outside the fields cannot be selected (`mobile.css`). Pasting in
 *  still works. */
export function applyCopyOut(allow: boolean, doc: Document = document): void {
  restoreCopy?.();
  restoreCopy = null;
  doc.documentElement.toggleAttribute("data-no-copy-out", !allow);
  if (allow) return;
  const block = (e: Event) => {
    e.preventDefault();
    showCopyNotice(doc);
  };
  doc.addEventListener("copy", block, true);
  doc.addEventListener("cut", block, true);
  const clipboard = doc.defaultView?.navigator.clipboard;
  if (clipboard) {
    const refuse = () => {
      showCopyNotice(doc);
      return Promise.reject(new DOMException(NO_COPY, "NotAllowedError"));
    };
    Object.defineProperty(clipboard, "writeText", { configurable: true, value: refuse });
    Object.defineProperty(clipboard, "write", { configurable: true, value: refuse });
  }
  restoreCopy = () => {
    doc.removeEventListener("copy", block, true);
    doc.removeEventListener("cut", block, true);
    if (clipboard) {
      // The prototype's own again.
      delete (clipboard as unknown as Record<string, unknown>).writeText;
      delete (clipboard as unknown as Record<string, unknown>).write;
    }
  };
}
