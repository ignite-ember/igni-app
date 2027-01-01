/**
 * The build's half of keeping igni mobile apart (vite.config.ts). Every
 * import of this folder goes through `index.ts` (`isolation.test.ts`);
 * in any build but the mobile one this plugin answers it with
 * `desktop.ts`, so none of the folder is in the bundle: not its
 * components, not its hooks, not `mobile.css`.
 *
 * Tests (mode `test`) keep the real entry, so the phone's own tests run
 * it; the shared components' tests still see the desktop, as
 * `isMobileApp()` is false there.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";

/** The mode `vite --mode mobile` and `vite build --mode mobile` run in. */
export const MOBILE_MODE = "mobile";

/** Whether a build in `mode` holds igni mobile. */
export function holdsMobile(mode: string): boolean {
  return mode === MOBILE_MODE || mode === "test";
}

/** The file an import of igni mobile's entry gets in `mode`. */
export function mobileEntryFor(mode: string, mobileDir: string): string {
  return resolve(mobileDir, holdsMobile(mode) ? "index.ts" : "desktop.ts");
}

/** Specifiers that can name the entry: `./mobile`, `../../mobile`,
 *  `…/mobile/index`, `…/mobile/index.ts`. */
const ENTRY_SPECIFIER = /(^|\/)mobile(\/index(\.ts)?)?$/;

export function mobileBuild(mode: string, mobileDir: string): Plugin {
  const entry = resolve(mobileDir, "index.ts");
  const stand = mobileEntryFor(mode, mobileDir);
  return {
    name: "igni-mobile-apart",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (holdsMobile(mode) || !ENTRY_SPECIFIER.test(source)) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return resolved && resolved.id.split("?")[0] === entry ? stand : null;
    },
  };
}

/** The id an app store and a URL scheme both take, as igni server's
 *  `MOBILE_APP_ID` checks it too. */
const APP_ID = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/;

/** igni mobile's app id from `clients/mobile/app.xcconfig`, the one file
 *  every build of the app reads it from; its sign-in comes back on it. */
export function readAppId(xcconfig: string): string {
  const id = /^IGNI_APP_ID\s*=\s*(\S+)/m.exec(readFileSync(xcconfig, "utf8"))?.[1] ?? "";
  if (!APP_ID.test(id)) {
    throw new Error(`${xcconfig}: IGNI_APP_ID "${id}" is not an app id, such as com.example.igni`);
  }
  return id;
}

/** A text size or a line height given in pixels, or by one of the
 *  `--text-*` steps, times the size the person picked (`--type`,
 *  textSize.ts). What is relative (em, %, a bare line height) already
 *  follows what it is relative to. */
export function scaledText(prop: string, value: string): string | null {
  // `--live-line` is the height of a live output's line (theme.css).
  if (!["font-size", "line-height", "--live-line"].includes(prop)) return null;
  if (value.includes("var(--type")) return null;
  if (!/^(-?[\d.]+px|var\(--text-[\w-]+\)|calc\([^)]*px[^)]*\))$/.test(value.trim())) return null;
  return `calc(${value.trim()} * var(--type, 1))`;
}

/** The mobile build's stylesheets, `theme.css` among them, with every text
 *  size following the phone's. A build step, so no rule has to say so and
 *  the desktop's and the web's stay as written. WebKit's own
 *  `text-size-adjust` would need none, but on iOS it scales an `em` twice
 *  and leaves the message box out. */
export const textFollowsPhone = {
  postcssPlugin: "igni-text-follows-phone",
  Declaration(decl: { prop: string; value: string }) {
    const scaled = scaledText(decl.prop, decl.value);
    if (scaled) decl.value = scaled;
  },
};
