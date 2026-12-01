// @vitest-environment jsdom
/**
 * The stylesheet's own rules for the four controls this lane owns: the
 * footer's update, the scroll-to-latest button, the code block's copy
 * and expand, and the watcher's chip.
 *
 * Contracts worth pinning:
 *   • The accent hue is a brand colour, not a state: no control wears
 *     it to say something is waiting.
 *   • The kit's icon button is a bare glyph: no border, no shadow, no
 *     gradient badge.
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

/** Every rule whose selector list names `selector`, as [selectors, body]. */
function rulesFor(selector: string): [string, string][] {
  const out: [string, string][] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of CSS.matchAll(re)) {
    const selectors = m[1]
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .trim()
      .split(",")
      .map((s) => s.trim());
    if (selectors.some((s) => s.split(/\s+/).pop() === selector)) out.push([selectors.join(", "), m[2]]);
  }
  return out;
}

describe("the footer's update", () => {
  it("wears no accent: the orange is gone from the pill", () => {
    const body = rule(".brand-update")!;
    expect(body).not.toMatch(/igni-orange/);
    expect(body).not.toMatch(/accent-orange/);
    expect(body).toMatch(/color:\s*var\(--fg-muted(?:,\s*[^)]*)?\)/);
    expect(body).toMatch(/border:\s*1px solid var\(--border-soft(?:,\s*[^)]*)?\)/);
  });

  it("keeps the row in the app's face, and collapses it when it is empty", () => {
    expect(rule(".statusline")).toMatch(/font-family:\s*var\(--font-ui\)/);
    expect(rule(".statusline")).not.toMatch(/font-family:\s*var\(--font-mono\)/);
    const empty = rule(".statusline:empty")!;
    expect(empty).toMatch(/display:\s*none/);
  });
});

describe("the scroll-to-latest button", () => {
  it("is a bare glyph: no border, no shadow, no surface", () => {
    const body = rule(".scroll-to-bottom")!;
    expect(body).not.toMatch(/border/);
    expect(body).not.toMatch(/box-shadow/);
    expect(body).not.toMatch(/background/);
    expect(body).not.toMatch(/accent-orange/);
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

  it("has no hover of its own, and in particular no nudge", () => {
    expect(rulesFor(".scroll-to-bottom").length).toBe(1);
    expect(CSS).not.toMatch(/\.scroll-to-bottom:hover/);
    expect(rule(".scroll-to-bottom")).not.toMatch(/translateY/);
  });
});

describe("a code block's controls", () => {
  it("has no boxed copy button and no boxed chevron left", () => {
    expect(rule(".code-block-copy")).toBeUndefined();
    expect(rule(".code-block-toggle")).toBeUndefined();
    expect(CSS).not.toMatch(/\.code-block-copy/);
    expect(CSS).not.toMatch(/\.code-block-toggle/);
  });

  it("keeps no strip of the code's padding back for the controls", () => {
    expect(CSS).not.toMatch(/\.code-block-wrap:has/);
    expect(CSS).not.toMatch(/padding-top:\s*38px/);
  });

  it("puts the controls over the surface's corner, in one row", () => {
    const own = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "markdown", "CodeBlock.css"), "utf8");
    const body = own.match(/\.code-block-wrap \.code-block-tools\s*\{([^}]*)\}/)![1];
    expect(body).toMatch(/position:\s*absolute/);
    expect(body).toMatch(/display:\s*flex/);
    expect(body).toMatch(/right:/);
  });

  it("draws a diagram's copy control like a code block's", () => {
    const body = rule(".diagram-copy")!;
    expect(body).not.toMatch(/border:\s*1px/);
    expect(body).toMatch(/border-radius:\s*var\(--radius-circle\)/);
    expect(body).toMatch(/background:\s*transparent/);
    expect(body).toMatch(/color:\s*var\(--fg-faint(?:,\s*[^)]*)?\)/);
  });
});

describe("the watcher's chip", () => {
  it("counts in the flat accent, not in a gradient", () => {
    const body = rule(".chip-status-count")!;
    expect(body).toMatch(/background:\s*var\(--accent(?:,\s*[^)]*)?\)/);
    expect(body).not.toMatch(/igni-gradient/);
    expect(body).toMatch(/border-radius:\s*var\(--radius-pill\)/);
  });

  it("wears the semantic green for a running process", () => {
    const body = rule(".chip-watcher-dot")!;
    expect(body).toMatch(/background:\s*var\(--success(?:,\s*[^)]*)?\)/);
    expect(body).not.toMatch(/#34c759/);
    expect(body).toMatch(/color-mix\(in srgb, var\(--success(?:,\s*[^)]*)?\) 25%, transparent\)/);
    expect(body).toMatch(/animation:\s*pulse-dot/);
  });
});
