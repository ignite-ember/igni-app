/**
 * One fallback per colour token.
 *
 * Run: `npx tsx scripts/check-token-fallbacks.ts`
 *
 * theme.css declares the tokens; the app's CSS uses them. A use with no
 * fallback — or with a fallback that is not the token's own value — means a
 * token that goes missing degrades to one colour in one place and a
 * different colour in the next. This reads the token table out of
 * theme.css, reads every use out of the app's CSS, and prints the uses that
 * break the rule. It exits non-zero when it finds any.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const SRC = join(here, "..", "src");
const THEME = join(SRC, "theme.css");

/** A declaration, with the line it starts on. */
type Decl = { prop: string; value: string; line: number };
/** A rule, with the selector and the at-rules it sits under. */
type Rule = { selector: string; context: string; decls: Decl[] };
/** A `var(--token)` use, with the fallback it carries (if any). */
type Use = { name: string; fallback: string | null; line: number; start: number; end: number };

/** Properties that paint a colour. */
const COLOUR_PROPS = [
  "background",
  "background-color",
  "background-image",
  "border",
  "border-color",
  "border-block",
  "border-block-color",
  "border-block-start",
  "border-block-start-color",
  "border-block-end",
  "border-block-end-color",
  "border-inline",
  "border-inline-color",
  "border-inline-start",
  "border-inline-start-color",
  "border-inline-end",
  "border-inline-end-color",
  "border-bottom",
  "border-bottom-color",
  "border-left",
  "border-left-color",
  "border-right",
  "border-right-color",
  "border-top",
  "border-top-color",
  "caret-color",
  "color",
  "column-rule-color",
  "fill",
  "outline",
  "outline-color",
  "stroke",
  "text-decoration-color",
];

/** A value that is one colour: a hex, a colour function, a mix. */
const SINGLE_COLOUR =
  /^(?:#[0-9a-fA-F]{3,8}|(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix)\()/;
/** A value that is a paint gradient. */
const GRADIENT = /(?:^|[^-])(?:linear|radial|conic)-gradient\(/;
/** A rule that only holds for one theme. */
const THEME_SPECIFIC = /data-theme|os-prefers-light|prefers-color-scheme/;

/** Every `.css` file under a directory, deepest last. */
function cssFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...cssFiles(path));
    else if (name.endsWith(".css")) out.push(path);
  }
  return out;
}

/** The line each offset starts on. */
function lineStarts(css: string): number[] {
  const starts = [0];
  for (let i = 0; i < css.length; i++) if (css[i] === "\n") starts.push(i + 1);
  return starts;
}

/** The line an offset sits on. */
function lineOf(starts: number[], at: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/** Split on a separator that is not inside parentheses or quotes. */
function splitTop(text: string, sep: string): { text: string; index: number }[] {
  const out: { text: string; index: number }[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === sep && depth === 0) {
      out.push({ text: text.slice(start, i), index: start });
      start = i + 1;
    }
  }
  if (start < text.length) out.push({ text: text.slice(start), index: start });
  return out;
}

/** The index of the `)` that closes the `(` at `open`. */
function closingParen(text: string, open: number): number {
  let depth = 0;
  let quote = "";
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) return i;
  }
  return text.length - 1;
}

/**
 * The rules of a stylesheet.
 *
 * Comments are blanked first, so offsets — and so line numbers — stay put.
 */
function parseRules(css: string): Rule[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const starts = lineStarts(css);
  const rules: Rule[] = [];
  const stack: { selector: string; context: string; decls: Decl[] }[] = [];
  let pos = 0;
  while (pos < source.length) {
    const open = source.indexOf("{", pos);
    const close = source.indexOf("}", pos);
    if (close !== -1 && (open === -1 || close < open)) {
      const frame = stack.pop();
      if (frame) {
        pushDecls(frame, splitTop(source.slice(pos, close), ";"), starts, pos);
        rules.push({ selector: frame.selector, context: frame.context, decls: frame.decls });
      }
      pos = close + 1;
      continue;
    }
    if (open === -1) break;
    const pieces = splitTop(source.slice(pos, open), ";");
    const selector = (pieces.pop()?.text ?? "").trim();
    const frame = stack[stack.length - 1];
    if (frame) pushDecls(frame, pieces, starts, pos);
    const context = frame ? `${frame.context} ${frame.selector}` : "";
    stack.push({ selector, context, decls: [] });
    pos = open + 1;
  }
  return rules;
}

/** The declarations in a block's text, added to the frame that owns them. */
function pushDecls(
  frame: { decls: Decl[] },
  pieces: { text: string; index: number }[],
  starts: number[],
  base: number,
): void {
  for (const piece of pieces) {
    const colon = piece.text.indexOf(":");
    if (colon === -1) continue;
    const prop = piece.text.slice(0, colon).trim();
    const value = piece.text.slice(colon + 1).trim();
    if (!prop || !value) continue;
    frame.decls.push({ prop, value, line: lineOf(starts, base + piece.index + colon + 1) });
  }
}

/** Every `var(--token)` use in a value, with its fallback. */
function findUses(value: string, line: number): Use[] {
  const uses: Use[] = [];
  let i = 0;
  for (;;) {
    const at = value.indexOf("var(", i);
    if (at === -1) break;
    const close = closingParen(value, at + 3);
    const inner = value.slice(at + 4, close);
    const comma = splitTop(inner, ",").length > 1 ? inner.indexOf(",") : -1;
    uses.push({
      name: (comma === -1 ? inner : inner.slice(0, comma)).trim(),
      fallback: comma === -1 ? null : inner.slice(comma + 1).trim(),
      line,
      start: at,
      end: close + 1,
    });
    i = close + 1;
  }
  return uses;
}

/** A value with its whitespace collapsed. */
function squeeze(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * The colour a value stands for, with every `var()` in it resolved.
 *
 * A `var()` inside a larger expression — `color-mix(in srgb, var(--bg) 40%, …)`
 * — is resolved where it sits, so two values that differ only in how
 * they spell a token compare equal.
 */
function resolve(value: string, table: Map<string, string>, seen = new Set<string>()): string {
  const uses = findUses(value, 0);
  if (!uses.length) return squeeze(value);
  let out = "";
  let cursor = 0;
  for (const use of uses) {
    out += value.slice(cursor, use.start);
    if (!use.name.startsWith("--") || seen.has(use.name)) {
      out += value.slice(use.start, use.end);
    } else {
      const raw = table.get(use.name);
      const inner = new Set(seen);
      inner.add(use.name);
      if (raw !== undefined) out += resolve(raw, table, inner);
      else if (use.fallback !== null) out += resolve(use.fallback, table, inner);
      else out += value.slice(use.start, use.end);
    }
    cursor = use.end;
  }
  return squeeze(out + value.slice(cursor));
}

/** The token table theme.css declares, and where each value came from. */
function tokenTable(rules: Rule[]): Map<string, string> {
  const table = new Map<string, string>();
  const rank = new Map<string, number>();
  for (const rule of rules) {
    const themed = THEME_SPECIFIC.test(`${rule.context} ${rule.selector}`);
    const plain = rule.selector === ":root" && !themed;
    const priority = plain ? 0 : themed ? 2 : 1;
    for (const decl of rule.decls) {
      if (!decl.prop.startsWith("--")) continue;
      const seen = rank.get(decl.prop);
      if (seen !== undefined && seen <= priority) continue;
      rank.set(decl.prop, priority);
      table.set(decl.prop, decl.value);
    }
  }
  return table;
}

/**
 * Whether a token paints a colour.
 *
 * The token's own value is resolved first, so a token that stands for
 * another token — `--ncard-hue: var(--notify-hue-notice, …)` — is read
 * as the colour it turns out to be.
 */
function isColour(name: string, table: Map<string, string>, props: Map<string, Set<string>>): boolean {
  const raw = table.get(name);
  if (raw === undefined) return false;
  const v = resolve(raw, table);
  if (SINGLE_COLOUR.test(v)) return true;
  if (GRADIENT.test(v)) {
    const used = props.get(name);
    if (!used || used.size === 0) return false;
    for (const prop of used) if (!COLOUR_PROPS.includes(prop)) return false;
    return true;
  }
  return false;
}

const files = cssFiles(SRC);
const themeRules = parseRules(readFileSync(THEME, "utf8"));
const table = tokenTable(themeRules);

/** The properties each token is used in, and every use of every token. */
const props = new Map<string, Set<string>>();
const uses: { file: string; token: string; prop: string; line: number; fallback: string | null }[] = [];
for (const file of files) {
  const short = relative(join(here, ".."), file);
  for (const rule of parseRules(readFileSync(file, "utf8"))) {
    for (const decl of rule.decls) {
      for (const use of findUses(decl.value, decl.line)) {
        if (!use.name.startsWith("--")) continue;
        if (!props.has(use.name)) props.set(use.name, new Set());
        props.get(use.name)?.add(decl.prop);
        uses.push({ file: short, token: use.name, prop: decl.prop, line: use.line, fallback: use.fallback });
      }
    }
  }
}

const colours = new Set([...table.keys()].filter((name) => isColour(name, table, props)));
const missing: typeof uses = [];
const differing: typeof uses = [];
let checked = 0;
for (const use of uses) {
  if (!colours.has(use.token)) continue;
  checked++;
  const own = resolve(table.get(use.token) ?? "", table);
  if (use.fallback === null) {
    missing.push(use);
    continue;
  }
  if (resolve(use.fallback, table) !== own) differing.push(use);
}

const width = Math.max(18, ...missing.map((u) => u.token.length), ...differing.map((u) => u.token.length));
console.log(`colour tokens in theme.css: ${colours.size}`);
console.log(`uses of colour tokens:      ${checked}`);
console.log(`uses with no fallback:      ${missing.length}`);
console.log(`uses with a wrong fallback: ${differing.length}`);
console.log("");

const rows = (list: typeof uses, kind: (u: (typeof uses)[number]) => string) => {
  for (const use of list) {
    const own = resolve(table.get(use.token) ?? "", table);
    console.log(
      `${use.token.padEnd(width)}  ${`${use.file}:${use.line}`.padEnd(28)}  ${use.prop.padEnd(18)}  ${kind(use).padEnd(9)}  ${own}`,
    );
  }
};

rows(missing, () => "missing");
rows(differing, () => "differs");

const unknown = [...new Set(uses.filter((u) => !table.has(u.token)).map((u) => u.token))];
if (unknown.length) console.log(`\ntokens not declared in theme.css: ${unknown.join(", ")}`);

process.exit(missing.length + differing.length > 0 ? 1 : 0);
