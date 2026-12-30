/**
 * The workings of igni mobile's approval screen (`PhoneApproval.tsx`):
 * stepping through a batch of asks, folding long values, and a change
 * read as lines taken out and put in, so that a long edit reads on a
 * phone from top to bottom, never sideways.
 */
import { PhoneSignature } from "../chat/phoneSignature";
import type { HITLDecision } from "../protocol/clientMessages";
import type { HITLRequest } from "../protocol/messages";

/** Lines a long value shows before it folds behind "Show all". */
export const FOLD_LINES = 10;

/** Characters a long value of few lines shows before it folds. */
export const FOLD_CHARS = 600;

/** Unchanged lines kept on each side of a change; longer runs fold. */
export const DIFF_CONTEXT = 3;

/** Above this many line pairs, a change is shown as all of the old
 *  lines out and all of the new ones in, without matching them up. */
const DIFF_CELLS = 1_000_000;

export interface Fold {
  /** What shows while folded: the whole text when nothing is hidden. */
  head: string;
  /** Whether anything is hidden. */
  folded: boolean;
  /** The text's line count, for "Show all 200 lines". */
  lines: number;
}

/** The start of a long value, and whether there is more of it. */
export function foldText(text: string, maxLines = FOLD_LINES, maxChars = FOLD_CHARS): Fold {
  // A file's last line break ends its last line; it does not start one.
  const all = text.replace(/\n$/, "").split("\n");
  if (all.length > maxLines) {
    const head = all.slice(0, maxLines).join("\n");
    return { head: head.length > maxChars ? `${head.slice(0, maxChars)}…` : head, folded: true, lines: all.length };
  }
  if (text.length > maxChars) return { head: `${text.slice(0, maxChars)}…`, folded: true, lines: all.length };
  return { head: text, folded: false, lines: all.length };
}

/** "Show all 200 lines", or "Show all" for a long value of few lines. */
export function showAllLabel(fold: Fold): string {
  return fold.lines > 1 ? `Show all ${fold.lines} lines` : "Show all";
}

/** The next ask after `from` that has no answer yet, or `-1` when every
 *  one has. Answers can run ahead of the one on screen ("Allow all edits
 *  in this task" answers the edits after it), so this skips those. */
export function nextUnanswered(requirements: HITLRequest[], from: number, answered: HITLDecision[]): number {
  const done = new Set(answered.map((d) => d.requirement_id));
  for (let i = from + 1; i < requirements.length; i++) {
    const r = requirements[i];
    if (r && !done.has(r.requirement_id)) return i;
  }
  return -1;
}

/** Allow this edit and every later edit in the batch, and switch the
 *  session to accepting edits as the run resumes: the desktop's "Accept
 *  all edits during this session". Asks of any other kind in the batch
 *  stay for the person to answer. */
export function allowEditsFrom(
  requirements: HITLRequest[],
  index: number,
  isEdit: (tool: string) => boolean,
): HITLDecision[] {
  const here = requirements[index];
  if (!here) return [];
  return [
    { requirement_id: here.requirement_id, action: "confirm", choice: "once", set_permission_mode: "acceptEdits" },
    ...requirements
      .slice(index + 1)
      // One only the phone may allow would have the whole batch refused.
      .filter((r) => isEdit(r.tool_name) && !PhoneSignature.needed(r))
      .map((r): HITLDecision => ({ requirement_id: r.requirement_id, action: "confirm", choice: "once" })),
  ];
}

export type DiffLine = { kind: "same" | "del" | "add"; text: string };

/** The change from `before` to `after`, line by line: the lines both
 *  keep, and those taken out and put in, in reading order. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  if (a.length * b.length > DIFF_CELLS) {
    return [...a.map((text) => ({ kind: "del" as const, text })), ...b.map((text) => ({ kind: "add" as const, text }))];
  }
  // The longest run of lines both keep, from the end, so the walk below
  // goes forward.
  const n = a.length;
  const m = b.length;
  const keep: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const row = keep[i]!;
    const below = keep[i + 1]!;
    for (let j = m - 1; j >= 0; j--) {
      row[j] = a[i] === b[j] ? below[j + 1]! + 1 : Math.max(below[j]!, row[j + 1]!);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i]! });
      i++;
      j++;
    } else if (keep[i + 1]![j]! >= keep[i]![j + 1]!) {
      out.push({ kind: "del", text: a[i++]! });
    } else {
      out.push({ kind: "add", text: b[j++]! });
    }
  }
  while (i < n) out.push({ kind: "del", text: a[i++]! });
  while (j < m) out.push({ kind: "add", text: b[j++]! });
  return out;
}

export type DiffPart =
  | { kind: "lines"; lines: DiffLine[] }
  /** A run of unchanged lines, folded until it is tapped. */
  | { kind: "gap"; lines: DiffLine[] };

/** A change in parts: what changed with `context` unchanged lines on
 *  each side, and the longer unchanged runs between them as gaps. */
export function diffParts(lines: DiffLine[], context = DIFF_CONTEXT): DiffPart[] {
  // With nothing changed there is nothing to stay near: all of it shows.
  const changed = lines.some((l) => l.kind !== "same");
  const near = lines.map(() => !changed);
  lines.forEach((line, i) => {
    if (line.kind === "same") return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) near[k] = true;
  });
  const parts: DiffPart[] = [];
  let run: DiffLine[] = [];
  let runShows = true;
  const flush = () => {
    if (!run.length) return;
    // A gap of a line or two folds into a tap that shows as much: shown.
    if (!runShows && run.length <= 2) parts.push({ kind: "lines", lines: run });
    else parts.push({ kind: runShows ? "lines" : "gap", lines: run });
    run = [];
  };
  lines.forEach((line, i) => {
    const shows = near[i]!;
    if (shows !== runShows) {
      flush();
      runShows = shows;
    }
    run.push(line);
  });
  flush();
  // Neighbouring shown parts read as one.
  return parts.reduce<DiffPart[]>((all, part) => {
    const last = all[all.length - 1];
    if (last && last.kind === "lines" && part.kind === "lines") last.lines.push(...part.lines);
    else all.push(part);
    return all;
  }, []);
}

/** "12 lines out, 30 in" for a change; "" when nothing changed. */
export function diffSummary(lines: DiffLine[]): string {
  const out = lines.filter((l) => l.kind === "del").length;
  const added = lines.filter((l) => l.kind === "add").length;
  if (!out && !added) return "";
  const word = (k: number) => (k === 1 ? "line" : "lines");
  if (!out) return `${added} ${word(added)} in`;
  if (!added) return `${out} ${word(out)} out`;
  return `${out} ${word(out)} out, ${added} in`;
}

/** Why Allow once asks for Face ID here, at the signing tier; in a batch,
 *  that the other asks don't wait for it (CORE-4 settles one ask of a
 *  pause, and the rest are declined). */
export function signingWords(req: Pick<HITLRequest, "tier">, asks: number, ios: boolean): string {
  const how = (req.tier ?? 1) > 1 ? ` Allowing it needs ${ios ? "Face ID" : "your fingerprint"}.` : "";
  const alone = asks > 1 ? " The other asks here are declined when it’s signed, and the agent can ask them again." : "";
  return `Your organisation wants this call signed on your phone.${how}${alone}`;
}
