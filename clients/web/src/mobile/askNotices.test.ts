import { beforeEach, describe, expect, it, vi } from "vitest";

import type { FloorNotification } from "../notifications/model";

const world = { refreshed: 0, order: [] as string[] };

vi.mock("./approvals", () => ({
  refreshApprovals: async () => {
    world.refreshed += 1;
    world.order.push("refresh");
  },
}));

const { AskNoticeFollower, isAskNotice } = await import("./askNotices");

function row(id: string, source: string, kind: string, read = false): FloorNotification {
  return { id, origin: "server", source, kind, title: "t", body: "", actor: "", target: null, created_at: null, read };
}

class FakeClient {
  rows: FloorNotification[] = [];
  marked: string[][] = [];
  async rpc<T>(method: string, args?: Record<string, unknown>): Promise<T> {
    world.order.push(method);
    if (method === "notifications_list") return { notifications: this.rows } as T;
    if (method === "notifications_mark_read") this.marked.push((args?.ids as string[]) ?? []);
    return {} as T;
  }
}

const counts = (docchain: number, other = 0) => ({
  unread: docchain + other,
  by_source: { "igni.docchain": docchain, "acme.reviewer": other },
});

describe("an ask arriving while igni mobile is open", () => {
  let client: FakeClient;
  let follower: InstanceType<typeof AskNoticeFollower>;

  beforeEach(() => {
    world.refreshed = 0;
    world.order = [];
    client = new FakeClient();
    follower = new AskNoticeFollower(client);
  });

  it("reads the asks again when DocChain's unread count rises, then marks only the ask notices read", async () => {
    client.rows = [
      row("a1", "igni.docchain", "approval"),
      row("c1", "igni.docchain", "comment"),
      row("a0", "igni.docchain", "approval", true),
      row("r1", "acme.reviewer", "approval"),
    ];

    await follower.counts(counts(2));

    expect(world.refreshed).toBe(1);
    expect(client.marked).toEqual([["a1"]]);
    expect(world.order).toEqual(["refresh", "notifications_list", "notifications_mark_read"]);
  });

  it("does nothing when DocChain's count stays, falls, or another extension's rises", async () => {
    await follower.counts(counts(0));
    await follower.counts(counts(0, 3));
    expect(world.refreshed).toBe(0);

    await follower.counts(counts(1));
    await follower.counts(counts(1));
    await follower.counts(counts(0));
    expect(world.refreshed).toBe(1);
  });

  it("catches up on notices from before igni opened, from the first counts", async () => {
    client.rows = [row("a1", "igni.docchain", "approval")];

    await follower.counts(counts(1));

    expect(client.marked).toEqual([["a1"]]);
  });

  it("marks nothing when no ask notice is unread", async () => {
    client.rows = [row("c1", "igni.docchain", "comment")];

    await follower.counts(counts(1));

    expect(world.refreshed).toBe(1);
    expect(client.marked).toEqual([]);
  });

  it("starts one catch-up at a time", async () => {
    const first = follower.counts(counts(1));
    const second = follower.counts(counts(2));
    await first;

    expect(second).toBeNull();
    expect(world.refreshed).toBe(1);
  });

  it("knows an ask notice by its extension and kind", () => {
    expect(isAskNotice({ source: "igni.docchain", kind: "approval" })).toBe(true);
    expect(isAskNotice({ source: "igni.docchain", kind: "comment" })).toBe(false);
    expect(isAskNotice({ source: "acme.reviewer", kind: "approval" })).toBe(false);
  });
});
