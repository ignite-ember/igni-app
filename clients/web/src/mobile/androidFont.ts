/**
 * Android ships one monospace font, Droid Sans Mono (2009), and a
 * typewriter face, so its apps that show code bring their own. igni
 * mobile brings Roboto Mono, Google's monospace companion to Roboto (the
 * text Android draws igni in), for its commands, code, file names and
 * terminal on Android; `mobile.css` puts it first in `--font-mono` there.
 * iOS has SF Mono and never loads it. Latin only (32 KB, OFL: see
 * `fonts/RobotoMono-OFL.txt`); any other character is the system's.
 */

import fontUrl from "./fonts/roboto-mono-latin-wght-normal.woff2?url";

export const ANDROID_MONO = "Roboto Mono";

/** The characters the file holds (Fontsource's latin subset). */
const LATIN =
  "U+0D, U+20-7E, U+A0-FF, U+131, U+152-153, U+2BC, U+2C6, U+2DA, U+2DC, U+300-301, U+303, U+309, U+323, " +
  "U+2002, U+2009, U+200B, U+2013-2014, U+2018-201A, U+201C-201E, U+2022, U+2026, U+2032-2033, U+2039-203A, " +
  "U+2044, U+20AC, U+2122, U+2212, U+2215, U+FEFF, U+FFFD";

/** Add Roboto Mono to the page's fonts; a page that can't keeps the system's. */
export function loadAndroidMono(doc: Document = document): void {
  const Face = doc.defaultView?.FontFace;
  if (!Face || !doc.fonts) return;
  const face = new Face(ANDROID_MONO, `url(${fontUrl}) format("woff2")`, {
    weight: "100 700",
    style: "normal",
    display: "swap",
    unicodeRange: LATIN,
  });
  doc.fonts.add(face);
  // From the app's own files: it is there at once, or not at all.
  face.load().catch(() => undefined);
}
