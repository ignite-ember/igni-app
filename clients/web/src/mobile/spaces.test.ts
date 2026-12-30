// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { forgetSpace, keepSpace, keptSpace, SPACE_KEY, withSpace } from "./spaceChoice";
import { openSpace, spacesFrom, spacesOf, type Space } from "./spaces";

const SERVER = "https://igni.acme.example";
const CONNECT = "wss://fleet.acme.example/v1/connect";

/** `/v1/me/cloud`'s `spaces`, as igni server lists them: the person's own VM first. */
const LISTED = [
  {
    id: "ps-own",
    name: "Ada's machine",
    is_default: true,
    producer: "person:u-ada",
    profile: { id: "p-std", name: "Standard" },
    created_at: "2026-12-01T09:00:00Z",
    last_used_at: null,
  },
  {
    id: "sp-2",
    name: "Release work",
    is_default: false,
    producer: "space:sp-2",
    profile: { id: "p-large", name: "Large" },
    profile_note: null,
    created_at: "2026-12-29T09:00:00Z",
    last_used_at: null,
  },
];
const OWN: Space = { id: "ps-own", name: "Ada's machine", isDefault: true, profile: "Standard" };
const RELEASE: Space = { id: "sp-2", name: "Release work", isDefault: false, profile: "Large" };

afterEach(() => localStorage.clear());

describe("the space this phone opens", () => {
  it("is the person's own VM until they pick another", () => {
    expect(keptSpace(SERVER)).toBe("");
    expect(withSpace(CONNECT, keptSpace(SERVER))).toBe(CONNECT);
  });

  it("is kept for the server it was picked on, and named to the gateway", () => {
    keepSpace(SERVER, "sp-2");
    expect(keptSpace(SERVER)).toBe("sp-2");
    expect(keptSpace("https://igni.globex.example"), "another server's person never opens it").toBe("");
    expect(withSpace(CONNECT, "sp-2")).toBe(`${CONNECT}?space=sp-2`);
  });

  it("goes back to the person's own VM when that is picked, or they sign out", () => {
    keepSpace(SERVER, "sp-2");
    keepSpace(SERVER, "");
    expect(localStorage.getItem(SPACE_KEY)).toBeNull();
    keepSpace(SERVER, "sp-2");
    forgetSpace();
    expect(keptSpace(SERVER)).toBe("");
  });

  it("is read as none when what is kept is damaged", () => {
    localStorage.setItem(SPACE_KEY, "{not json");
    expect(keptSpace(SERVER)).toBe("");
    localStorage.setItem(SPACE_KEY, JSON.stringify({ server: SERVER, id: 42 }));
    expect(keptSpace(SERVER)).toBe("");
  });

  it("is named once, as a query, whatever its id holds", () => {
    expect(withSpace(`${CONNECT}?space=old`, "a b&c")).toBe(`${CONNECT}?space=a+b%26c`);
  });
});

describe("the person's spaces", () => {
  it("are read from /v1/me/cloud, the default first, each with its profile's name", () => {
    expect(spacesFrom({ cloud: "available", spaces: LISTED })).toEqual([OWN, RELEASE]);
  });

  it("leave out what cannot be read and ignore what this app does not know", () => {
    const answer = {
      spaces: [
        { ...LISTED[0], colour: "teal" },
        { id: "", name: "No id" },
        { id: "sp-3", name: "" },
        null,
        { id: "sp-4", name: "Research" },
      ],
    };
    expect(spacesFrom(answer)).toEqual([OWN, { id: "sp-4", name: "Research", isDefault: false, profile: "" }]);
    expect(spacesFrom({ cloud: "available" }), "an igni server from before spaces").toEqual([]);
    expect(spacesFrom(null)).toEqual([]);
  });

  it("are asked of igni server with the phone's session", async () => {
    const http = vi.fn(async () => ({ status: 200, body: { spaces: LISTED } }));
    expect(await spacesOf(http, SERVER, "tok")).toEqual([OWN, RELEASE]);
    expect(http).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        url: `${SERVER}/v1/me/cloud`,
        headers: expect.objectContaining({ Authorization: "Bearer tok" }),
      }),
    );
  });

  it("are not known when igni server does not answer", async () => {
    expect(await spacesOf(async () => ({ status: 503, body: null }), SERVER, "tok")).toBeNull();
    expect(
      await spacesOf(
        async () => {
          throw new Error("offline");
        },
        SERVER,
        "tok",
      ),
    ).toBeNull();
  });

  it("say which is open: the kept one while it is still theirs, else their own VM", () => {
    expect(openSpace([OWN, RELEASE], "")).toEqual({ id: "ps-own", stale: false });
    expect(openSpace([OWN, RELEASE], "sp-2")).toEqual({ id: "sp-2", stale: false });
    expect(openSpace([OWN], "sp-2")).toEqual({ id: "ps-own", stale: true });
    expect(openSpace([OWN, RELEASE], "ps-own"), "the default is never named").toEqual({ id: "ps-own", stale: true });
  });
});
