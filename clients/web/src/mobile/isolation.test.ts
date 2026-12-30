// @vitest-environment jsdom
/**
 * igni mobile stays apart from the desktop and the web (index.ts,
 * desktop.ts, build.ts). These hold the three things that make it so:
 * shared code reaches this folder through its entry alone, the build gives
 * every build but the mobile one an empty stand-in for that entry, and the
 * stand-in answers to every name with nothing. With those, no change in
 * this folder, its stylesheet included, can reach a desktop or web build.
 * `scripts/check-desktop-bundle.mjs` checks a built bundle the same way.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { holdsMobile, mobileBuild, mobileEntryFor } from "./build";
import * as stand from "./desktop";
import * as entry from "./index";

const MOBILE = path.resolve(import.meta.dirname);
const SRC = path.resolve(MOBILE, "..");
const ENTRY = path.join(MOBILE, "index.ts");

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? files(full) : [full];
  });
}

/** Every file of the app's own outside this folder. */
const SHARED = files(SRC).filter((f) => !f.startsWith(MOBILE + path.sep));

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;

/** Where a relative specifier in `file` points, as a path. */
function target(file: string, spec: string): string {
  return path.resolve(path.dirname(file), spec);
}

/** The imports in shared code that reach into this folder past its entry. */
function pastTheEntry(sources: { file: string; text: string }[]): string[] {
  return sources.flatMap(({ file, text }) =>
    [...text.matchAll(SPECIFIER)]
      .map((m) => m[1])
      .filter((spec) => spec.startsWith("."))
      .filter((spec) => {
        const to = target(file, spec).replace(/\?.*$/, "");
        const inside = to === MOBILE || to.startsWith(MOBILE + path.sep);
        const isEntry = to === MOBILE || to === ENTRY || to === ENTRY.replace(/\.ts$/, "");
        return inside && !isEntry;
      })
      .map((spec) => `${path.relative(SRC, file).replaceAll(path.sep, "/")}: ${spec}`),
  );
}

const read = (f: string) => readFileSync(f, "utf8");
const CODE = SHARED.filter((f) => /\.(ts|tsx)$/.test(f)).map((file) => ({ file, text: read(file) }));
const CSS = SHARED.filter((f) => f.endsWith(".css")).map((file) => ({ file, text: read(file) }));

describe("shared code reaches igni mobile through its entry alone", () => {
  it("imports nothing in src/mobile but index.ts", () => {
    expect(CODE.length).toBeGreaterThan(100);
    expect(pastTheEntry(CODE)).toEqual([]);
  });

  it("catches an import past the entry", () => {
    const file = path.join(SRC, "components", "Rogue.tsx");
    const rogue = [
      { file, text: 'import { usePhoneLayout } from "../mobile";\nimport { IosList } from "../mobile/Ios";' },
      { file, text: 'import "../mobile/mobile.css";' },
    ];
    expect(pastTheEntry(rogue)).toEqual(["components/Rogue.tsx: ../mobile/Ios", "components/Rogue.tsx: ../mobile/mobile.css"]);
  });

  it("keys off nothing of igni mobile's: not its document mark, not Capacitor", () => {
    const keyed = [...CODE, ...CSS]
      .filter(({ text }) => /data-app|dataset\.app|isNativePlatform|@capacitor\//.test(text))
      .map(({ file }) => path.relative(SRC, file));
    expect(keyed).toEqual([]);
  });
});

describe("every build but the mobile one has the stand-in", () => {
  const dir = MOBILE;

  it("swaps the entry for desktop.ts outside the mobile build", () => {
    for (const mode of ["production", "development", "desktop"]) {
      expect(holdsMobile(mode)).toBe(false);
      expect(mobileEntryFor(mode, dir)).toBe(path.join(dir, "desktop.ts"));
    }
    expect(mobileEntryFor("mobile", dir)).toBe(ENTRY);
  });

  /** What the plugin answers for `spec`, imported from `importer`. */
  async function answer(mode: string, spec: string, importer: string): Promise<unknown> {
    const plugin = mobileBuild(mode, dir);
    const hook = plugin.resolveId as (this: unknown, ...args: unknown[]) => Promise<unknown>;
    const context = {
      // How Vite itself would resolve a directory or a bare file.
      resolve: async (s: string, from: string) => {
        const to = target(from, s);
        return { id: to === dir ? ENTRY : to.endsWith(".ts") ? to : `${to}.ts` };
      },
    };
    return hook.call(context, spec, importer, {});
  }

  it("answers an import of the entry with the stand-in in a desktop or web build", async () => {
    const app = path.join(SRC, "App.tsx");
    const deep = path.join(SRC, "components", "panels", "PanelSearch.tsx");
    for (const mode of ["production", "development"]) {
      expect(await answer(mode, "./mobile", app)).toBe(path.join(dir, "desktop.ts"));
      expect(await answer(mode, "../../mobile", deep)).toBe(path.join(dir, "desktop.ts"));
      expect(await answer(mode, "./mobile/index", app)).toBe(path.join(dir, "desktop.ts"));
    }
  });

  it("leaves the mobile build, and everything else, alone", async () => {
    const app = path.join(SRC, "App.tsx");
    expect(await answer("mobile", "./mobile", app)).toBeNull();
    expect(await answer("production", "./lib/host", app)).toBeNull();
  });
});

describe("the stand-in answers to every name with nothing", () => {
  it("has each name the entry has, and no other", () => {
    expect(Object.keys(stand).sort()).toEqual(Object.keys(entry).sort());
  });

  it("is never the phone, and boots nothing", () => {
    expect(stand.isMobileApp()).toBe(false);
    expect(stand.usePhoneLayout()).toBe(false);
    stand.bootMobile();
    expect(document.documentElement.dataset.app).toBeUndefined();
    expect(document.querySelector("style[data-igni-mobile]")).toBeNull();
  });

  it("draws nothing and does nothing", () => {
    for (const [name, value] of Object.entries(stand)) {
      expect(typeof value, name).toBe("function");
      expect((value as (...a: unknown[]) => unknown)({}), name).toBeFalsy();
    }
  });
});

describe("mobile.css could style nothing else even if it were loaded", () => {
  const css = read(path.join(MOBILE, "mobile.css"));

  /** Every selector of a style rule, outside @keyframes. */
  function selectors(text: string): string[] {
    const flat = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
    return [...flat.matchAll(/([^{};]+)\{/g)]
      .map((m) => m[1].trim())
      .filter((s) => s && !s.startsWith("@"))
      .flatMap((s) => topLevel(s));
  }

  /** A selector list split at its own commas, not those in `:is(…)`. */
  function topLevel(list: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let from = 0;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c === "(" || c === "[") depth++;
      else if (c === ")" || c === "]") depth--;
      else if (c === "," && depth === 0) {
        out.push(list.slice(from, i).trim());
        from = i + 1;
      }
    }
    out.push(list.slice(from).trim());
    return out;
  }

  it("keys every rule to :root[data-app=\"mobile\"]", () => {
    const all = selectors(css);
    expect(all.length).toBeGreaterThan(200);
    // The `:root` a rule starts at carries the mark, with whatever else
    // it is keyed to beside it (`:root[data-theme="light"][data-app=…]`).
    const keyed = (sel: string) => (/^:root(?:\[[^\]]*\])*/.exec(sel)?.[0] ?? "").includes('[data-app="mobile"]');
    expect(all.filter((sel) => !keyed(sel))).toEqual([]);
  });
});
