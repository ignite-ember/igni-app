/**
 * igni mobile's approvals inbox (APP-7): the asks that wait on the person
 * in DocChain, and their decisions, signed by this phone's keys (APP-5).
 *
 * - **The asks.** DocChain's `decisions/due`, for this person as approver,
 *   lists the documents waiting on them; igni-core writes each of a run's
 *   asks as an `agent_action` document (CORE-3, DC-1), whose fields say
 *   what the call is. The phone lists those, at the top of the Inbox, and
 *   counts them on the Inbox tab. It reads them again when igni opens,
 *   when the Inbox does, every minute while igni is in front, and after
 *   each decision; push comes with APP-12.
 * - **A decision** is signed before it is sent: the JCS (RFC 8785) bytes
 *   of DC-2's `igni.approval.v1` payload, with ES256. Allowing a tier 1
 *   ask signs with the quick key, which asks nothing; a higher tier signs
 *   with the strong key, which asks for Face ID or a fingerprint each
 *   time. A rejection signs with the quick key whatever the tier: it can
 *   only stop the action. Before signing, the phone checks the ask's chain
 *   in DocChain and signs its head's hash, so the decision is bound to
 *   the version it read.
 * - **Only online.** The phone signs only when it can send at once:
 *   nothing is queued, so nothing signed waits on a phone to be sent.
 */
import { useSyncExternalStore } from "react";

import { DocChain, DocChainError, findDocChain, type DueRow, type TypedFields } from "./docchain";
import { base64url, currentDevice, keyIdOf, signWith, type KeyRole } from "./device";
import { currentSession, http, subscribeSession } from "./session";
import type { Session } from "./signIn";

/** One ask waiting on the person, as its `agent_action` document says. */
export interface Ask {
  slug: string;
  /** The version waiting: what the decision is about. */
  n: number;
  title: string;
  tool: string;
  summary: string;
  /** The call's arguments, as igni-core wrote them. */
  input: Record<string, unknown>;
  actionDigest: string;
  nonce: string;
  tier: number;
  chatId: string;
  /** Epoch milliseconds, or null where the ask doesn't expire. */
  expiresAt: number | null;
}

export interface ApprovalsState {
  /** Whether this person has DocChain approvals to show at all. */
  on: boolean;
  /** Read at least once. */
  loaded: boolean;
  asks: Ask[];
  /** Why the list may be out of date, in igni's words. */
  problem: string;
  /** The ask whose page is open, as it was when opened: a decision sent
   *  takes it off the list while its page goes back. */
  open: Ask | null;
  /** The ask being signed and sent. */
  busy: string | null;
  /** Why the last decision on an ask didn't go. */
  error: { slug: string; text: string } | null;
}

export type Decision = "approve" | "reject";

/** A decision and why. DocChain asks a reason to reject (its policies'
 *  default), so a rejection carries one; an approval may. */
export interface Answer {
  decision: Decision;
  reason: string;
}

/** igni-core's ask, as DocChain types it (DC-1). */
export const ASK_TYPE = "agent_action";
/** DC-2's payload kind. */
export const PAYLOAD_KIND = "igni.approval.v1";
/** How often the list is read while igni is in front. */
export const REFRESH_MS = 60_000;

const OFF: ApprovalsState = { on: false, loaded: false, asks: [], problem: "", open: null, busy: null, error: null };

let state: ApprovalsState = OFF;
const listeners = new Set<() => void>();
let started = false;
let unfollow: Array<() => void> = [];
let reading: Promise<void> | null = null;
/** DocChain for the session signed in: its token as the key. */
let link: { key: string; docChain: DocChain | null } | null = null;

function set(patch: Partial<ApprovalsState>): void {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useApprovals(): ApprovalsState {
  return useSyncExternalStore(subscribe, () => state);
}

export function currentApprovals(): ApprovalsState {
  return state;
}

/** Hear of each change, outside React (push.ts). */
export const subscribeApprovals = subscribe;

/** The asks waiting, for the Inbox tab's badge. */
export function useWaitingCount(): number {
  return useSyncExternalStore(subscribe, () => state.asks.length);
}

// ---- What is signed ----

/** JSON Canonicalization Scheme (RFC 8785): members sorted by their
 *  UTF-16 code units, no white space, ECMAScript's numbers and strings. */
export function jcs(value: unknown): string {
  if (value === null || typeof value !== "object") {
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("JCS has no NaN or Infinity.");
    if (value === undefined || typeof value === "function" || typeof value === "symbol" || typeof value === "bigint") {
      throw new Error(`JCS can't hold a ${typeof value}.`);
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(jcs).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${jcs(record[k])}`).join(",")}}`;
}

/** DC-2's payload: what the phone signs. */
export interface Payload {
  kind: typeof PAYLOAD_KIND;
  org: string;
  approver: string;
  docchain_slug: string;
  version_hash: string;
  action_digest: string;
  nonce: string;
  decision: Decision;
  reason: string;
  device_key_id: string;
  signed_at: string;
}

/** A time as DC-2 writes it: whole seconds, UTC. */
export function signedAt(now: number): string {
  return new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Which key a decision signs with. */
export function roleFor(decision: Decision, tier: number): KeyRole {
  return decision === "approve" && tier > 1 ? "strong" : "quick";
}

// ---- Reading the asks ----

function text(v: unknown): string {
  return typeof v === "string" ? v : v === undefined || v === null ? "" : String(v);
}

function argsOf(v: unknown): Record<string, unknown> {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  if (typeof v === "string" && v) {
    try {
      const parsed: unknown = JSON.parse(v);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // Not JSON: shown as it is.
    }
    return { input: v };
  }
  return {};
}

/** An `agent_action` document's head, as an ask; null for any other type. */
export function askOf(row: DueRow, typed: TypedFields): Ask | null {
  if (typed.type?.definition?.name !== ASK_TYPE) return null;
  const value = (name: string) => typed.fields.find((f) => f.field.name === name && !f.missing)?.value;
  const tier = Number(value("tier"));
  const expires = Date.parse(text(value("expires_at")));
  return {
    slug: row.slug,
    n: row.n,
    title: row.title,
    tool: text(value("tool")) || "a tool",
    summary: text(value("summary")),
    input: argsOf(value("input")),
    actionDigest: text(value("action_digest")),
    nonce: text(value("nonce")),
    // An ask that doesn't say its tier is treated as needing the strong key.
    tier: Number.isFinite(tier) && tier > 0 ? tier : 2,
    chatId: text(value("chat_id")),
    expiresAt: Number.isFinite(expires) ? expires : null,
  };
}

function signedIn(): Session | null {
  const s = currentSession();
  return s.kind === "signedIn" ? s.session : null;
}

async function docChainFor(s: Session): Promise<DocChain | null> {
  if (link?.key !== s.token) {
    const url = await findDocChain(http, s);
    link = { key: s.token, docChain: url ? new DocChain(url, s) : null };
  }
  return link.docChain;
}

const UNREACHABLE = "igni couldn’t reach DocChain, so this list may be out of date.";

async function read(): Promise<void> {
  const s = signedIn();
  if (!s) return set(OFF);
  try {
    const docChain = await docChainFor(s);
    if (!docChain) return set({ ...OFF, loaded: true });
    const { approver } = await docChain.signer();
    const rows = (await docChain.due(approver)).filter((r) => r.kind === "awaiting");
    const asks = (
      await Promise.all(
        rows.map((row) =>
          docChain
            .fields(row.slug)
            .then((typed) => askOf(row, typed))
            .catch(() => null),
        ),
      )
    ).filter((a): a is Ask => a !== null);
    asks.sort((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity));
    set({ on: true, loaded: true, asks, problem: "" });
  } catch (error) {
    if (signedIn()?.token !== s.token) return;
    set({ loaded: true, on: state.on || state.asks.length > 0, problem: UNREACHABLE });
    if (error instanceof DocChainError && error.status === 401) link = null;
  }
}

/** Read the asks again; calls made while one is under way share it. */
export function refreshApprovals(): Promise<void> {
  reading ??= read().finally(() => (reading = null));
  return reading;
}

// ---- A chat's request, signed here ----

/** What a chat's approval request says of the ask it is (CORE-1, CORE-6). */
export interface RequestStamp {
  nonce?: string;
  action_digest?: string;
}

/**
 * The Inbox's ask for a chat's approval request: the one with its nonce,
 * which igni-core makes new for every request and writes into the ask's
 * document. From a request with no nonce, the one ask with its call's
 * digest, and none when two share it.
 */
export function askForRequest(request: RequestStamp, asks: Ask[]): Ask | null {
  if (request.nonce) return asks.find((a) => a.nonce === request.nonce) ?? null;
  if (!request.action_digest) return null;
  const same = asks.filter((a) => a.actionDigest === request.action_digest);
  return same.length === 1 ? (same[0] ?? null) : null;
}

/** Why the phone can't sign a chat's request, in igni's words. */
export function unsignableWords(approvals: Pick<ApprovalsState, "on" | "loaded" | "problem">): string {
  if (approvals.problem) return approvals.problem;
  if (approvals.loaded && !approvals.on) {
    return "DocChain approvals aren’t on for you on this server, so this call can only be rejected.";
  }
  return "This ask hasn’t reached your Inbox yet. Try again in a moment.";
}

/**
 * Sign a chat's request on this phone, as its page in the Inbox would:
 * find its ask (reading the Inbox again once if it isn't listed yet) and
 * send the decision to DocChain, which igni then reads and acts on. True
 * once DocChain has it; false with why in `error`, keyed by the request,
 * or nothing when the person cancelled Face ID or the fingerprint.
 */
export async function signRequest(
  requirementId: string,
  request: RequestStamp,
  decision: Decision | Answer,
  w: Window = window,
): Promise<boolean> {
  let ask = askForRequest(request, state.asks);
  if (!ask) {
    await refreshApprovals();
    ask = askForRequest(request, state.asks);
  }
  if (!ask) {
    set({ error: { slug: requirementId, text: unsignableWords(state) } });
    return false;
  }
  const sent = await decide(ask.slug, decision, w);
  if (!sent && state.error?.slug === ask.slug) set({ error: { slug: requirementId, text: state.error.text } });
  return sent;
}

export function openAsk(slug: string): void {
  const ask = state.asks.find((a) => a.slug === slug);
  if (ask) set({ open: ask, error: null });
}

export function closeAsk(): void {
  set({ open: null, error: null });
}

// ---- Deciding ----

function online(w: Window): boolean {
  return w.navigator.onLine !== false;
}

function refusal(error: unknown): string {
  if (error instanceof DocChainError) {
    if (error.status === 422 && !error.detail) return "DocChain on this server can’t take a signed decision yet.";
    if (error.status === 404) return "This ask is no longer there.";
    if (error.detail) return error.detail;
    return "DocChain refused the decision.";
  }
  return "igni couldn’t reach DocChain. Check your connection and try again.";
}

/**
 * Sign and send a decision on one ask. Resolves true once DocChain has
 * it; false when it didn't go, with why in `error` (nothing at all when
 * the person cancelled Face ID or the fingerprint). A rejection needs a
 * reason, which is signed with it.
 */
export async function decide(
  slug: string,
  answer: Decision | Answer,
  w: Window = window,
  now = Date.now,
): Promise<boolean> {
  const { decision, reason: said } = typeof answer === "string" ? { decision: answer, reason: "" } : answer;
  const reason = said.trim();
  const ask = state.asks.find((a) => a.slug === slug) ?? (state.open?.slug === slug ? state.open : undefined);
  const s = signedIn();
  if (!ask || !s || state.busy) return false;
  const fail = (why: string) => {
    set({ busy: null, error: why ? { slug, text: why } : null });
    return false;
  };
  if (decision === "reject" && !reason) return fail("Say why you’re rejecting it.");
  if (!online(w)) return fail("You’re offline. igni signs a decision only when it can send it at once.");
  if (decision === "approve" && ask.expiresAt !== null && ask.expiresAt <= now()) return fail("This ask has expired.");
  const role = roleFor(decision, ask.tier);
  const kid = keyIdOf(role);
  if (!kid || currentDevice().kind !== "ready") {
    return fail("Set up approvals for this phone in Settings to decide from here.");
  }
  set({ busy: slug, error: null });
  try {
    const docChain = await docChainFor(s);
    if (!docChain) return fail("DocChain isn’t on for you on this server.");
    const chain = await docChain.verify(slug);
    if (!chain.ok) return fail("DocChain couldn’t verify this ask’s history, so igni won’t sign it.");
    if (chain.head_n !== ask.n) {
      void refreshApprovals();
      return fail("This ask changed since it was listed. Look at it again.");
    }
    const { approver, org } = await docChain.signer();
    const payload: Payload = {
      kind: PAYLOAD_KIND,
      org,
      approver,
      docchain_slug: slug,
      version_hash: chain.head_hash,
      action_digest: ask.actionDigest,
      nonce: ask.nonce,
      decision,
      reason,
      device_key_id: kid,
      signed_at: signedAt(now()),
    };
    const signed = base64url(new TextEncoder().encode(jcs(payload)));
    let signature: string;
    try {
      signature = await signWith(role, signed, decision === "approve" ? `Allow ${ask.tool}` : `Reject ${ask.tool}`);
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      return fail(code === "cancelled" ? "" : "This phone couldn’t sign the decision.");
    }
    await docChain.decide(slug, ask.n, decision, { reason, device_key_id: kid, signed_payload: signed, signature });
    set({ busy: null, error: null, asks: state.asks.filter((a) => a.slug !== slug) });
    void refreshApprovals();
    return true;
  } catch (error) {
    return fail(refusal(error));
  }
}

// ---- Words ----

/** "Expires in 12 min", "Expires in 3 h", "Expired", or "". */
export function expiryWords(ask: Ask, now = Date.now()): string {
  if (ask.expiresAt === null) return "";
  const left = ask.expiresAt - now;
  if (left <= 0) return "Expired";
  const minutes = Math.ceil(left / 60_000);
  if (minutes < 60) return `Expires in ${minutes} min`;
  return `Expires in ${Math.round(minutes / 60)} h`;
}

/** What allowing it asks for, in the platform's words. */
export function needsWords(ask: Ask, ios: boolean): string {
  return ask.tier > 1 ? `Allowing it needs ${ios ? "Face ID" : "your fingerprint"}.` : "";
}

// ---- Keeping it current ----

export function startApprovals(w: Window = window): void {
  if (started) return;
  started = true;
  let lastKey = "";
  const follow = () => {
    const s = signedIn();
    const key = s?.token ?? "";
    if (key === lastKey) return;
    lastKey = key;
    link = null;
    if (!s) return set(OFF);
    void refreshApprovals();
  };
  unfollow.push(subscribeSession(follow));
  const onVisible = () => {
    if (w.document.visibilityState === "visible" && signedIn()) void refreshApprovals();
  };
  w.document.addEventListener("visibilitychange", onVisible);
  unfollow.push(() => w.document.removeEventListener("visibilitychange", onVisible));
  const timer = w.setInterval(() => {
    if (w.document.visibilityState === "visible" && signedIn()) void refreshApprovals();
  }, REFRESH_MS);
  unfollow.push(() => w.clearInterval(timer));
  follow();
}

/** For the checks: forget everything this module holds. */
export function resetApprovals(): void {
  unfollow.forEach((stop) => stop());
  unfollow = [];
  state = OFF;
  started = false;
  reading = null;
  link = null;
  listeners.clear();
}
