// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const plugin = vi.hoisted(() => ({
  read: vi.fn(async () => ({ config: {} as Record<string, unknown> })),
  report: vi.fn(async () => {}),
  addListener: vi.fn(async () => ({})),
}));
vi.mock("@capacitor/core", () => ({ registerPlugin: () => plugin }));

import {
  applyCopyOut,
  applyManaged,
  mobileWsUrl,
  nativeConfig,
  OWN_GATEWAY_KEY,
  resetManaged,
  startManaged,
} from "./managed";
import { PhoneServerRow, PhoneSettingsSheet } from "./PhoneSettings";

const reload = vi.fn();

beforeEach(() => {
  (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true, getPlatform: () => "ios" };
  Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, reload } });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: Object.create({ writeText: async () => "own", write: async () => "own" }),
  });
});

afterEach(() => {
  cleanup();
  resetManaged();
  delete (window as { Capacitor?: unknown }).Capacitor;
  delete window.__IGNI_MANAGED__;
  delete window.IgniManagedNative;
  localStorage.clear();
  sessionStorage.clear();
  reload.mockClear();
  plugin.report.mockClear();
  plugin.read.mockClear();
});

describe("the configuration the page was handed", () => {
  it("is read from iOS's document-start script and Android's interface", () => {
    window.__IGNI_MANAGED__ = { tenantId: "acme" };
    expect(nativeConfig()).toEqual({ tenantId: "acme" });
    window.IgniManagedNative = { config: () => '{"tenantId":"globex"}' };
    expect(nativeConfig()).toEqual({ tenantId: "globex" });
  });

  it("sends the first connection to the organization's gateway", () => {
    window.__IGNI_MANAGED__ = { gatewayUrl: "https://fleet.acme.example" };
    expect(mobileWsUrl()).toBe("wss://fleet.acme.example/v1/connect");
  });

  it("else to the person's own, else to the shell's", () => {
    localStorage.setItem(OWN_GATEWAY_KEY, "https://mine.example");
    expect(mobileWsUrl()).toBe("wss://mine.example/v1/connect");
    resetManaged();
    localStorage.clear();
    expect(mobileWsUrl()).toBe("");
  });

  it("is not read outside the app", () => {
    delete (window as { Capacitor?: unknown }).Capacitor;
    window.__IGNI_MANAGED__ = { gatewayUrl: "https://fleet.acme.example" };
    expect(mobileWsUrl()).toBe("");
  });

  it("goes back to the MDM", async () => {
    window.__IGNI_MANAGED__ = { gatewayUrl: "https://fleet.acme.example", pushMode: "fax" };
    startManaged();
    await vi.waitFor(() => expect(plugin.report).toHaveBeenCalled());
    expect(plugin.report.mock.calls[0]).toEqual([
      {
        state: expect.objectContaining({
          applied: "gatewayUrl,allowUserGatewayChange",
          ignored: "pushMode: is not relay or none",
          status: "applied with errors",
        }),
      },
    ]);
  });
});

describe("a change from the MDM", () => {
  it("to the gateway reconnects on a fresh page", () => {
    startManaged();
    applyManaged({ gatewayUrl: "https://fleet.acme.example" });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("to anything else applies in place", () => {
    window.__IGNI_MANAGED__ = { gatewayUrl: "https://fleet.acme.example" };
    startManaged();
    applyManaged({ gatewayUrl: "https://fleet.acme.example", allowCopyOut: false });
    expect(reload).not.toHaveBeenCalled();
    expect(document.documentElement.hasAttribute("data-no-copy-out")).toBe(true);
  });

  it("reloads no more than three times in a row", () => {
    startManaged();
    for (let i = 0; i < 5; i++) applyManaged({ gatewayUrl: `https://fleet${i}.acme.example` });
    expect(reload).toHaveBeenCalledTimes(3);
  });
});

describe("allowCopyOut: false", () => {
  it("stops the system's copy and the app's copy buttons, and gives them back", async () => {
    applyCopyOut(false);
    const copy = new Event("copy", { cancelable: true });
    document.dispatchEvent(copy);
    expect(copy.defaultPrevented).toBe(true);
    await expect(navigator.clipboard.writeText("secret")).rejects.toThrow(/turned off by your organization/);
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Copying is turned off by your organization.");

    applyCopyOut(true);
    const again = new Event("copy", { cancelable: true });
    document.dispatchEvent(again);
    expect(again.defaultPrevented).toBe(false);
    await expect(navigator.clipboard.writeText("fine")).resolves.toBe("own");
    expect(document.documentElement.hasAttribute("data-no-copy-out")).toBe(false);
  });
});

describe("the Server sheet", () => {
  function open(config: Record<string, unknown> | null) {
    if (config) window.__IGNI_MANAGED__ = config;
    startManaged();
    render(
      <>
        <PhoneServerRow onOpen={() => {}} />
        <PhoneSettingsSheet />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Server/ }));
  }

  it("shows a managed gateway locked, with no field to change it", () => {
    open({ gatewayUrl: "https://fleet.acme.example", blockScreenshots: true, supportUrl: "https://help.acme.example" });
    const sheet = screen.getByRole("dialog", { name: "Server" });
    expect(sheet.textContent).toContain("fleet.acme.example");
    expect(sheet.textContent).toContain("Set by your organization");
    expect(screen.queryByRole("textbox", { name: "Gateway address" })).toBeNull();
    expect(sheet.textContent).toContain("Hide in Screenshots");
    expect(screen.getByRole("link", { name: /Get Help/ }).getAttribute("href")).toBe("https://help.acme.example");
    // The choice is implied by the gateway, so it is not listed again.
    expect(sheet.textContent).not.toContain("Choose Another Gateway");
  });

  it("lets the person type a gateway where the organization allows it", () => {
    open(null);
    const field = screen.getByRole("textbox", { name: "Gateway address" });
    fireEvent.change(field, { target: { value: "http://fleet.mine.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("alert").textContent).toBe("That is not an https address.");
    expect(reload).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: "fleet.mine.example" } });
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
    });
    expect(localStorage.getItem(OWN_GATEWAY_KEY)).toBe("https://fleet.mine.example");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("keeps igni cloud where the organization allows no other", () => {
    open({ allowUserGatewayChange: false });
    expect(screen.queryByRole("textbox", { name: "Gateway address" })).toBeNull();
    expect(screen.getByRole("dialog").textContent).toContain("Your organization keeps igni on igni cloud.");
  });

  it("lists what the MDM sent that igni could not use", () => {
    open({ offlineCacheMB: "lots" });
    expect(screen.getByRole("dialog").textContent).toContain("Not Applied");
    expect(screen.getByRole("dialog").textContent).toContain("The value is not a whole number of 0 or more.");
  });
});
