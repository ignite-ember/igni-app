/**
 * One span the window records: what it did, when, and how it ended.
 *
 * The window's spans go to the organisation's own collector, through the
 * backend (``clientTelemetry.ts``), and carry names, ids, timings and
 * outcomes only: never a message, a file, a path or a URL. Each span's
 * ``traceparent`` (W3C Trace Context) goes to the backend with the
 * request it times, so the click and igni's own work are one trace.
 */

/** OTLP's span kinds, by their wire number. */
export const SpanKind = {
  INTERNAL: 1,
  SERVER: 2,
  CLIENT: 3,
} as const;

export type SpanKindValue = (typeof SpanKind)[keyof typeof SpanKind];

/** OTLP's status codes, by their wire number. */
export const SpanStatus = {
  UNSET: 0,
  OK: 1,
  ERROR: 2,
} as const;

export type SpanStatusValue = (typeof SpanStatus)[keyof typeof SpanStatus];

/** What an attribute may hold: names, counts, timings, flags. */
export type AttributeValue = string | number | boolean;

export type Attributes = Record<string, AttributeValue>;

/** Something that happened during a span, at a moment. */
export interface SpanEvent {
  readonly name: string;
  readonly timeMs: number;
  readonly attributes: Attributes;
}

/** Where the window reads the time: wall-clock milliseconds, sub-ms precise. */
export interface TelemetryClock {
  nowMs(): number;
}

export const performanceClock: TelemetryClock = {
  nowMs: () => performance.timeOrigin + performance.now(),
};

/** Random ids, as W3C Trace Context writes them: lower-case hex, never all zero. */
export class TraceIds {
  constructor(private readonly random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)) {}

  traceId(): string {
    return this.hex(16);
  }

  spanId(): string {
    return this.hex(8);
  }

  private hex(size: number): string {
    for (;;) {
      const bytes = this.random(new Uint8Array(size));
      const text = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      if (/[^0]/.test(text)) return text;
    }
  }
}

/** A span's parent: another span of this window's, or nothing (a new trace). */
export interface SpanParent {
  readonly traceId: string;
  readonly spanId: string;
}

export class ClientSpan {
  readonly events: SpanEvent[] = [];
  readonly attributes: Attributes;
  status: SpanStatusValue = SpanStatus.UNSET;
  endMs: number | null = null;

  constructor(
    readonly name: string,
    readonly kind: SpanKindValue,
    readonly traceId: string,
    readonly spanId: string,
    readonly parentSpanId: string | null,
    readonly startMs: number,
    attributes: Attributes,
    private readonly clock: TelemetryClock,
    private readonly onEnd: (span: ClientSpan) => void,
  ) {
    this.attributes = { ...attributes };
  }

  /** The W3C ``traceparent`` naming this span: what the backend continues. */
  traceparent(): string {
    return `00-${this.traceId}-${this.spanId}-01`;
  }

  /** This span as the parent of another. */
  get context(): SpanParent {
    return { traceId: this.traceId, spanId: this.spanId };
  }

  /** Milliseconds since it started. */
  elapsedMs(): number {
    return this.clock.nowMs() - this.startMs;
  }

  get ended(): boolean {
    return this.endMs !== null;
  }

  set(key: string, value: AttributeValue): this {
    if (!this.ended) this.attributes[key] = value;
    return this;
  }

  event(name: string, attributes: Attributes = {}, timeMs: number = this.clock.nowMs()): this {
    if (!this.ended) this.events.push({ name, timeMs, attributes: { ...attributes } });
    return this;
  }

  /** It failed: its ``error.type`` is a word, never the failure's own text. */
  fail(errorType: string): this {
    if (this.ended) return this;
    this.status = SpanStatus.ERROR;
    this.attributes["error.type"] = errorType;
    return this;
  }

  /** It is over; a second ``end`` changes nothing. */
  end(endMs: number = this.clock.nowMs()): void {
    if (this.ended) return;
    this.endMs = Math.max(endMs, this.startMs);
    this.onEnd(this);
  }
}
