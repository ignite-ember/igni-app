import { describe, expect, it } from "vitest";

import { fileSize, quickLooks } from "./quickLook";

/** A window inside the Capacitor shell on `platform`. */
function at(platform: string, native = true): Window {
  return { Capacitor: { isNativePlatform: () => native, getPlatform: () => platform } } as unknown as Window;
}

describe("quickLooks", () => {
  it("sends what the web view cannot show to Quick Look in the iOS app", () => {
    for (const name of ["report.pdf", "Q3.DOCX", "deck.key", "IMG_0001.HEIC", "clip.mov", "memo.m4a", "a/b/scan.tiff"]) {
      expect(quickLooks(name, at("ios"))).toBe(true);
    }
  });

  it("keeps images, markdown and text in the app's own viewer", () => {
    for (const name of ["cat.png", "logo.svg", "notes.md", "data.csv", "main.ts", "Makefile", "archive.zip"]) {
      expect(quickLooks(name, at("ios"))).toBe(false);
    }
  });

  it("is iOS only", () => {
    expect(quickLooks("report.pdf", at("android"))).toBe(false);
    expect(quickLooks("report.pdf", at("web", false))).toBe(false);
    expect(quickLooks("report.pdf", {} as Window)).toBe(false);
  });
});

describe("fileSize", () => {
  it("writes sizes as the Files app does", () => {
    expect(fileSize(980)).toBe("980 bytes");
    expect(fileSize(11_861)).toBe("12 KB");
    expect(fileSize(5_792_774)).toBe("5.8 MB");
    expect(fileSize(12_400_000)).toBe("12 MB");
  });
});
