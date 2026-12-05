/**
 * The window's spans as OTLP/JSON: an ``ExportTraceServiceRequest``, the
 * standard shape every collector reads, written the way the OTLP
 * specification's JSON encoding writes it (lower-camel keys, hex ids,
 * nanosecond times as decimal strings, enums as numbers).
 *
 * The backend forwards it to the organisation's collector with its own
 * exporter; the window never reaches the collector itself.
 */

import type { AttributeValue, Attributes, ClientSpan } from "./clientSpan";

export interface OtlpAnyValue {
  stringValue?: string;
  boolValue?: boolean;
  intValue?: string;
  doubleValue?: number;
}

export interface OtlpKeyValue {
  key: string;
  value: OtlpAnyValue;
}

export interface OtlpSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: OtlpKeyValue[];
  events: { timeUnixNano: string; name: string; attributes: OtlpKeyValue[] }[];
  status: { code: number };
}

export interface OtlpTraceRequest {
  resourceSpans: {
    resource: { attributes: OtlpKeyValue[] };
    scopeSpans: { scope: { name: string }; spans: OtlpSpan[] }[];
  }[];
}

/** The instrumentation scope every span of the window's is under. */
export const SCOPE = "igni-app";

export class OtlpJson {
  static request(resource: Attributes, spans: readonly ClientSpan[]): OtlpTraceRequest {
    return {
      resourceSpans: [
        {
          resource: { attributes: OtlpJson.attributes(resource) },
          scopeSpans: [{ scope: { name: SCOPE }, spans: spans.map(OtlpJson.span) }],
        },
      ],
    };
  }

  static span(span: ClientSpan): OtlpSpan {
    return {
      traceId: span.traceId,
      spanId: span.spanId,
      ...(span.parentSpanId ? { parentSpanId: span.parentSpanId } : {}),
      name: span.name,
      kind: span.kind,
      startTimeUnixNano: OtlpJson.nanos(span.startMs),
      endTimeUnixNano: OtlpJson.nanos(span.endMs ?? span.startMs),
      attributes: OtlpJson.attributes(span.attributes),
      events: span.events.map((e) => ({
        timeUnixNano: OtlpJson.nanos(e.timeMs),
        name: e.name,
        attributes: OtlpJson.attributes(e.attributes),
      })),
      status: { code: span.status },
    };
  }

  static attributes(attributes: Attributes): OtlpKeyValue[] {
    return Object.entries(attributes).map(([key, value]) => ({ key, value: OtlpJson.value(value) }));
  }

  static value(value: AttributeValue): OtlpAnyValue {
    if (typeof value === "boolean") return { boolValue: value };
    if (typeof value === "number") {
      return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
    }
    return { stringValue: value };
  }

  /** Wall-clock milliseconds as OTLP's decimal nanoseconds, exact to the microsecond. */
  static nanos(ms: number): string {
    return (BigInt(Math.round(ms * 1000)) * 1000n).toString();
  }
}
