#!/usr/bin/env node
/**
 * A built desktop or web bundle holds none of igni mobile (src/mobile):
 * `node scripts/check-desktop-bundle.mjs [dist]`, after `npm run build`.
 * src/mobile/build.ts swaps the folder for an empty stand-in in every build
 * but the mobile one; this looks in the output for what only the folder's
 * real files carry, so a hole in that swap fails here rather than shipping.
 * Run on `dist-mobile` it finds them all, which is how to see it works.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/** Strings only igni mobile's own files have: its stylesheet's key, the
 *  mark it puts on its stylesheet, its tab bar's class, its Capacitor
 *  check. */
const MARKS = [/data-app=["']?mobile/, /igniMobile/, /phone-tabbar/, /isNativePlatform/];

const dir = path.resolve(process.argv[2] ?? "dist");

function files(d) {
  return readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)],
  );
}

const found = files(dir)
  .filter((f) => /\.(js|mjs|css|html)$/.test(f))
  .flatMap((f) => {
    const text = readFileSync(f, "utf8");
    return MARKS.filter((m) => m.test(text)).map((m) => `${path.relative(dir, f)}: ${m}`);
  });

if (found.length) {
  console.error(`igni mobile is in ${dir}:\n  ${found.join("\n  ")}`);
  process.exit(1);
}
console.log(`${dir} holds none of igni mobile.`);
