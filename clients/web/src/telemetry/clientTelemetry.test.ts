/**
 * The window's telemetry: nothing at all while the organisation does not
 * collect it; while it does, spans in OTLP/JSON handed to the backend in
 * batches, and never more than it can hold.
 */

import { describe, expect, it, vi } from "vitest";

import { SpanKind, SpanStatus, TraceIds, type TelemetryClock } from "./clientSpan";
import { ClientTelemetry, type TelemetryTimers, type TelemetryWatcher } from "./clientTelemetry";
import type { OtlpTraceRequest } from "./otlpJson";

class Clock implements TelemetryClock {
  ms = 1_700_000_000_000;
  nowMs(): number {
    return this.ms;
  }
}

class Timers implements TelemetryTimers {
  running = new Map<number, () => void>();
  private next = 1;
  setInterval(fn: () => void): unknown {
    const handle = this.next++;
    this.running.set(handle, fn);
    return handle;
  }
  clearInterval(handle: unknown): void {
    this.running.delete(handle as number);
  }
  tick(): void {
    for (const fn of this.running.values()) fn();
  }
}

function counting(): TraceIds {
  let n = 0;
  return new TraceIds((bytes) => {
    n += 1;
    bytes.fill(0);
    bytes[bytes.length - 1] = n;
    return bytes;
  });
}

function made(
  exporter = vi.fn(async (_r: OtlpTraceRequest): Promise<unknown> => ({})),
  watchers: TelemetryWatcher[] = [],
) {
  const clock = new Clock();
  const timers = new Timers();
  const telemetry = new ClientTelemetry({ "service.name": "igni-app", "igni.app.host": "web" }, exporter, {
    clock,
    timers,
    ids: counting(),
    watchers,
  });
  return { telemetry, exporter, clock, timers };
}

function spansIn(request: OtlpTraceRequest) {
  return request.resourceSpans.flatMap((r) => r.scopeSpans.flatMap((s) => s.spans));
}

describe("ClientTelemetry off", () => {
  it("starts no span, no timer and no watcher, and sends nothing", async () => {
    const watcher = { start: vi.fn(), stop: vi.fn() };
    const { telemetry, exporter, timers } = made(undefined, [watcher]);

    telemetry.configure(null);
    telemetry.configure({ enabled: false });

    expect(telemetry.enabled).toBe(false);
    expect(telemetry.start("run")).toBeNull();
    expect(timers.running.size).toBe(0);
    expect(watcher.start).not.toHaveBeenCalled();
    await telemetry.flush();
    expect(exporter).not.toHaveBeenCalled();
  });
});

describe("ClientTelemetry on", () => {
  it("hands its spans to the backend as OTLP/JSON under the window's resource", async () => {
    const { telemetry, exporter, clock } = made();
    telemetry.configure({ enabled: true });

    const run = telemetry.start("run", SpanKind.CLIENT, { "igni.frames": 0 })!;
    clock.ms += 1_250;
    run.event("first_event");
    const child = telemetry.start("rpc get_status", SpanKind.CLIENT, {}, { parent: run.context })!;
    child.fail("timeout").end();
    run.end();
    await telemetry.flush();

    expect(exporter).toHaveBeenCalledTimes(1);
    const request = exporter.mock.calls[0][0];
    expect(request.resourceSpans[0].resource.attributes).toEqual([
      { key: "service.name", value: { stringValue: "igni-app" } },
      { key: "igni.app.host", value: { stringValue: "web" } },
    ]);
    expect(request.resourceSpans[0].scopeSpans[0].scope).toEqual({ name: "igni-app" });
    const [rpc, whole] = spansIn(request);
    expect(whole).toMatchObject({
      name: "run",
      kind: SpanKind.CLIENT,
      startTimeUnixNano: "1700000000000000000",
      endTimeUnixNano: "1700000001250000000",
      events: [{ name: "first_event", timeUnixNano: "1700000001250000000", attributes: [] }],
      status: { code: SpanStatus.UNSET },
    });
    expect(whole.parentSpanId).toBeUndefined();
    expect(rpc.traceId).toBe(whole.traceId);
    expect(rpc.parentSpanId).toBe(whole.spanId);
    expect(rpc.status).toEqual({ code: SpanStatus.ERROR });
    expect(rpc.attributes).toEqual([{ key: "error.type", value: { stringValue: "timeout" } }]);
  });

  it("names each span with a W3C traceparent", () => {
    const { telemetry } = made();
    telemetry.configure({ enabled: true });

    const span = telemetry.start("run")!;

    expect(span.traceparent()).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(span.traceparent()).toBe(`00-${span.traceId}-${span.spanId}-01`);
  });

  it("sends on its timer, and a full batch at once", async () => {
    const { telemetry, exporter, timers } = made();
    telemetry.configure({ enabled: true });

    telemetry.start("one")!.end();
    expect(exporter).not.toHaveBeenCalled();
    timers.tick();
    await telemetry.flush();
    expect(exporter).toHaveBeenCalledTimes(1);

    for (let i = 0; i < ClientTelemetry.BATCH; i++) telemetry.start(`s${i}`)!.end();
    await telemetry.flush();
    expect(exporter).toHaveBeenCalledTimes(2);
    expect(spansIn(exporter.mock.calls[1][0])).toHaveLength(ClientTelemetry.BATCH);
  });

  it("holds no more than it may, dropping the oldest", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<unknown>((resolve) => (release = () => resolve({})));
    const exporter = vi.fn((_r: OtlpTraceRequest) => gate);
    const { telemetry } = made(exporter);
    telemetry.configure({ enabled: true });

    // In one go, before the backend has taken a batch.
    for (let i = 0; i < ClientTelemetry.HELD_MAX + 10; i++) telemetry.start(`s${i}`)!.end();

    expect(telemetry.dropped).toBe(10);
    release();
    await telemetry.flush();
    const sent = exporter.mock.calls.length;
    expect(sent).toBeGreaterThan(0);
  });

  it("stops asking an igni that keeps refusing the spans", async () => {
    const exporter = vi.fn(async (_r: OtlpTraceRequest): Promise<unknown> => {
      throw new Error("unknown method telemetry_export");
    });
    const { telemetry, timers } = made(exporter);
    telemetry.configure({ enabled: true });

    for (let i = 0; i < ClientTelemetry.REFUSALS_MAX; i++) {
      telemetry.start("s")!.end();
      await telemetry.flush();
    }

    expect(telemetry.enabled).toBe(false);
    expect(timers.running.size).toBe(0);
    expect(telemetry.start("s")).toBeNull();
    expect(exporter).toHaveBeenCalledTimes(ClientTelemetry.REFUSALS_MAX);
  });

  it("drops what it holds, and stops its watchers and timer, when turned off", async () => {
    const watcher = { start: vi.fn(), stop: vi.fn() };
    const { telemetry, exporter, timers } = made(undefined, [watcher]);
    telemetry.configure({ enabled: true });
    expect(watcher.start).toHaveBeenCalledWith(telemetry);
    const late = telemetry.start("late")!;
    telemetry.start("held")!.end();

    telemetry.configure({ enabled: false });
    late.end();
    await telemetry.flush();

    expect(watcher.stop).toHaveBeenCalledTimes(1);
    expect(timers.running.size).toBe(0);
    expect(exporter).not.toHaveBeenCalled();
  });

  it("a span ends once, and changes nothing after", () => {
    const { telemetry, clock } = made();
    telemetry.configure({ enabled: true });
    const span = telemetry.start("s")!;

    clock.ms += 5;
    span.end();
    clock.ms += 5;
    span.set("late", 1).event("late").fail("late").end();

    expect(span.endMs).toBe(clock.ms - 5);
    expect(span.attributes).toEqual({});
    expect(span.events).toEqual([]);
  });
});
