/**
 * The window's telemetry, to the organisation's own OpenTelemetry collector.
 *
 * Off unless the organisation turned it on. igni's managed setting
 * ``telemetry.otlp`` names the collector, and the backend says so in its
 * status (``telemetry.enabled``); the window has no setting of its own and
 * no address of its own. While it is off nothing is held, no timer runs
 * and no listener is attached: ``start`` answers ``null``.
 *
 * While it is on, the window times what a person waits for — a run from
 * the message to its first event and its end, each RPC, a command, an
 * approval, the page's load, the desktop shell starting its backend — and
 * records an uncaught error by its type and place. Each request it times
 * carries the span's ``traceparent`` to the backend, which continues the
 * trace through igni and igni server. The spans go to the backend in
 * batches (``telemetry_export``, OTLP/JSON), and the backend exports them
 * with its own pipeline to the collector it was given: the window never
 * reaches a collector, holds no collector credential, and needs nothing a
 * desktop's content security policy or an air-gapped network refuses.
 *
 * Nothing a person wrote or read is recorded: no message, prompt, file,
 * path, URL or error text. Names, ids, durations and outcomes only.
 */

import {
  ClientSpan,
  SpanKind,
  TraceIds,
  performanceClock,
  type Attributes,
  type SpanKindValue,
  type SpanParent,
  type TelemetryClock,
} from "./clientSpan";
import { OtlpJson, type OtlpTraceRequest } from "./otlpJson";

/** What the backend says about the organisation's telemetry (``status.telemetry``). */
export interface TelemetrySettings {
  /** Whether a collector is named and may be reached: the window's spans go to it. */
  enabled: boolean;
}

/** Hands one batch to the backend, which exports it. */
export type TelemetryExport = (request: OtlpTraceRequest) => Promise<unknown>;

/** Where the window's timers run; a test passes its own. */
export interface TelemetryTimers {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const browserTimers: TelemetryTimers = {
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (handle) => window.clearInterval(handle as number),
};

/** Something the telemetry starts while it is on, and stops when it goes off. */
export interface TelemetryWatcher {
  start(telemetry: ClientTelemetry): void;
  stop(): void;
}

export interface ClientTelemetryOptions {
  clock?: TelemetryClock;
  ids?: TraceIds;
  timers?: TelemetryTimers;
  /** Started when the telemetry goes on (the page's load, uncaught errors, the desktop shell). */
  watchers?: TelemetryWatcher[];
}

export class ClientTelemetry {
  /** How often what is held is handed to the backend. */
  static readonly FLUSH_MS = 5_000;
  /** A batch this large goes at once, without waiting for the timer. */
  static readonly BATCH = 64;
  /** The most held at a time; past it the oldest are dropped. */
  static readonly HELD_MAX = 512;
  /** Exports refused in a row before the window stops trying (an igni without ``telemetry_export``). */
  static readonly REFUSALS_MAX = 3;
  /** The RPC the batches go out on. It is never timed itself. */
  static readonly EXPORT_METHOD = "telemetry_export";

  private readonly clock: TelemetryClock;
  private readonly ids: TraceIds;
  private readonly timers: TelemetryTimers;
  private readonly watchers: TelemetryWatcher[];
  private on = false;
  private held: ClientSpan[] = [];
  private timer: unknown = null;
  private refusals = 0;
  private sending: Promise<void> = Promise.resolve();
  /** Spans dropped because too many were held or the backend refused them. */
  dropped = 0;

  constructor(
    private readonly resource: Attributes,
    private readonly exporter: TelemetryExport,
    options: ClientTelemetryOptions = {},
  ) {
    this.clock = options.clock ?? performanceClock;
    this.ids = options.ids ?? new TraceIds();
    this.timers = options.timers ?? browserTimers;
    this.watchers = options.watchers ?? [];
  }

  get enabled(): boolean {
    return this.on;
  }

  /** Follow what the backend says: on starts recording, off drops everything held. */
  configure(settings: TelemetrySettings | null | undefined): void {
    const wanted = settings?.enabled === true;
    if (wanted === this.on) return;
    this.on = wanted;
    if (wanted) {
      this.refusals = 0;
      this.timer = this.timers.setInterval(() => void this.flush(), ClientTelemetry.FLUSH_MS);
      for (const watcher of this.watchers) watcher.start(this);
      return;
    }
    for (const watcher of this.watchers) watcher.stop();
    if (this.timer !== null) this.timers.clearInterval(this.timer);
    this.timer = null;
    this.held = [];
  }

  /** A span, started now (or at ``startMs``); ``null`` while the telemetry is off. */
  start(
    name: string,
    kind: SpanKindValue = SpanKind.INTERNAL,
    attributes: Attributes = {},
    options: { parent?: SpanParent; startMs?: number } = {},
  ): ClientSpan | null {
    if (!this.on) return null;
    const parent = options.parent;
    return new ClientSpan(
      name,
      kind,
      parent?.traceId ?? this.ids.traceId(),
      this.ids.spanId(),
      parent?.spanId ?? null,
      options.startMs ?? this.clock.nowMs(),
      attributes,
      this.clock,
      (span) => this.hold(span),
    );
  }

  /** Hand everything held to the backend now. Resolves when it has answered. */
  flush(): Promise<void> {
    this.sending = this.sending.then(() => this.send());
    return this.sending;
  }

  /** Stop: what is held is dropped, the watchers and the timer stopped. */
  dispose(): void {
    this.configure({ enabled: false });
  }

  private hold(span: ClientSpan): void {
    if (!this.on) return;
    this.held.push(span);
    const over = this.held.length - ClientTelemetry.HELD_MAX;
    if (over > 0) {
      this.held.splice(0, over);
      this.dropped += over;
    }
    if (this.held.length >= ClientTelemetry.BATCH) void this.flush();
  }

  private async send(): Promise<void> {
    while (this.on && this.held.length > 0) {
      const batch = this.held.splice(0, ClientTelemetry.BATCH);
      try {
        await this.exporter(OtlpJson.request(this.resource, batch));
        this.refusals = 0;
      } catch {
        this.dropped += batch.length;
        this.refusals += 1;
        if (this.refusals >= ClientTelemetry.REFUSALS_MAX) {
          // This igni does not take the window's spans; asking every five
          // seconds would only add traffic. A new status that turns the
          // telemetry off and on again tries afresh.
          this.configure({ enabled: false });
        }
        return;
      }
    }
  }
}
