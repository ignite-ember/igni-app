import { describe, expect, it } from "vitest";

import { phonePlatform } from "./mobileApp";

const browser = (userAgent: string) => ({ navigator: { userAgent } }) as unknown as Window;
const native = (platform: string) =>
  ({
    navigator: { userAgent: "Mozilla/5.0" },
    Capacitor: { isNativePlatform: () => true, getPlatform: () => platform },
  }) as unknown as Window;

describe("phonePlatform", () => {
  it("is the native app's own platform", () => {
    expect(phonePlatform(native("android"))).toBe("android");
    expect(phonePlatform(native("ios"))).toBe("ios");
  });

  it("in a browser, reads the user agent, and is iOS when it can't tell", () => {
    expect(phonePlatform(browser("Mozilla/5.0 (Linux; Android 14; Pixel 7) Chrome/131.0"))).toBe("android");
    expect(phonePlatform(browser("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"))).toBe("ios");
    expect(phonePlatform(browser("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"))).toBe("ios");
  });
});
