// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const signIn = {
  authenticate: vi.fn(),
  read: vi.fn(),
  keep: vi.fn(async () => undefined),
  forget: vi.fn(async () => undefined),
};
const managed = {
  read: vi.fn(async () => ({})),
  report: vi.fn(async () => undefined),
  addListener: vi.fn(async () => ({ remove() {} })),
};
const request = vi.fn();
vi.mock("@capacitor/core", () => ({
  registerPlugin: (name: string) => (name === "IgniSignIn" ? signIn : managed),
  CapacitorHttp: { request: (options: unknown) => request(options) },
}));

import { resetManaged } from "./managed";
import { PhoneSpaces } from "./PhoneSpaces";
import { mobileWsUrl, phoneSignOut, resetSession, startSession } from "./session";
import { keepSpace, keptSpace } from "./spaceChoice";

const SERVER = "https://igni.acme.example";
const OWN = { id: "ps-own", name: "Ada's machine", is_default: true, profile: { id: "p1", name: "Standard" } };
const RELEASE = { id: "sp-2", name: "Release work", is_default: false, profile: { id: "p2", name: "Large" } };
const RESEARCH = { id: "sp-3", name: "Research", is_default: false, profile: { id: "p1", name: "Standard" } };

/** igni server's `/v1/me/cloud`, listing these spaces. */
function lists(...spaces: object[]) {
  request.mockImplementation(async ({ url }: { url: string }) =>
    url.endsWith("/v1/me/cloud")
      ? { status: 200, data: { cloud: "available", gateway_url: "https://fleet.acme.example", spaces } }
      : { status: 404, data: null },
  );
}

async function settle() {
  for (let i = 0; i < 5; i++) await act(() => new Promise((r) => setTimeout(r, 0)));
}

/** The phone, signed in to igni server with a gateway, its session kept. */
async function signedIn(gateway = "https://fleet.acme.example") {
  const kept = { server: SERVER, token: "tok", expiresAt: Date.now() + 60_000, gateway };
  signIn.read.mockResolvedValue({ session: JSON.stringify(kept) });
  startSession();
  await settle();
}

async function shown(reload = vi.fn()) {
  render(<PhoneSpaces reload={reload} />);
  await settle();
  return reload;
}

beforeEach(() => {
  (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true, getPlatform: () => "ios" };
});

afterEach(() => {
  cleanup();
  resetSession();
  resetManaged();
  vi.clearAllMocks();
  localStorage.clear();
  delete (window as { Capacitor?: unknown }).Capacitor;
});

describe("the Chats panel's spaces", () => {
  it("lists the person's spaces, their own first, each with its profile, the open one checked", async () => {
    lists(OWN, RELEASE, RESEARCH);
    await signedIn();
    await shown();

    expect(screen.getByText("Spaces")).toBeTruthy();
    const rows = [...document.querySelectorAll(".ios-row")];
    expect(rows.map((r) => r.querySelector(".ios-row-title")?.textContent)).toEqual([
      "Ada's machine",
      "Release work",
      "Research",
    ]);
    expect(rows.map((r) => r.querySelector(".ios-row-subtitle")?.textContent)).toEqual(["Standard", "Large", "Standard"]);
    expect(rows[0].classList.contains("is-selected") && rows[0].querySelector('[aria-label="Open"]')).toBeTruthy();
    expect(rows[0].tagName, "the open one is not a button").toBe("DIV");
    expect(screen.getByRole("button", { name: "Open Release work" })).toBeTruthy();
  });

  it("opens another space: kept, named to the gateway, and the page connects again", async () => {
    lists(OWN, RELEASE);
    await signedIn();
    const reload = await shown();

    fireEvent.click(screen.getByRole("button", { name: "Open Release work" }));

    expect(reload).toHaveBeenCalledTimes(1);
    expect(keptSpace(SERVER)).toBe("sp-2");
    expect(mobileWsUrl()).toBe("wss://fleet.acme.example/v1/connect?space=sp-2");
  });

  it("goes back to the person's own VM, naming no space", async () => {
    lists(OWN, RELEASE);
    keepSpace(SERVER, "sp-2");
    await signedIn();
    const reload = await shown();
    expect(document.querySelector(".ios-row.is-selected .ios-row-title")?.textContent).toBe("Release work");

    fireEvent.click(screen.getByRole("button", { name: "Open Ada's machine" }));

    expect(reload).toHaveBeenCalledTimes(1);
    expect(mobileWsUrl()).toBe("wss://fleet.acme.example/v1/connect");
  });

  it("opens one space at a time: a second tap while the page reloads does nothing", async () => {
    lists(OWN, RELEASE, RESEARCH);
    await signedIn();
    const reload = await shown();

    fireEvent.click(screen.getByRole("button", { name: "Open Release work" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Research" }));

    expect(reload).toHaveBeenCalledTimes(1);
    expect(keptSpace(SERVER)).toBe("sp-2");
  });

  it("is not shown to a person with one space, or where igni server does not answer", async () => {
    lists(OWN);
    await signedIn();
    await shown();
    expect(document.querySelector(".phone-spaces")).toBeNull();

    cleanup();
    request.mockResolvedValue({ status: 503, data: null });
    await shown();
    expect(document.querySelector(".phone-spaces")).toBeNull();
  });

  it("is not shown where the phone reaches no gateway, so has nothing to open a space through", async () => {
    lists(OWN, RELEASE);
    await signedIn("");
    await shown();
    expect(document.querySelector(".phone-spaces")).toBeNull();
  });

  it("goes back to the person's own VM when the kept space is no longer theirs", async () => {
    lists(OWN, RELEASE);
    keepSpace(SERVER, "sp-gone");
    await signedIn();
    const reload = await shown();

    expect(keptSpace(SERVER)).toBe("");
    expect(reload).toHaveBeenCalledTimes(1);
    expect(mobileWsUrl()).toBe("wss://fleet.acme.example/v1/connect");
  });

  it("reads the list again when the app comes back to the front", async () => {
    lists(OWN);
    await signedIn();
    await shown();
    expect(document.querySelector(".phone-spaces")).toBeNull();

    lists(OWN, RELEASE); // made on the desktop meanwhile
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();

    expect(screen.getByRole("button", { name: "Open Release work" })).toBeTruthy();
  });

  it("is forgotten when the person signs out, so the next person opens their own VM", async () => {
    lists(OWN, RELEASE);
    keepSpace(SERVER, "sp-2");
    await signedIn();

    expect(phoneSignOut()).toBe(true);
    await settle();

    expect(keptSpace(SERVER)).toBe("");
  });
});
