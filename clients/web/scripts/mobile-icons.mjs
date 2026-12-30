#!/usr/bin/env node
/**
 * igni mobile's app icons, drawn from igni's app icon (public/igni-app-icon.svg,
 * the desktop app's icon: the in-app mark, src/assets/igni-icon.svg, has no eyes): `node scripts/mobile-icons.mjs`, again whenever
 * the mark changes. Writes into ../mobile:
 *
 * - iOS: one 1024 px square with no alpha channel (App Store Connect refuses
 *   one); iOS rounds the corners itself, so the tile is drawn square.
 * - Android: an adaptive icon. The orange is the background colour, the cat
 *   is the foreground layer (108 dp, the tile in its middle 72 dp, which is
 *   all a launcher shows and masks), and a monochrome layer of the cat with
 *   its eyes cut out for Android 13's themed icons. The legacy square and
 *   round PNGs are the tile as the desktop draws it, for anything that does
 *   not read adaptive icons.
 *
 * Chromium (Playwright's) rasterises the SVG, so nothing new is installed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, crc32 } from "node:zlib";
import { chromium } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, "..");
const mobile = join(web, "..", "mobile");
const ORANGE = "#EE6138";

const mark = readFileSync(join(web, "public/igni-app-icon.svg"), "utf8");
const TILE = `<rect width="64" height="64" rx="15" fill="${ORANGE}"/>`;
const CLIP = ` clip-path="url(#igni-tile)"`;
const SIZE = `width="64" height="64" viewBox="0 0 64 64"`;
for (const piece of [TILE, CLIP, SIZE]) {
  if (mark.split(piece).length !== 2) throw new Error(`igni-app-icon.svg changed shape: ${piece} is not there once`);
}

/** The mark with the tile `pad` units inside its edges and corners of `rx`. */
const tile = (rx, pad = 0) =>
  mark
    .replaceAll(`rx="15"`, `rx="${rx}"`)
    .replace(SIZE, `width="64" height="64" viewBox="${-pad} ${-pad} ${64 + 2 * pad} ${64 + 2 * pad}"`);
/** The cat alone, unclipped, on a 108 dp layer whose middle 72 dp is the tile. */
const cat = mark.replace(TILE, "").replace(CLIP, "").replace(SIZE, `width="96" height="96" viewBox="-16 -16 96 96"`);
/** A legacy icon keeps 2 dp of its 48 dp clear around the tile. */
const LEGACY_PAD = (64 * 2) / 44;

const browser = await chromium.launch();
const page = await browser.newPage();

/** RGBA pixels of `svg` drawn at `size`, over `fill` when given. */
async function draw(svg, size, fill = null) {
  const b64 = await page.evaluate(
    async ({ svg, size, fill }) => {
      const img = new Image();
      img.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fillRect(0, 0, size, size);
      }
      ctx.drawImage(img, 0, 0, size, size);
      const { data } = ctx.getImageData(0, 0, size, size);
      let s = "";
      for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
      return btoa(s);
    },
    { svg, size, fill },
  );
  return Buffer.from(b64, "base64");
}

/** A PNG of `rgba`, with its alpha channel or without. */
function png(size, rgba, alpha) {
  const ch = alpha ? 4 : 3;
  const raw = Buffer.alloc((size * ch + 1) * size);
  for (let y = 0; y < size; y++) {
    const row = y * (size * ch + 1);
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4;
      for (let c = 0; c < ch; c++) raw[row + 1 + x * ch + c] = rgba[from + c];
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Only the cat's white stays, as alpha: its eyes and the orange drop out. */
function monochrome(rgba) {
  const out = Buffer.alloc(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const white = Math.min(rgba[i], rgba[i + 1], rgba[i + 2]) / 255;
    out[i] = out[i + 1] = out[i + 2] = 255;
    out[i + 3] = Math.round(rgba[i + 3] * white);
  }
  return out;
}

const written = [];
const write = (path, bytes) => {
  writeFileSync(join(mobile, path), bytes);
  written.push(path);
};

write("ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png", png(1024, await draw(tile(0), 1024, ORANGE), false));

const res = "android/app/src/main/res";
for (const [density, scale] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
  const layer = Math.round(108 * scale);
  const legacy = Math.round(48 * scale);
  const fg = await draw(cat, layer);
  write(`${res}/mipmap-${density}/ic_launcher_foreground.png`, png(layer, fg, true));
  write(`${res}/mipmap-${density}/ic_launcher_monochrome.png`, png(layer, monochrome(fg), true));
  write(`${res}/mipmap-${density}/ic_launcher.png`, png(legacy, await draw(tile(15, LEGACY_PAD), legacy), true));
  write(`${res}/mipmap-${density}/ic_launcher_round.png`, png(legacy, await draw(tile(32, LEGACY_PAD), legacy), true));
}

await browser.close();
console.log(`Wrote ${written.length} icons into ${mobile}:\n  ${written.join("\n  ")}`);
