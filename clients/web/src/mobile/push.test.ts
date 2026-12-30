// @vitest-environment jsdom
import { act as react, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ask } from "./approvals";
import type { DevicePhase } from "./device";
import type { LiveRun } from "./liveActivity";
import type { Act, AskRef, PushPlugin, Registered } from "./push";
import type { SessionPhase } from "./session";
import type { HttpRequest } from "./signIn";

const SIGNED_IN: SessionPhase = {
  kind: "signedIn",
  session: { server: "https://igni.test", token: "tok", expiresAt: Date.now() + 3_600_000, gateway: "" },
} as SessionPhase;

const world = {
  session: { kind: "loading" } as SessionPhase,
  device: { kind: "off" } as DevicePhase,
  allow: true,
  pushMode: "relay",
  asks: [] as Ask[],
  decided: [] as Array<{ slug: string; decision: string; reason: string }>,
  decideOk: true,
  error: null as { slug: string; text: string } | null,
  opened: [] as string[],
  refreshed: 0,
  requests: [] as HttpRequest[],
  putStatus: 204,
  platform: "ios" as "ios" | "android",
};
const sessionListeners = new Set<() => void>();
const deviceListeners = new Set<() => void>();
const setSession = (next: SessionPhase) => {
  world.session = next;
  sessionListeners.forEach((l) => l());
};
const setDevice = (next: DevicePhase) => {
  world.device = next;
  deviceListeners.forEach((l) => l());
};

vi.mock("./session", () => ({
  currentSession: () => world.session,
  isNative: () => false,
  subscribeSession: (l: () => void) => {
    sessionListeners.add(l);
    return () => void sessionListeners.delete(l);
  },
  http: async (request: HttpRequest) => {
    world.requests.push(request);
    return { status: world.putStatus, body: null };
  },
}));
vi.mock("./device", () => ({
  currentDevice: () => world.device,
  subscribeDevice: (l: () => void) => {
    deviceListeners.add(l);
    return () => void deviceListeners.delete(l);
  },
}));
vi.mock("./managed", () => ({
  currentManaged: () => ({ state: { settings: { allowNotificationApprovals: world.allow, pushMode: world.pushMode } } }),
}));
vi.mock("./mobileApp", () => ({ phonePlatform: () => world.platform }));
vi.mock("./appLock", () => ({ whenOpen: async () => {} }));
const approvalsListeners = new Set<() => void>();
vi.mock("./approvals", () => ({
  currentApprovals: () => ({ asks: world.asks, error: world.error, loaded: true, problem: "" }),
  subscribeApprovals: (l: () => void) => {
    approvalsListeners.add(l);
    return () => void approvalsListeners.delete(l);
  },
  refreshApprovals: async () => {
    world.refreshed++;
  },
  openAsk: (slug: string) => void world.opened.push(slug),
  decide: async (slug: string, answer: { decision: string; reason: string }) => {
    world.decided.push({ slug, ...answer });
    if (!world.decideOk) world.error = { slug, text: "DocChain refused the decision." };
    return world.decideOk;
  },
}));

const {
  ACT_WAIT_MS,
  actFromPush,
  coveredSlugs,
  noteLiveRun,
  openFromPush,
  resetPush,
  sendToken,
  startPush,
  useInboxSummons,
} = await import("./push");

const ask = (slug: string, tier: number, chatId = "chat_1"): Ask =>
  ({ slug, tier, tool: slug === "ask_deploy" ? "deploy" : "clear cache", n: 1, chatId }) as Ask;

const card = (chat: string, phase: LiveRun["phase"], approve?: true): LiveRun => ({
  chat,
  link: `igni://chat/${chat}`,
  title: "Deploy",
  phase,
  since: 0,
  ...(approve ? { approve } : {}),
});

const actOn = (slug: string, decision: string, reason?: string): Act => ({ id: "job1", org: "acme", slug, decision, reason });

beforeEach(() => {
  Object.assign(world, {
    session: SIGNED_IN,
    device: { kind: "ready", id: "dev_1" },
    allow: true,
    pushMode: "relay",
    asks: [ask("ask_cache", 1), ask("ask_deploy", 2, "chat_2")],
    decided: [],
    decideOk: true,
    error: null,
    opened: [],
    refreshed: 0,
    requests: [],
    putStatus: 204,
    platform: "ios",
  });
});

afterEach(() => {
  resetPush();
  delete (window as { __igniPush?: PushPlugin }).__igniPush;
  vi.useRealTimers();
});

describe("deciding from a notification", () => {
  it("allows a tier 1 ask with the quick key's decision", async () => {
    expect(await actFromPush(actOn("ask_cache", "approve"))).toEqual({ ok: true, text: "Allowed clear cache." });
    expect(world.refreshed).toBe(1);
    expect(world.decided).toEqual([{ slug: "ask_cache", decision: "approve", reason: "" }]);
  });

  it("won't allow a tier 2 ask, which needs Face ID", async () => {
    const result = await actFromPush(actOn("ask_deploy", "approve"));
    expect(result).toEqual({ ok: false, text: "Allowing deploy needs Face ID. Open igni to decide." });
    expect(world.decided).toEqual([]);
  });

  it("names the fingerprint on Android", async () => {
    world.platform = "android";
    expect((await actFromPush(actOn("ask_deploy", "approve"))).text).toBe(
      "Allowing deploy needs your fingerprint. Open igni to decide.",
    );
  });

  it("rejects an ask of any tier, with the reason typed in the notification", async () => {
    expect(await actFromPush(actOn("ask_deploy", "reject", "Not before the release"))).toEqual({
      ok: true,
      text: "Rejected deploy.",
    });
    expect(world.decided).toEqual([{ slug: "ask_deploy", decision: "reject", reason: "Not before the release" }]);
  });

  it("does nothing where the organisation doesn't allow it", async () => {
    world.allow = false;
    const result = await actFromPush(actOn("ask_cache", "approve"));
    expect(result.ok).toBe(false);
    expect(result.text).toContain("Your organization asks you to decide in igni");
    expect(world.decided).toEqual([]);
  });

  it("says when the ask is gone, or why the decision didn't go", async () => {
    expect(await actFromPush(actOn("ask_gone", "approve"))).toEqual({
      ok: false,
      text: "This ask is no longer waiting on you.",
    });
    world.decideOk = false;
    expect(await actFromPush(actOn("ask_cache", "approve"))).toEqual({
      ok: false,
      text: "DocChain refused the decision.",
    });
  });

  it("waits for the sign-in and the keys a background launch restores", async () => {
    world.session = { kind: "loading" } as SessionPhase;
    world.device = { kind: "off" };
    const result = actFromPush(actOn("ask_cache", "approve"));
    await Promise.resolve();
    setSession(SIGNED_IN);
    await Promise.resolve();
    setDevice({ kind: "ready", id: "dev_1" });
    expect(await result).toEqual({ ok: true, text: "Allowed clear cache." });
  });

  it("gives up in time when the phone isn't set up", async () => {
    vi.useFakeTimers();
    world.device = { kind: "off" };
    const result = actFromPush(actOn("ask_cache", "approve"));
    await vi.advanceTimersByTimeAsync(ACT_WAIT_MS);
    expect(await result).toEqual({ ok: false, text: "Set up approvals for this device in igni to decide." });
    expect(world.decided).toEqual([]);
  });
});

describe("the token", () => {
  const registered: Registered = { state: "granted", token: "abc123", environment: "sandbox" };

  it("goes to igni server for this device", async () => {
    const s = (SIGNED_IN as { session: Parameters<typeof sendToken>[1] }).session;
    const { http } = await import("./session");
    expect(await sendToken(http, s, "dev 1", registered)).toBe(true);
    expect(world.requests).toEqual([
      {
        method: "PUT",
        url: "https://igni.test/v1/me/devices/dev%201/push",
        headers: { Authorization: "Bearer tok", Accept: "application/json" },
        json: { provider: "apns", token: "abc123", environment: "sandbox" },
      },
    ]);
    world.requests = [];
    expect(await sendToken(http, s, "dev_1", { state: "granted", provider: "fcm", token: "fcm:abc" })).toBe(true);
    expect(world.requests[0].json).toEqual({ provider: "fcm", token: "fcm:abc" });
    world.putStatus = 404;
    expect(await sendToken(http, s, "dev_1", registered)).toBe(false);
    expect(await sendToken(http, s, "dev_1", { state: "denied" })).toBe(false);
  });
});

/** The native plugin, as the page sees it. */
function standIn(answer: Registered) {
  const listeners = new Map<string, (event: never) => void>();
  const plugin = {
    registers: 0,
    finished: [] as Array<{ id: string; ok: boolean; text: string }>,
    settled: [] as Array<{ covered: string[]; waiting: string[]; known: boolean }>,
    settle: async (o: { covered: string[]; waiting: string[]; known: boolean }) => void plugin.settled.push(o),
    register: async () => {
      plugin.registers++;
      return answer;
    },
    finish: async (o: { id: string; ok: boolean; text: string }) => void plugin.finished.push(o),
    addListener: async (event: string, listener: (event: never) => void) => {
      listeners.set(event, listener);
      return { remove: async () => void listeners.delete(event) };
    },
    fire: (event: string, data?: AskRef | Act) => listeners.get(event)?.(data as never),
  };
  (window as { __igniPush?: unknown }).__igniPush = plugin;
  return plugin;
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("starting", () => {
  it("hands the token over once the phone is set up, once a launch", async () => {
    world.device = { kind: "off" };
    const plugin = standIn({ state: "granted", token: "abc123", environment: "sandbox" });
    await startPush(window);
    await settle();
    expect(plugin.registers).toBe(0);
    setDevice({ kind: "ready", id: "dev_1" });
    await settle();
    setDevice({ kind: "ready", id: "dev_1" });
    await settle();
    expect(plugin.registers).toBe(1);
    expect(world.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      "PUT https://igni.test/v1/me/devices/dev_1/push",
    ]);
  });

  it("hands over the new token Android gives", async () => {
    const plugin = standIn({ state: "granted", provider: "fcm", token: "one" });
    await startPush(window);
    await settle();
    plugin.fire("token");
    await settle();
    expect(plugin.registers).toBe(2);
    expect(world.requests.length).toBe(2);
  });

  it("registers nothing where the organisation turned pushes off", async () => {
    world.pushMode = "none";
    const plugin = standIn({ state: "granted", token: "abc123", environment: "sandbox" });
    await startPush(window);
    await settle();
    setDevice({ kind: "ready", id: "dev_1" });
    await settle();
    expect(plugin.registers).toBe(0);
    expect(world.requests).toEqual([]);
  });

  it("asks no more once the person said no", async () => {
    const plugin = standIn({ state: "denied" });
    await startPush(window);
    await settle();
    setDevice({ kind: "ready", id: "dev_1" });
    await settle();
    expect(plugin.registers).toBe(1);
    expect(world.requests).toEqual([]);
  });

  it("opens a tapped ask and answers an action", async () => {
    const plugin = standIn({ state: "denied" });
    await startPush(window);
    plugin.fire("open", { org: "acme", slug: "ask_deploy" });
    await settle();
    expect(world.opened).toEqual(["ask_deploy"]);
    plugin.fire("act", actOn("ask_cache", "approve"));
    await settle();
    expect(plugin.finished).toEqual([{ id: "job1", ok: true, text: "Allowed clear cache." }]);
  });
});

describe("not repeating the Dynamic Island", () => {
  it("covers the asks of the chat whose card waits on an approval", () => {
    const asks = [ask("ask_cache", 1, "chat_1"), ask("ask_deploy", 2, "chat_2"), ask("ask_lint", 1, "")];
    expect(coveredSlugs(asks, card("chat_1", "waiting", true))).toEqual(["ask_cache"]);
    expect(coveredSlugs(asks, card("chat_1", "running"))).toEqual([]);
    expect(coveredSlugs(asks, card("chat_1", "waiting"))).toEqual([]);
    expect(coveredSlugs(asks, card("", "waiting", true))).toEqual([]);
    expect(coveredSlugs(asks, null)).toEqual([]);
  });

  it("tells the notifications what to drop as the card and the asks change", async () => {
    const plugin = standIn({ state: "denied" });
    await startPush(window);
    await settle();
    expect(plugin.settled.at(-1)).toEqual({ covered: [], waiting: ["ask_cache", "ask_deploy"], known: true });
    noteLiveRun(card("chat_2", "waiting", true));
    expect(plugin.settled.at(-1)).toEqual({ covered: ["ask_deploy"], waiting: ["ask_cache", "ask_deploy"], known: true });
    world.asks = [ask("ask_cache", 1)];
    approvalsListeners.forEach((l) => l());
    expect(plugin.settled.at(-1)).toEqual({ covered: [], waiting: ["ask_cache"], known: true });
    const count = plugin.settled.length;
    approvalsListeners.forEach((l) => l());
    expect(plugin.settled.length).toBe(count);
  });
});

describe("the Inbox", () => {
  it("shows when a notification is tapped, once", async () => {
    const onInbox = vi.fn();
    const host = document.createElement("div");
    const root = createRoot(host);
    const Bar = ({ showing }: { showing: boolean }) => {
      useInboxSummons(onInbox, showing);
      return null;
    };
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    await react(async () => root.render(createElement(Bar, { showing: false })));
    expect(onInbox).not.toHaveBeenCalled();
    await react(async () => void openFromPush({ org: "acme", slug: "ask_cache" }));
    expect(onInbox).toHaveBeenCalledTimes(1);
    await react(async () => root.render(createElement(Bar, { showing: true })));
    expect(onInbox).toHaveBeenCalledTimes(1);
    await react(async () => void openFromPush({ org: "acme", slug: "ask_cache" }));
    expect(onInbox).toHaveBeenCalledTimes(1);
    await react(async () => root.unmount());
  });
});
