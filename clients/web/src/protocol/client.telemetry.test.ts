/**
 * The window's telemetry on the wire: off, the messages are as they were;
 * on, each run, RPC, command and approval is a span whose ``traceparent``
 * rides on the message that starts it, so the backend continues the trace.
 * What the person typed is never in a span.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];

  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }
  close(): void {}
  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }
  receive(msg: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  fail(code = 1006): void {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  get last(): Record<string, unknown> {
    return this.sent[this.sent.length - 1];
  }
}

type Client = import("./client").IgniClient;
let mod: typeof import("./client");
let win: Record<string, unknown>;

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  (globalThis as { WebSocket?: unknown }).WebSocket = FakeWebSocket;
  win = {
    location: { search: "" },
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  };
  (globalThis as { window?: unknown }).window = win;
  (globalThis as { document?: unknown }).document = { querySelector: () => null };
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  mod = await import("./client");
});

afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { WebSocket?: unknown }).WebSocket;
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { document?: unknown }).document;
  vi.restoreAllMocks();
});

function connected(): { client: Client; ws: FakeWebSocket } {
  const client = new mod.IgniClient("ws://test", "");
  client.connect();
  const ws = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
  ws.open();
  return { client, ws };
}

type Telemetry = import("../telemetry/clientTelemetry").ClientTelemetry;
type Request = import("../telemetry/otlpJson").OtlpTraceRequest;

async function traced(): Promise<{ client: Client; ws: FakeWebSocket; telemetry: Telemetry; sent: Request[] }> {
  const { ClientTelemetry } = await import("../telemetry/clientTelemetry");
  const { client, ws } = connected();
  const sent: Request[] = [];
  const telemetry = new ClientTelemetry({ "service.name": "igni-app" }, async (r) => sent.push(r), {
    timers: { setInterval: () => 1, clearInterval: () => undefined },
  });
  client.telemetry = telemetry;
  telemetry.configure({ enabled: true });
  return { client, ws, telemetry, sent };
}

function spans(sent: Request[]) {
  return sent.flatMap((r) => r.resourceSpans[0].scopeSpans[0].spans);
}

function attrs(span: ReturnType<typeof spans>[number]): Record<string, unknown> {
  return Object.fromEntries(span.attributes.map((a) => [a.key, Object.values(a.value)[0]]));
}

describe("telemetry off", () => {
  it("sends every message as it was, with no traceparent", async () => {
    const { client, ws } = connected();
    const pending = client.rpc("get_status");
    expect(ws.last).not.toHaveProperty("traceparent");
    ws.receive({ type: "rpc_response", id: ws.last.id, result: {} });
    await pending;
    void client.runMessage("hi", () => undefined);
    expect(ws.last).not.toHaveProperty("traceparent");
  });
});

describe("telemetry on", () => {
  it("makes an RPC a span whose traceparent the request carries", async () => {
    const { client, ws, telemetry, sent } = await traced();

    const pending = client.rpc("get_status");
    const request = ws.last;
    ws.receive({ type: "rpc_response", id: request.id, result: {} });
    await pending;
    await telemetry.flush();

    const [span] = spans(sent);
    expect(span.name).toBe("rpc get_status");
    expect(span.kind).toBe(3);
    expect(attrs(span)).toEqual({ "rpc.system": "igni", "rpc.method": "get_status" });
    expect(request.traceparent).toBe(`00-${span.traceId}-${span.spanId}-01`);
  });

  it("marks a refused RPC by its code and a timed-out one as a timeout", async () => {
    const { client, ws, telemetry, sent } = await traced();

    const refused = client.rpc("terminal_open");
    ws.receive({ type: "rpc_response", id: ws.last.id, error: "terminals are off for /home/me", code: "refused" });
    await expect(refused).rejects.toThrow();
    const slow = client.rpc("slow", {}, 1_000);
    vi.advanceTimersByTime(1_000);
    await expect(slow).rejects.toThrow();
    await telemetry.flush();

    const [first, second] = spans(sent);
    expect([first.status.code, attrs(first)["error.type"]]).toEqual([2, "refused"]);
    expect([second.status.code, attrs(second)["error.type"]]).toEqual([2, "timeout"]);
    expect(JSON.stringify(sent)).not.toContain("/home/me");
  });

  it("never times the batches it sends itself", async () => {
    const { client, ws, telemetry, sent } = await traced();

    void client.rpc("telemetry_export", { resourceSpans: [] });
    expect(ws.last).not.toHaveProperty("traceparent");
    await telemetry.flush();

    expect(spans(sent)).toEqual([]);
  });

  it("times a run from the message to its first event and its end", async () => {
    const { client, ws, telemetry, sent } = await traced();

    const run = client.runMessage("summarise the secret plan", () => undefined);
    const message = ws.last;
    ws.receive({ type: "content_delta", id: message.id, text: "The plan", is_thinking: false });
    ws.receive({ type: "content_delta", id: message.id, text: " is", is_thinking: false });
    ws.receive({ type: "stream_end", id: message.id });
    await run;
    await telemetry.flush();

    const [span] = spans(sent);
    expect(span.name).toBe("run");
    expect(message.traceparent).toBe(`00-${span.traceId}-${span.spanId}-01`);
    expect(span.events.map((e) => e.name)).toEqual(["first_event"]);
    expect(attrs(span)).toMatchObject({ "igni.frames": "2" });
    expect(attrs(span)).toHaveProperty("igni.time_to_first_event_ms");
    expect(JSON.stringify(sent)).not.toMatch(/secret|The plan/);
  });

  it("fails a run that ends with run_error, without its text", async () => {
    const { client, ws, telemetry, sent } = await traced();

    const run = client.runMessage("hi", () => undefined);
    const message = ws.last;
    ws.receive({ type: "content_delta", id: message.id, text: "Part", is_thinking: false });
    ws.receive({ type: "run_error", id: message.id, error: "429 Too Many Requests from https://llm.acme.internal" });
    ws.receive({ type: "stream_end", id: message.id });
    await run;
    await telemetry.flush();

    const [span] = spans(sent);
    expect([span.name, span.status.code, attrs(span)["error.type"]]).toEqual(["run", 2, "run_error"]);
    expect(JSON.stringify(sent)).not.toMatch(/429|Too Many|acme/);
  });

  it("fails a run that ends with an error frame", async () => {
    const { client, ws, telemetry, sent } = await traced();

    const run = client.runMessage("hi", () => undefined);
    const message = ws.last;
    ws.receive({ type: "error", id: message.id, text: "no model at /srv/models" });
    ws.receive({ type: "stream_end", id: message.id });
    await run;
    await telemetry.flush();

    const [span] = spans(sent);
    expect([span.status.code, attrs(span)["error.type"]]).toEqual([2, "error"]);
    expect(JSON.stringify(sent)).not.toContain("/srv/models");
  });

  it("names a command by its name and nothing typed after it", async () => {
    const { client, ws, telemetry, sent } = await traced();

    const done = client.handleCommand("/model private-finetune-acme");
    const command = ws.last;
    ws.receive({ type: "command_result", id: command.id, kind: "model", content: "ok" });
    await done;
    await telemetry.flush();

    const [span] = spans(sent);
    expect([span.name, attrs(span)]).toEqual(["command", { "igni.command": "/model" }]);
    expect(command.traceparent).toBe(`00-${span.traceId}-${span.spanId}-01`);
    expect(JSON.stringify(sent)).not.toContain("private-finetune-acme");
  });

  it("times an approval, counting its decisions", async () => {
    const { client, ws, telemetry, sent } = await traced();

    const resumed = client.resolveHitlBatch(
      [{ requirement_id: "r1", action: "confirm", choice: "once" }],
      () => undefined,
    );
    const batch = ws.last;
    ws.receive({ type: "stream_end", id: batch.id });
    await resumed;
    await telemetry.flush();

    const [span] = spans(sent);
    expect([span.name, attrs(span)["igni.approval.decisions"]]).toEqual(["approval", "1"]);
    expect(batch.traceparent).toBe(`00-${span.traceId}-${span.spanId}-01`);
  });

  it("reads a command's name from what was typed", () => {
    expect(mod.IgniClient.commandName("  /loop every 5m do x")).toBe("/loop");
    expect(mod.IgniClient.commandName("no slash")).toBe("other");
  });
});
