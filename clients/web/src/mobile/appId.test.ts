import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { readAppId } from "./build";
import { CALLBACK_SCHEME, isOwnBuild, REDIRECT_URI } from "./signIn";

/** clients/mobile, whose `app.xcconfig` alone names the app. */
const SHELL = path.resolve(import.meta.dirname, "../../../mobile");
const XCCONFIG = path.join(SHELL, "app.xcconfig");

const written = (text: string) => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "igni-app-id-")), "app.xcconfig");
  writeFileSync(file, text);
  return file;
};

describe("igni mobile's app id", () => {
  it("is igni's own until an organization changes it", () => {
    expect(readAppId(XCCONFIG)).toBe("sh.igni.mobile");
  });

  it("is where the sign-in comes back", () => {
    expect(CALLBACK_SCHEME).toBe(readAppId(XCCONFIG));
    expect(REDIRECT_URI).toBe(`${readAppId(XCCONFIG)}:/auth/callback`);
  });

  it("says whether an organization built the app, which alone can be pushed to", () => {
    expect(isOwnBuild("sh.igni.mobile")).toBe(false);
    expect(isOwnBuild("com.example.igni")).toBe(true);
    expect(isOwnBuild()).toBe(false);
  });

  it("is read past comments and other settings", () => {
    expect(readAppId(written("// IGNI_APP_ID = no.not.this\nDEVELOPMENT_TEAM = A\nIGNI_APP_ID = com.example.igni\n"))).toBe(
      "com.example.igni",
    );
  });

  it("refuses an id a store or a URL scheme would not take", () => {
    for (const id of ["", "igni", "Com.Example.igni", "com.example.my-igni", "com.example."]) {
      expect(() => readAppId(written(`IGNI_APP_ID = ${id}\n`))).toThrow("IGNI_APP_ID");
    }
  });

  it("is written nowhere else the native builds take an id from", () => {
    const files = [
      "capacitor.config.ts",
      "android/app/build.gradle",
      "android/app/src/main/AndroidManifest.xml",
      "android/app/src/main/res/values/strings.xml",
      "ios/App/App.xcodeproj/project.pbxproj",
      ...["App/App", "IgniWidgets/IgniWidgets", "IgniNotifications/IgniNotifications"].map((f) => `ios/App/${f}.entitlements`),
      ...["App", "IgniWidgets", "IgniNotifications"].map((f) => `ios/App/${f}/Info.plist`),
    ];
    const naming = files.filter((file) =>
      readFileSync(path.join(SHELL, file), "utf8")
        // The Java package's name, which is not the app's id.
        .replace('namespace = "sh.igni.mobile"', "")
        .includes("sh.igni.mobile"),
    );
    expect(naming).toEqual([]);
  });
});
