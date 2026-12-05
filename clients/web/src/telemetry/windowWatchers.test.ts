/**
 * What the telemetry watches in the window: an uncaught error by its type
 * and place, never its words or the script's URL; the page's load; the
 * desktop shell's backend starts.
 */

import { describe, expect, it, vi } from "vitest";

import type { TelemetryClock } from "./clientSpan";
import { ClientTelemetry, type TelemetryTimers } from "./clientTelemetry";
import type { OtlpKeyValue, OtlpTraceRequest } from "./otlpJson";
import { ErrorWatcher, PageLoadWatcher, ShellWatcher } from "./windowWatchers";

const timers: TelemetryTimers = { setInterval: () => 1, clearInterval: () => undefined };
const clock: TelemetryClock = { nowMs: () => 1_000 };

function on(watchers: ConstructorParameters<typeof ClientTelemetry>[2] = {}) {
  const exporter = vi.fn(async (_r: OtlpTraceRequest) => ({}));
  const telemetry = new ClientTelemetry({ "service.name": "igni-app" }, exporter, { timers, clock, ...watchers });
  return { telemetry, exporter };
}

async function exported(telemetry: ClientTelemetry, exporter: { mock: { calls: [OtlpTraceRequest][] } }) {
  await telemetry.flush();
  return exporter.mock.calls.flatMap(([r]) => r.resourceSpans[0].scopeSpans[0].spans);
}

function attrs(list: OtlpKeyValue[]): Record<string, unknown> {
  return Object.fromEntries(list.map((a) => [a.key, Object.values(a.value)[0]]));
}

describe("ErrorWatcher", () => {
  it("records an uncaught error by its type and file, never its message or URL", async () => {
    const target = new EventTarget();
    const { telemetry, exporter } = on({ watchers: [new ErrorWatcher(target as unknown as Window)] });
    telemetry.configure({ enabled: true });

    const error = new TypeError("cannot read 'secret plan.docx'");
    const event = Object.assign(new Event("error"), {
      error,
      filename: "http://127.0.0.1:4100/assets/index-3f2a.js?token=abc",
      lineno: 12,
      colno: 7,
    });
    target.dispatchEvent(event);

    const [span] = await exported(telemetry, exporter);
    expect(span.name).toBe("uncaught error");
    expect(attrs(span.attributes)).toEqual({
      "exception.type": "TypeError",
      "igni.error.source": "window",
      "code.filepath": "index-3f2a.js",
      "code.lineno": "12",
      "code.column": "7",
      "error.type": "TypeError",
    });
    expect(JSON.stringify(span)).not.toMatch(/secret|token|127\.0\.0\.1/);
  });

  it("records an unhandled rejection, and nothing once turned off", async () => {
    const target = new EventTarget();
    const { telemetry, exporter } = on({ watchers: [new ErrorWatcher(target as unknown as Window)] });
    telemetry.configure({ enabled: true });
    target.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: "plain text reason" }));
    const [span] = await exported(telemetry, exporter);
    expect(attrs(span.attributes)["exception.type"]).toBe("string");
    expect(JSON.stringify(span)).not.toContain("plain text reason");

    telemetry.configure({ enabled: false });
    telemetry.configure({ enabled: true });
    telemetry.configure({ enabled: false });
    target.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("x") }));
    expect(exporter).toHaveBeenCalledTimes(1);
  });

  it("names what was thrown", () => {
    expect(ErrorWatcher.typeOf(new RangeError("x"))).toBe("RangeError");
    expect(ErrorWatcher.typeOf(undefined)).toBe("unknown");
    expect(ErrorWatcher.typeOf(42)).toBe("number");
    expect(ErrorWatcher.fileName("tauri://localhost/index.html#x")).toBe("index.html");
    expect(ErrorWatcher.fileName(undefined)).toBe("");
  });
});

describe("PageLoadWatcher", () => {
  it("records the page's load once, at the times the browser measured", async () => {
    const nav = { startTime: 0, domContentLoadedEventEnd: 420.4, loadEventEnd: 910.6, type: "navigate" };
    const perf = { timeOrigin: 1_700_000_000_000, getEntriesByType: vi.fn(() => [nav]) };
    const { telemetry, exporter } = on({
      watchers: [new PageLoadWatcher(perf as unknown as Performance)],
    });

    telemetry.configure({ enabled: true });
    await telemetry.flush();
    telemetry.configure({ enabled: false });
    telemetry.configure({ enabled: true });

    const spans = await exported(telemetry, exporter);
    expect(spans).toHaveLength(1);
    expect(spans[0]).toMatchObject({
      name: "page load",
      startTimeUnixNano: "1700000000000000000",
      endTimeUnixNano: "1700000000910600000",
    });
    expect(attrs(spans[0].attributes)).toEqual({
      "igni.page.dom_content_loaded_ms": "420",
      "igni.page.load_ms": "911",
      "igni.page.navigation": "navigate",
    });
  });

  it("waits for a page that has not finished loading", async () => {
    const perf = { timeOrigin: 0, getEntriesByType: () => [{ startTime: 0, loadEventEnd: 0 }] };
    const { telemetry, exporter } = on({ watchers: [new PageLoadWatcher(perf as unknown as Performance)] });
    telemetry.configure({ enabled: true });
    expect(await exported(telemetry, exporter)).toEqual([]);
  });
});

describe("ShellWatcher", () => {
  it("turns each backend start the shell kept into a span, a failure by its kind", async () => {
    const take = vi.fn(async () => [
      { trigger: "launch", start_unix_ms: 1_000, end_unix_ms: 4_500, error_kind: null },
      { trigger: "crash", start_unix_ms: 9_000, end_unix_ms: 9_800, error_kind: "BackendExited" },
      { trigger: "launch", start_unix_ms: "nope" },
    ]);
    const { telemetry, exporter } = on({ watchers: [new ShellWatcher(take)] });

    telemetry.configure({ enabled: true });
    await vi.waitFor(() => expect(take).toHaveBeenCalled());
    await Promise.resolve();

    const spans = await exported(telemetry, exporter);
    expect(spans.map((s) => [s.name, attrs(s.attributes), s.status.code])).toEqual([
      ["desktop backend start", { "igni.desktop.trigger": "launch" }, 0],
      ["desktop backend start", { "igni.desktop.trigger": "crash", "error.type": "BackendExited" }, 2],
    ]);
    expect(spans[0]).toMatchObject({ startTimeUnixNano: "1000000000", endTimeUnixNano: "4500000000" });
  });

  it("reads nothing that is not a list of starts", () => {
    expect(ShellWatcher.parse(null)).toEqual([]);
    expect(ShellWatcher.parse({ trigger: "launch" })).toEqual([]);
  });
});
