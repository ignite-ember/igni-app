/**
 * igni mobile's lock, so only the phone's owner sees igni: Face ID, Touch
 * ID or the passcode on iOS (LocalAuthentication), the fingerprint, face or
 * screen lock on Android (BiometricPrompt), asked through the `IgniLock`
 * plugin that comes with the app.
 *
 * - igni locks as it opens with a kept sign-in, and when it comes back
 *   after more than GRACE_MS away. Back sooner (a photo picked, a glance at
 *   another app), it is as it was. Before sign-in there is nothing to hide,
 *   and signing in is itself the check.
 * - While locked, a cover (PhoneLock.tsx) sits over the app, which stays
 *   under it as it was, connection and all, out of reach. In the app
 *   switcher igni shows its launch colour: the plugin covers it natively,
 *   since iOS takes the switcher's picture before the page could draw.
 * - It is on unless the person turns it off in Settings, which asks first.
 *   Where the organization's MDM sets `requireBiometrics`, it stays on.
 * - A phone with no passcode or screen lock can't lock igni, which then
 *   opens; unless the organization requires the lock, when igni asks for
 *   one to be set.
 */
import { useSyncExternalStore } from "react";
import { currentManaged } from "./managed";
import { phonePlatform } from "./mobileApp";
import { currentSession, isNative, subscribeSession, type SessionPhase } from "./session";

/** How the phone unlocks; "none" where it has no passcode or screen lock. */
export type Biometry = "faceID" | "touchID" | "opticID" | "biometrics" | "passcode" | "none";

export interface UnlockAnswer {
  unlocked: boolean;
  /** Why not: the person backed out, the check failed, or the phone can't. */
  why?: "cancelled" | "failed" | "unavailable";
}

interface Listening {
  remove(): Promise<void>;
}

export interface LockPlugin {
  status(): Promise<{ biometry: Biometry }>;
  unlock(options: { reason: string }): Promise<UnlockAnswer>;
  /** Cover igni in the app switcher, and when it leaves until `reveal`. */
  guard(options: { on: boolean }): Promise<void>;
  /** The page has drawn what it shows on coming back: uncover it. */
  reveal(): Promise<void>;
  addListener(event: "away", listener: () => void): Promise<Listening>;
  /** `awayMs`: how long igni was away, timed by the phone, not the page,
   *  whose timers stop in the background. */
  addListener(event: "back", listener: (e: { awayMs: number }) => void): Promise<Listening>;
}

/** Back within this, igni is as it was. */
export const GRACE_MS = 10_000;
/** "off" where the person turned the lock off. */
export const LOCK_KEY = "igni.mobile.lock";

export type LockPhase =
  /** Not locking: in a browser, turned off, or no passcode to lock with. */
  | { kind: "off" }
  /** Finding out how the phone unlocks; igni stays covered meanwhile. */
  | { kind: "checking" }
  | { kind: "open" }
  /** `ask`: ask as soon as the cover shows (igni opened, or came back). */
  | { kind: "locked"; asking: boolean; ask: boolean; problem: string }
  /** The organization requires the lock, and the phone has no passcode. */
  | { kind: "noPasscode" };

export interface LockState {
  phase: LockPhase;
  biometry: Biometry;
}

const OFF: LockPhase = { kind: "off" };
const OPEN: LockPhase = { kind: "open" };
const locked = (ask: boolean, problem = ""): LockPhase => ({ kind: "locked", asking: false, ask, problem });

let state: LockState = { phase: OFF, biometry: "none" };
let plugin: LockPlugin | null = null;
/** A check is on the screen: igni leaving for it is not igni leaving. */
let asking = false;
/** igni was open when it last went away, so a quick return opens it. */
let wasOpen = false;
/** igni opened with a kept sign-in, still to be unlocked; false once the
 *  person is on the sign-in screen, whose sign-in is the check. */
let fromStart = true;
let unfollow = () => {};
const listeners = new Set<() => void>();

function set(next: Partial<LockState>): void {
  const guarded = state.phase.kind !== "off";
  state = { ...state, ...next };
  const guarding = state.phase.kind !== "off";
  if (plugin && guarded !== guarding) void plugin.guard({ on: guarding }).catch(() => {});
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Settled once igni is in view and unlocked, or not locking at all: a
 *  question for the person waits for it (`device.ts`). */
export function whenOpen(): Promise<void> {
  const open = () => state.phase.kind === "off" || state.phase.kind === "open";
  if (open()) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = subscribe(() => {
      if (!open()) return;
      stop();
      resolve();
    });
  });
}

export function useLock(): LockState {
  return useSyncExternalStore(subscribe, () => state);
}

export function currentLock(): LockState {
  return state;
}

/** Whether the organization's MDM keeps the lock on. */
export function lockRequired(): boolean {
  const { settings, managed } = currentManaged().state;
  return managed.has("requireBiometrics") && settings.requireBiometrics;
}

/** Whether the person keeps the lock on (it is, until they turn it off). */
export function lockChosen(): boolean {
  try {
    return localStorage.getItem(LOCK_KEY) !== "off";
  } catch {
    return true;
  }
}

/** Whether igni mobile has its lock here: in the app, not in a browser. */
export function lockPresent(): boolean {
  return plugin !== null;
}

/** Whether igni can lock on this phone at all. */
export function lockAvailable(): boolean {
  return plugin !== null && state.biometry !== "none";
}

/** The lock as igni comes into view: locked, or not locking. */
function phaseFor(biometry: Biometry, hide: boolean): LockPhase {
  if (biometry === "none") return lockRequired() ? { kind: "noPasscode" } : OFF;
  if (!lockRequired() && !lockChosen()) return OFF;
  return hide ? locked(true) : OPEN;
}

function signedIn(): boolean {
  return currentSession().kind === "signedIn";
}

// Boxed: Capacitor's plugin answers every property, `then` too, so a
// promise of the plugin itself would wait on it forever.
async function nativePlugin(w: Window): Promise<{ lock: LockPlugin } | null> {
  // The phone e2e checks stand in for the plugin (e2e/phone/lock.spec.ts).
  const standIn = import.meta.env.DEV ? (w as { __igniLock?: LockPlugin }).__igniLock : undefined;
  if (standIn) return { lock: standIn };
  if (!isNative(w)) return null;
  const { registerPlugin } = await import("@capacitor/core");
  return { lock: registerPlugin<LockPlugin>("IgniLock") };
}

/** Start the lock, as igni mobile starts; in a browser it stays off. */
export async function startLock(w: Window = window): Promise<void> {
  const boxed = await nativePlugin(w);
  if (!boxed) return;
  const found = boxed.lock;
  plugin = found;
  set({ phase: { kind: "checking" } });
  const { biometry } = await found.status().catch(() => ({ biometry: "none" as Biometry }));
  set({ biometry, phase: phaseFor(biometry, fromStart) });
  unfollow = subscribeSession(() => followSession(currentSession()));
  followSession(currentSession());
  void found.addListener("away", away);
  void found.addListener("back", (e) => void back(e?.awayMs ?? Infinity));
  reveal();
}

/** Signed out, or signing in, there is nothing to hide: the sign-in that
 *  follows is the check, so igni opens unlocked after it. */
function followSession(phase: SessionPhase): void {
  if (phase.kind === "loading" || phase.kind === "signedIn") return;
  fromStart = false;
  if (state.phase.kind === "locked" || state.phase.kind === "checking") set({ phase: OPEN });
}

function away(): void {
  if (asking || !signedIn()) return;
  wasOpen = state.phase.kind === "open";
  if (wasOpen) set({ phase: locked(false) });
  // The keyboard would come back up over the cover.
  (document.activeElement as HTMLElement | null)?.blur?.();
}

async function back(awayMs: number): Promise<void> {
  if (asking) return;
  const phase = state.phase;
  if (phase.kind === "locked" && !phase.asking) {
    set({ phase: wasOpen && awayMs < GRACE_MS ? OPEN : locked(true) });
  }
  wasOpen = false;
  reveal();
  await recheck();
}

/** A passcode set, or taken off, while igni was away. */
async function recheck(): Promise<void> {
  if (!plugin) return;
  const { biometry } = await plugin.status().catch(() => ({ biometry: state.biometry }));
  if (biometry === state.biometry) return;
  const phase = state.phase;
  if (biometry === "none") set({ biometry, phase: phaseFor(biometry, true) });
  else if (phase.kind === "noPasscode" || (phase.kind === "off" && state.biometry === "none")) {
    set({ biometry, phase: phaseFor(biometry, signedIn()) });
  } else set({ biometry });
}

/** The cover's Try Again: has the phone got a passcode now? */
export async function recheckLock(): Promise<void> {
  await recheck();
}

/** Uncover igni once the page has drawn what it shows now. */
function reveal(): void {
  const p = plugin;
  if (!p) return;
  requestAnimationFrame(() => setTimeout(() => void p.reveal().catch(() => {}), 0));
}

async function check(reason: string): Promise<UnlockAnswer> {
  if (!plugin) return { unlocked: false, why: "unavailable" };
  asking = true;
  try {
    return await plugin.unlock({ reason });
  } catch {
    return { unlocked: false, why: "failed" };
  } finally {
    asking = false;
  }
}

/** Ask the phone's owner to unlock igni: the cover's button, and as it shows. */
export async function unlockNow(): Promise<void> {
  const phase = state.phase;
  if (phase.kind !== "locked" || phase.asking || asking) return;
  set({ phase: { kind: "locked", asking: true, ask: false, problem: "" } });
  const answer = await check("Unlock igni");
  if (answer.unlocked) return set({ phase: OPEN });
  if (answer.why === "unavailable") {
    await recheck();
    if (state.phase.kind !== "locked") return;
  }
  set({ phase: locked(false, answer.why === "failed" ? "igni couldn’t tell it’s you. Try again." : "") });
}

/** The person's switch in Settings: the phone's owner, checked first, turns
 *  the lock on or off. False where it stays as it was. */
export async function chooseLock(on: boolean): Promise<boolean> {
  if (!lockAvailable() || lockRequired() || on === (state.phase.kind !== "off")) return false;
  const answer = await check(on ? "Lock igni" : "Turn off igni’s lock");
  if (!answer.unlocked) return false;
  try {
    if (on) localStorage.removeItem(LOCK_KEY);
    else localStorage.setItem(LOCK_KEY, "off");
  } catch {
    // No storage: the choice lasts until igni closes.
  }
  set({ phase: on ? OPEN : OFF });
  return true;
}

/** "Face ID", "Touch ID", "Optic ID" or "Passcode" on iOS; on Android,
 *  whose prompt offers whatever the phone has, "Screen Lock". */
export function unlockName(biometry: Biometry, w: Window = window): string {
  if (phonePlatform(w) !== "ios") return "Screen Lock";
  if (biometry === "faceID") return "Face ID";
  if (biometry === "touchID") return "Touch ID";
  if (biometry === "opticID") return "Optic ID";
  return "Passcode";
}

/** Back to as igni starts; for tests. */
export function resetLock(): void {
  state = { phase: OFF, biometry: "none" };
  plugin = null;
  asking = false;
  wasOpen = false;
  fromStart = true;
  unfollow();
  unfollow = () => {};
  listeners.clear();
}
