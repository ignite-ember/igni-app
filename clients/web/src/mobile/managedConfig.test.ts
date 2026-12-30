import { describe, expect, it } from "vitest";

import { connectUrlOf, DEFAULTS, gatewayOf, ownGateway, readManaged, stateFor, UNMANAGED } from "./managedConfig";

describe("readManaged", () => {
  it("reads nothing sent as unmanaged, with the defaults", () => {
    for (const raw of [null, undefined, {}, [], "x", 3]) {
      const state = readManaged(raw);
      expect(state.present).toBe(false);
      expect(state.settings).toEqual(DEFAULTS);
      expect(state.managed.size).toBe(0);
    }
  });

  it("locks each key the MDM set, and only those", () => {
    const state = readManaged({ tenantId: "acme", blockScreenshots: true, offlineCacheMB: 0 });
    expect(state.present).toBe(true);
    expect([...state.managed].sort()).toEqual(["blockScreenshots", "offlineCacheMB", "tenantId"]);
    expect(state.settings.tenantId).toBe("acme");
    expect(state.settings.blockScreenshots).toBe(true);
    expect(state.settings.offlineCacheMB).toBe(0);
    expect(state.settings.allowCopyOut).toBe(true);
    expect(state.ignored).toEqual([]);
  });

  it("takes what a console sends as text", () => {
    const state = readManaged({
      requireBiometrics: "false",
      allowCopyOut: "0",
      allowNotificationApprovals: "YES",
      offlineCacheMB: " 250 ",
      configVersion: "1",
      pushMode: "None",
    });
    expect(state.settings).toMatchObject({
      requireBiometrics: false,
      allowCopyOut: false,
      allowNotificationApprovals: true,
      offlineCacheMB: 250,
      configVersion: 1,
      pushMode: "none",
    });
  });

  it("a managed gateway locks the gateway, whatever else was sent", () => {
    // A console sends each key's default too: true, from app_restrictions.xml.
    const state = readManaged({ gatewayUrl: "https://fleet.acme.example/", allowUserGatewayChange: true });
    expect(state.settings.gatewayUrl).toBe("https://fleet.acme.example");
    expect(state.settings.allowUserGatewayChange).toBe(false);
    expect(state.managed.has("allowUserGatewayChange")).toBe(true);
    expect(state.ignored).toEqual([]);
  });

  it("a managed gateway alone also locks the choice, silently", () => {
    const state = readManaged({ gatewayUrl: "https://fleet.acme.example" });
    expect(state.settings.allowUserGatewayChange).toBe(false);
    expect(state.ignored).toEqual([]);
  });

  it("leaves out what it cannot use, keeps the default, and says why", () => {
    const state = readManaged({
      gatewayUrl: "http://fleet.acme.example",
      oidcIssuer: "not a url",
      offlineCacheMB: -5,
      pushMode: "carrier-pigeon",
      blockScreenshots: "sometimes",
      configVersion: 0,
      supportUrl: "javascript:alert(1)",
    });
    expect(state.managed.size).toBe(0);
    expect(state.settings).toEqual(DEFAULTS);
    expect(Object.fromEntries(state.ignored.map((i) => [i.key, i.why]))).toEqual({
      gatewayUrl: "is not an https address",
      oidcIssuer: "is not an address",
      offlineCacheMB: "is not a whole number of 0 or more",
      pushMode: "is not relay or none",
      blockScreenshots: "is not true or false",
      configVersion: "is not a whole number of 1 or more",
      supportUrl: "is not a web or mail address",
    });
  });

  it("takes a lab gateway on this machine only when asked to", () => {
    expect(readManaged({ gatewayUrl: "http://127.0.0.1:5199" }).managed.has("gatewayUrl")).toBe(false);
    const lab = readManaged({ gatewayUrl: "http://127.0.0.1:5199" }, { loopbackHttp: true });
    expect(lab.settings.gatewayUrl).toBe("http://127.0.0.1:5199");
    expect(readManaged({ gatewayUrl: "http://fleet.acme.example" }, { loopbackHttp: true }).managed.size).toBe(0);
  });

  it("takes a lab sign-in server on this machine only when asked to", () => {
    expect(readManaged({ oidcIssuer: "http://localhost:8787" }).managed.has("oidcIssuer")).toBe(false);
    expect(readManaged({ oidcIssuer: "http://localhost:8787" }, { loopbackHttp: true }).settings.oidcIssuer).toBe(
      "http://localhost:8787",
    );
    expect(readManaged({ oidcIssuer: "http://igni.acme.example" }, { loopbackHttp: true }).managed.size).toBe(0);
  });

  it("skips keys this version does not know, and empty values", () => {
    const state = readManaged({ futureKey: 1, tenantId: "", supportUrl: null, allowCopyOut: false });
    expect([...state.managed]).toEqual(["allowCopyOut"]);
    expect(state.ignored).toEqual([]);
  });
});

describe("gatewayOf", () => {
  it("is the organization's where it set one", () => {
    expect(gatewayOf(readManaged({ gatewayUrl: "https://fleet.acme.example" }), "https://mine.example")).toBe(
      "https://fleet.acme.example",
    );
  });

  it("is the person's own where they may choose", () => {
    expect(gatewayOf(UNMANAGED, "https://mine.example")).toBe("https://mine.example");
    expect(gatewayOf(readManaged({ tenantId: "acme" }), "https://mine.example")).toBe("https://mine.example");
  });

  it("is igni's where the organization keeps it there", () => {
    expect(gatewayOf(readManaged({ allowUserGatewayChange: false }), "https://mine.example")).toBe("");
  });
});

describe("ownGateway", () => {
  it("takes a host as an https address", () => {
    expect(ownGateway(" fleet.acme.example ")).toEqual({ ok: true, value: "https://fleet.acme.example" });
    expect(ownGateway("")).toEqual({ ok: true, value: "" });
  });

  it("refuses what is not one", () => {
    expect(ownGateway("http://fleet.acme.example")).toEqual({ ok: false, why: "That is not an https address." });
    expect(ownGateway("https://")).toEqual({ ok: false, why: "That is not an address." });
  });
});

describe("connectUrlOf", () => {
  it("is the gateway's /v1/connect, as the SDK's Fleet makes it", () => {
    expect(connectUrlOf("https://fleet.acme.example")).toBe("wss://fleet.acme.example/v1/connect");
    expect(connectUrlOf("https://acme.example/fleet/")).toBe("wss://acme.example/fleet/v1/connect");
    expect(connectUrlOf("http://127.0.0.1:5199")).toBe("ws://127.0.0.1:5199/v1/connect");
    expect(connectUrlOf("")).toBe("");
  });
});

describe("stateFor", () => {
  it("tells the MDM what was applied and what was not", () => {
    expect(stateFor(UNMANAGED)).toMatchObject({ status: "unmanaged", applied: "", ignored: "" });
    const state = readManaged({ gatewayUrl: "https://fleet.acme.example", pushMode: "fax", configVersion: 1 });
    expect(stateFor(state)).toEqual({
      schemaVersion: 1,
      configVersion: 1,
      applied: "gatewayUrl,allowUserGatewayChange,configVersion",
      ignored: "pushMode: is not relay or none",
      status: "applied with errors",
    });
  });
});
