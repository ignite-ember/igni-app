// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionPhase } from "./session";

let session: SessionPhase = { kind: "loading" };
const sessionListeners = new Set<() => void>();
const setSession = (next: SessionPhase) => {
  session = next;
  sessionListeners.forEach((l) => l());
};
vi.mock("./session", () => ({
  currentSession: () => session,
  isNative: () => false,
  subscribeSession: (l: () => void) => {
    sessionListeners.add(l);
    return () => void sessionListeners.delete(l);
  },
}));

let required: boolean | undefined;
vi.mock("./managed", () => ({
  currentManaged: () => ({
    state: {
      settings: { requireBiometrics: required ?? true },
      managed: new Set(required === undefined ? [] : ["requireBiometrics"]),
    },
  }),
}));

import {
  chooseLock,
  currentLock,
  GRACE_MS,
  LOCK_KEY,
  lockPresent,
  recheckLock,
  resetLock,
  startLock,
  unlockNow,
  type Biometry,
  type LockPlugin,
  type UnlockAnswer,
} from "./appLock";

const SIGNED_IN: SessionPhase = {
  kind: "signedIn",
  session: { server: "https://igni.acme.example", who: "ada@acme.test" },
} as SessionPhase;

/** The phone, as the plugin answers for it. */
function phone(biometry: Biometry = "faceID") {
  const on: { away?: () => void; back?: (e: { awayMs: number }) => void } = {};
  const answers: UnlockAnswer[] = [];
  const p = {
    biometry,
    guards: [] as boolean[],
    reasons: [] as string[],
    reveals: 0,
    answers,
    status: vi.fn(async () => ({ biometry: p.biometry })),
    unlock: vi.fn(async ({ reason }: { reason: string }) => {
      p.reasons.push(reason);
      return answers.shift() ?? { unlocked: true };
    }),
    guard: vi.fn(async ({ on: guarding }: { on: boolean }) => void p.guards.push(guarding)),
    reveal: vi.fn(async () => void p.reveals++),
    addListener: vi.fn(async (event: "away" | "back", fn: never) => {
      on[event] = fn;
      return { remove: async () => {} };
    }),
    away: () => on.away!(),
    back: async (awayMs: number) => {
      on.back!({ awayMs });
      await vi.waitFor(() => expect(p.status.mock.calls.length).toBeGreaterThan(1));
    },
  };
  (window as { __igniLock?: unknown }).__igniLock = p as unknown as LockPlugin;
  return p;
}

const kind = () => currentLock().phase.kind;

beforeEach(() => {
  resetLock();
  session = { kind: "loading" };
  sessionListeners.clear();
  required = undefined;
  localStorage.clear();
});

afterEach(() => {
  delete (window as { __igniLock?: unknown }).__igniLock;
});

describe("igni's lock", () => {
  it("stays off in a browser, with no plugin", async () => {
    await startLock();
    expect(lockPresent()).toBe(false);
    expect(kind()).toBe("off");
  });

  it("opens locked with a kept sign-in, asks once the cover shows, and opens for the owner", async () => {
    const p = phone();
    await startLock();
    setSession(SIGNED_IN);
    expect(currentLock().phase).toEqual({ kind: "locked", asking: false, ask: true, problem: "" });
    expect(p.guards).toEqual([true]);

    await unlockNow();
    expect(p.reasons).toEqual(["Unlock igni"]);
    expect(kind()).toBe("open");
  });

  it("stays locked when the owner backs out, and says so when the check fails", async () => {
    const p = phone();
    p.answers.push({ unlocked: false, why: "cancelled" }, { unlocked: false, why: "failed" });
    await startLock();
    setSession(SIGNED_IN);
    await unlockNow();
    expect(currentLock().phase).toEqual({ kind: "locked", asking: false, ask: false, problem: "" });
    await unlockNow();
    expect(currentLock().phase).toMatchObject({ kind: "locked", problem: "igni couldn’t tell it’s you. Try again." });
  });

  it("is as it was after a moment away, and locked after longer", async () => {
    const p = phone();
    setSession(SIGNED_IN);
    await startLock();
    await unlockNow();

    p.away();
    expect(currentLock().phase).toEqual({ kind: "locked", asking: false, ask: false, problem: "" });
    await p.back(GRACE_MS - 1);
    expect(kind()).toBe("open");

    p.away();
    await p.back(GRACE_MS);
    expect(currentLock().phase).toEqual({ kind: "locked", asking: false, ask: true, problem: "" });
    // Uncovered natively once the page has drawn its cover.
    await vi.waitFor(() => expect(p.reveals).toBeGreaterThan(0));
  });

  it("doesn't lock for leaving to the check itself", async () => {
    const p = phone();
    setSession(SIGNED_IN);
    await startLock();
    let finish: (a: UnlockAnswer) => void = () => {};
    p.unlock.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const asked = unlockNow();
    p.away();
    finish({ unlocked: true });
    await asked;
    expect(kind()).toBe("open");
  });

  it("hides nothing before sign-in, and opens unlocked after signing in", async () => {
    const p = phone();
    await startLock();
    setSession({ kind: "signedOut", problem: "" } as SessionPhase);
    expect(kind()).toBe("open");
    p.away();
    expect(kind()).toBe("open");
    setSession({ kind: "signingIn" } as SessionPhase);
    setSession(SIGNED_IN);
    expect(kind()).toBe("open");
  });

  it("turns off only for the owner, and stays off", async () => {
    const p = phone();
    setSession(SIGNED_IN);
    await startLock();
    await unlockNow();

    p.answers.push({ unlocked: false, why: "cancelled" });
    expect(await chooseLock(false)).toBe(false);
    expect(kind()).toBe("open");

    expect(await chooseLock(false)).toBe(true);
    expect(p.reasons.at(-1)).toBe("Turn off igni’s lock");
    expect(kind()).toBe("off");
    expect(localStorage.getItem(LOCK_KEY)).toBe("off");
    expect(p.guards.at(-1)).toBe(false);

    resetLock();
    phone();
    await startLock();
    expect(kind()).toBe("off");

    expect(await chooseLock(true)).toBe(true);
    expect(kind()).toBe("open");
    expect(localStorage.getItem(LOCK_KEY)).toBeNull();
  });

  it("stays on where the organization requires it", async () => {
    localStorage.setItem(LOCK_KEY, "off");
    required = true;
    phone();
    setSession(SIGNED_IN);
    await startLock();
    expect(kind()).toBe("locked");
    await unlockNow();
    expect(await chooseLock(false)).toBe(false);
    expect(kind()).toBe("open");
  });

  it("opens on a phone with no passcode, unless the organization requires the lock", async () => {
    phone("none");
    setSession(SIGNED_IN);
    await startLock();
    expect(kind()).toBe("off");

    resetLock();
    required = true;
    const p = phone("none");
    await startLock();
    expect(kind()).toBe("noPasscode");

    p.biometry = "passcode";
    await recheckLock();
    expect(currentLock().phase).toEqual({ kind: "locked", asking: false, ask: true, problem: "" });
  });
});
