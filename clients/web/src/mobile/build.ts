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
