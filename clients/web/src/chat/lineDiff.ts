/**
 * A whole-text, line-by-line diff: every line of the newer text in order,
 * with the lines the older one had and this one lost put back where they
 * were. Context lines are kept, so the result reads as the file itself
 * with its changes inline.
 */

export type DiffLineKind = "context" | "add" | "del";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  /** The line's number in the older text; ``null`` for an added line. */
  oldNo: number | null;
  /** The line's number in the newer text; ``null`` for a removed line. */
  newNo: number | null;
}

/** Above this many cells the middle is not aligned line by line: it is
 *  shown as all removed, then all added, which is still correct. */
const MAX_TABLE_CELLS = 4_000_000;

export class LineDiff {
  private constructor(
    private readonly before: readonly string[],
    private readonly after: readonly string[],
  ) {}

  /** ``before`` to ``after``; a ``before`` of ``null`` (unknown) shows
   *  every line of ``after`` as added. */
  static between(before: string | null, after: string): DiffLine[] {
    return new LineDiff(before === null ? [] : LineDiff.lines(before), LineDiff.lines(after)).diff();
  }

  /** The text's lines; a final newline ends the last line, it does not
   *  start an empty one. */
  static lines(text: string): string[] {
    if (!text) return [];
    const parts = text.split("\n");
    if (parts[parts.length - 1] === "") parts.pop();
    return parts;
  }

  private diff(): DiffLine[] {
    const a = this.before;
    const b = this.after;
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) {
      tail++;
    }
    const out: DiffLine[] = [];
    for (let i = 0; i < head; i++) out.push({ kind: "context", text: a[i], oldNo: i + 1, newNo: i + 1 });
    out.push(...this.middle(head, a.length - tail, head, b.length - tail));
    for (let k = tail; k > 0; k--) {
      const i = a.length - k;
      const j = b.length - k;
      out.push({ kind: "context", text: a[i], oldNo: i + 1, newNo: j + 1 });
    }
    return out;
  }

  /** The changed middle, aligned by the longest common subsequence. */
  private middle(aFrom: number, aTo: number, bFrom: number, bTo: number): DiffLine[] {
    const a = this.before.slice(aFrom, aTo);
    const b = this.after.slice(bFrom, bTo);
    const n = a.length;
    const m = b.length;
    const del = (i: number): DiffLine => ({ kind: "del", text: a[i], oldNo: aFrom + i + 1, newNo: null });
    const add = (j: number): DiffLine => ({ kind: "add", text: b[j], oldNo: null, newNo: bFrom + j + 1 });
    if (n * m > MAX_TABLE_CELLS || n === 0 || m === 0) {
      return [...a.map((_, i) => del(i)), ...b.map((_, j) => add(j))];
    }
    // lcs[i][j]: the common run of a[i..] and b[j..], flattened.
    const width = m + 1;
    const lcs = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * width + j] =
          a[i] === b[j] ? lcs[(i + 1) * width + j + 1] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
      }
    }
    const out: DiffLine[] = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        out.push({ kind: "context", text: a[i], oldNo: aFrom + i + 1, newNo: bFrom + j + 1 });
        i++;
        j++;
      } else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) {
        out.push(del(i++));
      } else {
        out.push(add(j++));
      }
    }
    while (i < n) out.push(del(i++));
    while (j < m) out.push(add(j++));
    return out;
  }
}
