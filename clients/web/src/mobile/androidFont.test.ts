// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { ANDROID_MONO, loadAndroidMono } from "./androidFont";

describe("loadAndroidMono", () => {
  it("adds Roboto Mono, Latin only, to the page's fonts and loads it", () => {
    const added: { family: string; source: string; descriptors: FontFaceDescriptors }[] = [];
    const load = vi.fn(() => Promise.resolve());
    class Face {
      constructor(
        readonly family: string,
        readonly source: string,
        readonly descriptors: FontFaceDescriptors,
      ) {}
      load = load;
    }
    const fonts = { add: (f: Face) => added.push(f) };
    const doc = { defaultView: { FontFace: Face }, fonts } as unknown as Document;

    loadAndroidMono(doc);

    expect(added).toHaveLength(1);
    expect(added[0].family).toBe(ANDROID_MONO);
    expect(added[0].source).toMatch(/roboto-mono-latin-wght-normal.*\.woff2/);
    expect(added[0].descriptors.unicodeRange).toMatch(/^U\+0D, U\+20-7E/);
    expect(load).toHaveBeenCalled();
  });

  it("leaves a page with no font loading to the system's monospace", () => {
    const doc = { defaultView: {}, fonts: undefined } as unknown as Document;
    expect(() => loadAndroidMono(doc)).not.toThrow();
  });
});
