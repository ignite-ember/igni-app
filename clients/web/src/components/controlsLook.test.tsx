// @vitest-environment jsdom
/**
 * The stylesheet's own rules for the four controls this lane owns: the
 * footer's update, the scroll-to-latest button, the code block's copy
 * and expand, and the watcher's chip.
 *
 * Contracts worth pinning:
 *   • The update is the v1.0.7 orange pill.
 *   • Scroll to latest is the v1.0.7 36px floating circle: surface,
 *     border and shadow.
 *   • A code block's copy and expand are the v1.0.7 framed buttons,
 *     always visible.
 *   • A running process is a good state, so the watcher's dot wears the
 *     semantic green.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as path from "node:path";

const CSS = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "../theme.css"),
  "utf8",
);

/** The body of the rule whose selector list names `selector`, verbatim. */
function rule(selector: string): string | undefined {
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of CSS.matchAll(re)) {
    const selectors = m[1]
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .trim()
      .split(",")
      .map((s) => s.trim());
    if (selectors.includes(selector)) return m[2];
  }
  return undefined;
}

describe("the footer's update", () => {
  it("is the v1.0.7 orange pill", () => {
    const body = rule(".brand-update")!;
    expect(body).toMatch(/color:\s*var\(--accent-orange-text/);
    expect(body).toMatch(/background:\s*color-mix\(in srgb, var\(--igni-orange(?:,\s*[^)]*)?\) 14%, transparent\)/);
    expect(body).toMatch(/border:\s*1px solid color-mix\(in srgb, var\(--igni-orange(?:,\s*[^)]*)?\) 50%, transparent\)/);
    expect(body).toMatch(/border-radius:\s*var\(--radius-pill\)/);
  });
});

describe("the scroll-to-latest button", () => {
  it("is the v1.0.7 36px circle with a surface, a border and a shadow", () => {
    const body = rule(".scroll-to-bottom")!;
    expect(body).toMatch(/width:\s*36px/);
    expect(body).toMatch(/height:\s*36px/);
    expect(body).toMatch(/border-radius:\s*var\(--radius-circle\)/);
    expect(body).toMatch(/border:\s*1px solid var\(--border(?:,\s*[^)]*)?\)/);
    expect(body).toMatch(/background:\s*var\(--bg-surface(?:,\s*[^)]*)?\)/);
    expect(body).toMatch(/box-shadow:\s*0 4px 14px/);
  });

  it("keeps the anchoring, and sits above the chat's own layers", () => {
    const body = rule(".scroll-to-bottom")!;
    expect(body).toMatch(/position:\s*absolute/);
    expect(body).toMatch(/bottom:\s*16px/);
    expect(body).toMatch(/left:\s*50%/);
    expect(body).toMatch(/transform:\s*translateX\(-50%\)/);
    const z = Number(body.match(/z-index:\s*(\d+)/)?.[1] ?? 0);
    expect(z).toBeGreaterThanOrEqual(30);
  });

  it("lifts a pixel and turns orange on hover, as in v1.0.7", () => {
    const body = rule(".scroll-to-bottom:hover")!;
    expect(body).toMatch(/translateY\(-1px\)/);
    expect(body).toMatch(/accent-orange-text/);
  });
});

describe("a code block's controls", () => {
  const own = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "markdown", "CodeBlock.css"), "utf8");

  it("frames copy and expand on the code's inset surface", () => {
    const body = own.match(/\.code-block-wrap \.button\.code-block-copy,\s*\.code-block-wrap \.button\.code-block-toggle\s*\{([^}]*)\}/)![1];
    expect(body).toMatch(/position:\s*absolute/);
    expect(body).toMatch(/border:\s*1px solid var\(--border-soft(?:,\s*[^)]*)?\)/);
    expect(body).toMatch(/background:\s*var\(--bg-inset(?:,\s*[^)]*)?\)/);
  });

  it("never hides them until hover", () => {
    expect(own).not.toMatch(/opacity:\s*0;/);
    expect(own).not.toMatch(/:hover \.code-block-tools/);
  });

  it("puts copy top-right and expand top-left, with a strip for the chevron", () => {
    expect(own).toMatch(/\.code-block-copy\s*\{[^}]*right:\s*8px/);
    expect(own).toMatch(/\.code-block-toggle\s*\{[^}]*left:\s*8px/);
    expect(own).toMatch(/:has\(\.code-block-toggle\) pre\s*\{[^}]*padding-top:\s*38px/);
  });
});

describe("the watcher's chip", () => {
  it("has no count badge: the count is plain text, as in v1.0.7", () => {
    expect(rule(".chip-status-count")).toBeUndefined();
  });

  it("wears the semantic green for a running process", () => {
    const body = rule(".chip-watcher-dot")!;
    expect(body).toMatch(/background:\s*var\(--success(?:,\s*[^)]*)?\)/);
    expect(body).not.toMatch(/#34c759/);
    expect(body).toMatch(/color-mix\(in srgb, var\(--success(?:,\s*[^)]*)?\) 25%, transparent\)/);
    expect(body).toMatch(/animation:\s*pulse-dot/);
  });
});
