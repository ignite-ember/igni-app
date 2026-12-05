import { describe, expect, it } from "vitest";

import { OtlpJson } from "./otlpJson";

describe("OtlpJson", () => {
  it("writes values the way OTLP/JSON types them", () => {
    expect(OtlpJson.attributes({ s: "x", i: 3, d: 1.5, b: true })).toEqual([
      { key: "s", value: { stringValue: "x" } },
      { key: "i", value: { intValue: "3" } },
      { key: "d", value: { doubleValue: 1.5 } },
      { key: "b", value: { boolValue: true } },
    ]);
  });

  it("writes wall-clock milliseconds as exact decimal nanoseconds", () => {
    expect(OtlpJson.nanos(1_700_000_000_123.456)).toBe("1700000000123456000");
    expect(OtlpJson.nanos(0)).toBe("0");
  });
});
