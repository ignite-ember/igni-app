/**
 * Pushes and their actions (APP-12), in an organization's own build of igni
 * (`isOwnBuild`). The organization's relay (SRV-7, SRV-9)
 * pushes each ask that waits on the person, carrying only the organisation
 * and the ask's DocChain slug; the phone reads the ask and shows it.
 *
 * - Once the phone is set up for approvals (device.ts) and igni is
 *   unlocked, igni asks to notify and hands igni server this phone's push
 *   token
 *   (`PUT /v1/me/devices/{id}/push`).
 * - A tap opens the ask: the Inbox, then the ask's page.
 * - Allow once or Reject on the notification, where the organisation
 *   allows it (`allowNotificationApprovals`): igni signs the decision in
 *   the background and sends it, as the ask's page would (approvals.ts).
 *   Allow is for a tier 1 ask only, which the quick key signs without
 *   Face ID; a tier 2 ask says to open igni. Reject is any tier's, with
 *   the quick key, as on the page, and asks why in the notification's
 *   own text field, since DocChain keeps a reason with each rejection.
 *
 * - No notification repeats the Dynamic Island: while igni's Live Activity
 *   waits on an approval in a chat, that chat's asks are covered. A push
 *   for one shows no banner while igni is open, and whenever igni runs it
 *   takes away the notifications of covered asks, and of asks decided
 *   anywhere else.
 *
 * Both phones: APNs and IgniPushPlugin.swift on the iPhone; Firebase and
 * IgniPushPlugin.java on Android, where an action brings igni up for the
 * moment it takes to sign, and no Live Activity covers an ask.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { whenOpen } from "./appLock";
import {
  currentApprovals,
  decide,
  openAsk,
  refreshApprovals,
  subscribeApprovals,
  type Ask,
  type Decision,
} from "./approvals";
import { currentDevice, subscribeDevice } from "./device";
import type { LiveRun } from "./liveActivity";
import { currentManaged } from "./managed";
import { phonePlatform } from "./mobileApp";
import { currentSession, http, isNative, subscribeSession } from "./session";
import { bearer, isOwnBuild, type Http, type Session } from "./signIn";

export interface AskRef {
  org: string;
  slug: string;
}

export interface Act extends AskRef {
  id: string;
  decision: string;
  /** Why, typed in the notification's Reject field. */
  reason?: string;
}

export interface Registered {
  state: "granted" | "denied";
  /** Whose token it is; Apple's where the plugin doesn't say. */
  provider?: "apns" | "fcm";
  token?: string;
  environment?: string;
  error?: string;
}

interface Handle {
  remove(): Promise<void>;
}

export interface PushPlugin {
  register(): Promise<Registered>;
  finish(options: { id: string; ok: boolean; text: string }): Promise<void>;
  /** What the notifications should show no longer: the asks the Live
   *  Activity covers, and, where the list is `known`, any ask not waiting. */
  settle(options: { covered: string[]; waiting: string[]; known: boolean }): Promise<void>;
  addListener(event: "open" | "arrived", listener: (ask: AskRef) => void): Promise<Handle>;
  addListener(event: "act", listener: (act: Act) => void): Promise<Handle>;
  /** Android gave the phone a new push token. */
  addListener(event: "token", listener: () => void): Promise<Handle>;
}

/** How long an action waits for the sign-in and the phone's keys, which a
 *  launch in the background restores first; iOS gives it half a minute. */
export const ACT_WAIT_MS = 12_000;

// ---- Asking the tab bar for the Inbox ----

let summons = 0;
let answered = 0;
const summoners = new Set<() => void>();

function summon(): void {
  summons += 1;
  summoners.forEach((l) => l());
}

function subscribeSummons(listener: () => void): () => void {
  summoners.add(listener);
  return () => void summoners.delete(listener);
}

/** For the phone's tab bar: a tapped notification shows the Inbox, where
 *  the ask's page opens, once whichever bar is up hears of it. */
export function useInboxSummons(onInbox: () => void, inboxShowing: boolean): void {
  const count = useSyncExternalStore(subscribeSummons, () => summons);
  const open = useRef(onInbox);
  open.current = onInbox;
  useEffect(() => {
    if (count <= answered) return;
    answered = count;
    if (!inboxShowing) open.current();
  }, [count, inboxShowing]);
}

// ---- Waiting on the sign-in and the keys ----

function signedIn(): Session | null {
  const s = currentSession();
  return s.kind === "signedIn" ? s.session : null;
}

function readyDevice(): string | null {
  const phase = currentDevice();
  return phase.kind === "ready" ? phase.id : null;
}

/** `read()` once it has a value, or null after `ms`. */
function until<T>(read: () => T | null, subscribe: (l: () => void) => () => void, ms: number): Promise<T | null> {
  const now = read();
  if (now !== null) return Promise.resolve(now);
  return new Promise((resolve) => {
    let stop = () => {};
    const timer = setTimeout(() => {
      stop();
      resolve(null);
    }, ms);
    stop = subscribe(() => {
      const value = read();
      if (value === null) return;
      clearTimeout(timer);
      stop();
      resolve(value);
    });
  });
}

// ---- The token ----

/** Hand igni server this phone's push token. igni server without SRV-7
 *  answers 404 or 405: the phone then simply gets no pushes. */
export async function sendToken(h: Http, s: Session, deviceId: string, registered: Registered): Promise<boolean> {
  if (!registered.token) return false;
  try {
    const answer = await h({
      method: "PUT",
      url: `${s.server}/v1/me/devices/${encodeURIComponent(deviceId)}/push`,
      headers: bearer(s.token),
      json:
        registered.provider === "fcm"
          ? { provider: "fcm", token: registered.token }
          : { provider: "apns", token: registered.token, environment: registered.environment ?? "production" },
    });
    return answer.status >= 200 && answer.status < 300;
  } catch {
    return false;
  }
}

// ---- Tapped and answered ----

export async function openFromPush(ref: AskRef): Promise<void> {
  summon();
  if (!(await until(signedIn, subscribeSession, ACT_WAIT_MS))) return;
  await refreshApprovals();
  openAsk(ref.slug);
}

/** Decide an ask from its notification: what to tell the person, and
 *  whether it went. */
export async function actFromPush(act: Act): Promise<{ ok: boolean; text: string }> {
  const fail = (text: string) => ({ ok: false, text });
  if (!currentManaged().state.settings.allowNotificationApprovals) {
    return fail("Your organization asks you to decide in igni. Open it to decide.");
  }
  const decision: Decision | null = act.decision === "approve" || act.decision === "reject" ? act.decision : null;
  if (!decision) return fail("");
  if (!(await until(signedIn, subscribeSession, ACT_WAIT_MS))) {
    return fail("Sign in to igni to decide.");
  }
  if (!(await until(readyDevice, subscribeDevice, ACT_WAIT_MS))) {
    return fail("Set up approvals for this device in igni to decide.");
  }
  await refreshApprovals();
  const ask = currentApprovals().asks.find((a) => a.slug === act.slug);
  if (!ask) return fail("This ask is no longer waiting on you.");
  if (decision === "approve" && ask.tier > 1) {
    return fail(`Allowing ${ask.tool} needs ${phonePlatform(window) === "ios" ? "Face ID" : "your fingerprint"}. Open igni to decide.`);
  }
  if (await decide(ask.slug, { decision, reason: act.reason ?? "" })) {
    return { ok: true, text: decision === "approve" ? `Allowed ${ask.tool}.` : `Rejected ${ask.tool}.` };
  }
  return fail(currentApprovals().error?.text || "igni couldn’t send the decision. Open it to try again.");
}

// ---- Not repeating the Dynamic Island ----

let live: LiveRun | null = null;
let settle: (() => void) | null = null;

/** The asks the Live Activity's card already offers to decide: those of
 *  the chat it shows, while it waits on an approval there. */
export function coveredSlugs(asks: readonly Ask[], run: LiveRun | null): string[] {
  if (!run || run.phase !== "waiting" || !run.approve) return [];
  return asks.filter((a) => a.chatId !== "" && a.chatId === run.chat).map((a) => a.slug);
}

/** For statusWidgets.ts: the Live Activity showing now, or null. */
export function noteLiveRun(run: LiveRun | null): void {
  live = run;
  settle?.();
}

// ---- Starting ----

let started = false;
let unfollow: Array<() => void> = [];
/** The server and device whose token went (or whose person said no to
 *  notifications) in this launch: each launch hands it over once. */
let done = "";
let registering = false;

// Boxed: Capacitor's plugin answers every property, `then` too (appLock.ts).
async function nativePlugin(w: Window): Promise<{ push: PushPlugin } | null> {
  // The checks stand in for the plugin (push.test.ts).
  const standIn = import.meta.env.DEV ? (w as { __igniPush?: PushPlugin }).__igniPush : undefined;
  if (standIn) return { push: standIn };
  // igni's own app gets no pushes, so it never asks to notify.
  if (!isNative(w) || !isOwnBuild()) return null;
  const { registerPlugin } = await import("@capacitor/core");
  return { push: registerPlugin<PushPlugin>("IgniPush") };
}

export async function startPush(w: Window = window): Promise<void> {
  if (started) return;
  started = true;
  const boxed = await nativePlugin(w);
  if (!boxed) return;
  const push = boxed.push;
  const register = async () => {
    const s = signedIn();
    const id = readyDevice();
    if (!s || !id || registering) return;
    // An air-gapped organisation sets `pushMode: none`: no push, and igni
    // reads the asks only while it is open.
    if (currentManaged().state.settings.pushMode === "none") return;
    const these = `${s.server} ${id}`;
    if (done === these) return;
    registering = true;
    try {
      // iOS asks to notify only once igni is unlocked, not over its lock.
      await whenOpen();
      const registered = await push.register();
      if (registered.state === "denied" || (await sendToken(http, s, id, registered))) done = these;
    } catch {
      // No token this time; the next change of phase tries again.
    } finally {
      registering = false;
    }
  };
  unfollow.push(subscribeDevice(() => void register()), subscribeSession(() => void register()));
  let settled = "";
  settle = () => {
    const now = currentApprovals();
    const covered = coveredSlugs(now.asks, live);
    const known = now.loaded && !now.problem;
    const waiting = known ? now.asks.map((a) => a.slug) : [];
    const json = JSON.stringify([covered, waiting, known]);
    if (json === settled) return;
    settled = json;
    void push.settle({ covered, waiting, known }).catch(() => (settled = ""));
  };
  // Back from the background, notifications may have come meanwhile.
  const onVisible = () => {
    if (w.document.visibilityState !== "visible") return;
    settled = "";
    settle?.();
  };
  w.document.addEventListener("visibilitychange", onVisible);
  unfollow.push(subscribeApprovals(() => settle?.()), () =>
    w.document.removeEventListener("visibilitychange", onVisible),
  );
  const handles = await Promise.all([
    push.addListener("open", (ref) => void openFromPush(ref)),
    push.addListener("arrived", () => {
      settled = "";
      if (signedIn()) void refreshApprovals();
    }),
    push.addListener("act", (act) => {
      void actFromPush(act).then(({ ok, text }) => push.finish({ id: act.id, ok, text }));
    }),
    push.addListener("token", () => {
      done = "";
      void register();
    }),
  ]);
  unfollow.push(...handles.map((h) => () => void h.remove()));
  void register();
  settle();
}

/** For the checks: forget everything this module holds. */
export function resetPush(): void {
  unfollow.forEach((stop) => stop());
  unfollow = [];
  started = false;
  settle = null;
  live = null;
  done = "";
  registering = false;
  summons = 0;
  answered = 0;
}
