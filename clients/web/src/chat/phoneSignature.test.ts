import { describe, expect, it } from "vitest";

import { PhoneSignature } from "./phoneSignature";

describe("PhoneSignature", () => {
  it("is needed from the signing tier up, by the tier the request was raised with", () => {
    expect(PhoneSignature.needed({ tier: 2, signed_from_tier: 2 })).toBe(true);
    expect(PhoneSignature.needed({ tier: 3, signed_from_tier: 2 })).toBe(true);
    expect(PhoneSignature.needed({ tier: 1, signed_from_tier: 2 })).toBe(false);
  });

  it("is never needed where no tier needs a signature, or from an older backend", () => {
    expect(PhoneSignature.needed({ tier: 3, signed_from_tier: null })).toBe(false);
    expect(PhoneSignature.needed({ tier: 3 })).toBe(false);
    expect(PhoneSignature.needed({})).toBe(false);
  });

  it("reads a request with no tier as tier 1", () => {
    expect(PhoneSignature.needed({ signed_from_tier: 1 })).toBe(true);
    expect(PhoneSignature.needed({ signed_from_tier: 2 })).toBe(false);
  });
});
