// @vitest-environment jsdom
/**
 * The host bridge's half of the desktop's cloud switch: the commands it
 * invokes, the state push it hears, and what a window on the cloud side
 * no longer does with a path (design §5).
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import { ClientTelemetry } from "../telemetry/clientTelemetry";
import type { OtlpTraceRequest } from "../telemetry/otlpJson";
import { Host } from "./host";

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

function desktop(invoke: Invoke, search = "") {
  window.history.replaceState(null, "", `/${search}`);
  window.__TAURI__ = { core: { invoke } };
  return new Host();
}

afterEach(() => {
  delete window.__TAURI__;
  delete window.__IGNI_HOST__;
  window.history.replaceState(null, "", "/");
});

describe("the switch's commands", () => {
  it("asks the shell for its state and passes each command's arguments", async () => {
    const invoke = vi.fn<Invoke>(async (cmd) => (cmd === "backend_state" ? { side: "cloud" } : null));
    const host = desktop(invoke);
    expect(await host.backendState()).toEqual({ side: "cloud" });
    await host.switchBackend("cloud");
    await host.cloudSignIn();
    host.cloudRetry();
    host.dismissBackendNotice();
    host.reportLocalActivity({ session_id: "s1", runs: 1, approvals: 0 });
    await host.accountRpc("get_cloud_plan");
    expect(invoke.mock.calls).toEqual([
      ["backend_state"],
      ["switch_backend", { side: "cloud" }],
      ["cloud_sign_in", {}],
      ["cloud_retry", {}],
      ["dismiss_backend_notice"],
      ["report_local_activity", { report: { session_id: "s1", runs: 1, approvals: 0 } }],
      ["account_rpc", { method: "get_cloud_plan", args: {} }],
    ]);
  });

  it("has no switch outside the desktop app", async () => {
    window.history.replaceState(null, "", "/");
    const host = new Host();
    expect(await host.backendState()).toBeNull();
    expect(host.accountRpc("get_cloud_plan")).toBeNull();
    await expect(host.switchBackend("cloud")).rejects.toThrow(/only the desktop app/);
    await expect(host.cloudSignIn()).rejects.toThrow(/only the desktop app/);
    host.cloudRetry();
    host.reportLocalActivity({ session_id: "", runs: 0, approvals: 0 });
  });

  it("opens, makes, renames and deletes a cloud space through the shell", async () => {
    const invoke = vi.fn<Invoke>(async () => null);
    const host = desktop(invoke);
    await host.openSpace("s2");
    await host.makeSpace("Release work", "v2");
    await host.renameSpace("s2", "Ship it");
    await host.deleteSpace("s2");
    expect(invoke.mock.calls).toEqual([
      ["open_space", { space: "s2" }],
      ["make_space", { name: "Release work", profileId: "v2" }],
      ["rename_space", { space: "s2", name: "Ship it" }],
      ["delete_space", { space: "s2" }],
    ]);
    delete window.__TAURI__;
    await expect(host.openSpace("s2")).rejects.toThrow(/only the desktop app/);
    await expect(host.deleteSpace("s2")).rejects.toThrow(/only the desktop app/);
  });

  it("reads a failed state call as none", async () => {
    const host = desktop(async () => {
      throw new Error("no such command");
    });
    expect(await host.backendState()).toBeNull();
  });

  it("hears the shell's pushes and stops when told", () => {
    const host = desktop(async () => null);
    const heard: unknown[] = [];
    const off = host.onBackendState((raw) => heard.push(raw));
    const push = (type: string, payload: unknown) =>
      window.dispatchEvent(new CustomEvent("igni-host", { detail: { type, payload } }));
    push("igni:backend-state", { state: "waking" });
    push("igni:menu", { id: "new_chat" });
    off();
    push("igni:backend-state", { state: "cloud_ready" });
    expect(heard).toEqual([{ state: "waking" }]);
  });
});

describe("the connect's trace", () => {
  const TRACEPARENT = /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/;

  function telemetry(enabled: boolean) {
    const exported: OtlpTraceRequest[] = [];
    const t = new ClientTelemetry({ "service.name": "igni-app" }, async (r) => exported.push(r), {
      timers: { setInterval: () => 0, clearInterval: () => undefined },
    });
    t.configure({ enabled });
    return { t, exported };
  }

  const spansOf = (exported: OtlpTraceRequest[]) =>
    exported.flatMap((r) => r.resourceSpans.flatMap((rs) => rs.scopeSpans.flatMap((ss) => ss.spans)));

  it("gives each connect command the traceparent of its own span while the organisation collects telemetry", async () => {
    const invoke = vi.fn<Invoke>(async () => null);
    const host = desktop(invoke);
    const { t, exported } = telemetry(true);
    host.traceConnectsWith(t);
    await host.switchBackend("cloud");
    await host.cloudSignIn();
    host.cloudRetry();
    await t.flush();

    const sent = invoke.mock.calls.map(([cmd, args]) => [cmd, args?.traceparent] as const);
    expect(sent.map(([cmd]) => cmd)).toEqual(["switch_backend", "cloud_sign_in", "cloud_retry"]);
    expect(invoke.mock.calls[0]?.[1]?.side).toBe("cloud");
    const spans = spansOf(exported);
    expect(spans.map((s) => [s.name, s.attributes.find((a) => a.key === "igni.cloud.trigger")?.value.stringValue])).toEqual([
      ["cloud connect", "switch"],
      ["cloud connect", "sign_in"],
      ["cloud connect", "retry"],
    ]);
    sent.forEach(([, traceparent], i) => {
      expect(traceparent).toMatch(TRACEPARENT);
      expect(traceparent).toBe(`00-${spans[i]?.traceId}-${spans[i]?.spanId}-01`);
    });
  });

  it("gives no traceparent while the telemetry is off, without one, or for a switch to this computer", async () => {
    const invoke = vi.fn<Invoke>(async () => null);
    const host = desktop(invoke);
    await host.switchBackend("cloud");
    const { t, exported } = telemetry(false);
    host.traceConnectsWith(t);
    await host.switchBackend("cloud");
    await host.cloudSignIn();
    host.cloudRetry();
    const on = telemetry(true);
    host.traceConnectsWith(on.t);
    await host.switchBackend("local");
    await on.t.flush();

    expect(invoke.mock.calls).toEqual([
      ["switch_backend", { side: "cloud" }],
      ["switch_backend", { side: "cloud" }],
      ["cloud_sign_in", {}],
      ["cloud_retry", {}],
      ["switch_backend", { side: "local" }],
    ]);
    expect(exported).toEqual([]);
    expect(on.exported).toEqual([]);
  });

  it("marks a refused connect as failed and still hands its span over", async () => {
    const host = desktop(async () => {
      throw new Error("Your organisation does not allow that here.");
    });
    const { t, exported } = telemetry(true);
    host.traceConnectsWith(t);
    await expect(host.switchBackend("cloud")).rejects.toThrow(/does not allow/);
    await t.flush();
    const [span] = spansOf(exported);
    expect(span?.status.code).toBe(2);
    expect(span?.attributes.find((a) => a.key === "error.type")?.value.stringValue).toBe("refused");
  });
});

describe("a window on the cloud side", () => {
  it("opens no path on this computer and previews it instead", async () => {
    const openFile = vi.fn();
    const invoke = vi.fn<Invoke>(async () => null);
    const host = desktop(invoke, "?side=cloud&backend=cloud-0123456789ab");
    window.__IGNI_HOST__ = { openFile };
    const previewed: string[] = [];
    host.setPreviewFallback((p) => previewed.push(p));
    expect(host.onCloud).toBe(true);
    expect(host.canOpenNatively).toBe(false);
    expect(await host.openFile("/workspace/a.ts")).toBe(false);
    expect(openFile).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(previewed).toEqual(["/workspace/a.ts"]);
  });

  it("opens natively again on this computer", async () => {
    const openFile = vi.fn();
    const host = desktop(async () => null, "?side=local");
    window.__IGNI_HOST__ = { openFile };
    expect(host.onCloud).toBe(false);
    expect(host.canOpenNatively).toBe(true);
    expect(await host.openFile("/Users/me/a.ts")).toBe(true);
    expect(openFile).toHaveBeenCalledWith("/Users/me/a.ts");
  });
});
