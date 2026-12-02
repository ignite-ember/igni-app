import { FolderIcon } from "./Icons";
import { FileTypeIcon } from "./FileTypeIcon";
import "./HitlArgsView.css";

/** Render tool arguments as labeled, syntax-aware rows instead of a
 *  raw JSON dump. Common shapes get bespoke treatment:
 *
 *  - file_path / path / source_path → file pill with type icon
 *  - command / cmd                  → the command, with its folder above
 *  - old_string / new_string        → side-by-side diff strip
 *  - contents / content / body / text → fenced code block
 *  - anything else                  → mono code (string) or JSON (objects)
 */

/** The keys a call may name its working directory by. */
const CWD_KEYS = /^(cwd|working_?dir(ectory)?)$/i;

/** The folder the call would run in: the one the call names, else the
 *  one the session is locked to. */
function cwdOf(
  args: Record<string, unknown> | undefined,
  fallback?: string,
): string | undefined {
  for (const [k, v] of Object.entries(args ?? {})) {
    if (CWD_KEYS.test(k) && typeof v === "string" && v.trim())
      return v.trim();
  }
  return fallback && fallback.trim() ? fallback.trim() : undefined;
}

export function HitlArgsView({
  args,
  cwd,
}: {
  args: Record<string, unknown> | undefined;
  /** The session's working directory, when the call does not name one. */
  cwd?: string;
}) {
  if (!args || typeof args !== "object" || !Object.keys(args).length)
    return null;
  const entries = Object.entries(args);
  const dir = cwdOf(args, cwd);

  // Special-case: Edit-style (old_string + new_string) → render as
  // an inline diff strip below the file path.
  const isEdit =
    typeof args.old_string === "string" && typeof args.new_string === "string";
  // The folder chip is drawn only over a command given as one string; a
  // command given as a list (or no command at all) draws none, so the
  // CWD row stays, as it did in v1.0.7.
  const chipDrawn =
    !!dir && entries.some(([k, v]) => /^(command|cmd)$/i.test(k) && typeof v === "string");

  return (
    <div className="hitl-args">
      {entries
        .filter(
          ([k, v]) =>
            !(isEdit && (k === "old_string" || k === "new_string")) &&
            // The folder the command runs in is said by the chip above
            // the command when there is one; only then is the row noise.
            !(chipDrawn && CWD_KEYS.test(k) && typeof v === "string" && v.trim() === dir),
        )
        .map(([key, raw]) => (
          <Row key={key} k={key} v={raw} dir={dir} />
        ))}
      {isEdit && (
        <DiffPair
          oldStr={String(args.old_string)}
          newStr={String(args.new_string)}
        />
      )}
    </div>
  );
}

function Row({
  k,
  v,
  dir,
}: {
  k: string;
  v: unknown;
  dir?: string;
}) {
  const label = k.replace(/_/g, " ");
  return (
    <div className="hitl-arg-row">
      <div className="hitl-arg-key">{label}</div>
      <div className="hitl-arg-val">
        <Value k={k} v={v} dir={dir} />
      </div>
    </div>
  );
}

function Value({
  k,
  v,
  dir,
}: {
  k: string;
  v: unknown;
  dir?: string;
}) {
  if (v === null || v === undefined)
    return <span className="hitl-arg-null">—</span>;
  if (typeof v === "boolean")
    return <span className="hitl-arg-bool">{String(v)}</span>;
  if (typeof v === "number") return <span className="hitl-arg-num">{v}</span>;
  if (typeof v === "string")
    return <StringValue k={k} v={v} dir={dir} />;
  if (Array.isArray(v))
    return v.every((x) => typeof x === "string" || typeof x === "number") ? (
      <div className="hitl-arg-tags">
        {v.map((x, i) => (
          <span key={i} className="mini-tag">
            {String(x)}
          </span>
        ))}
      </div>
    ) : (
      <pre className="hitl-arg-pre">{JSON.stringify(v, null, 2)}</pre>
    );
  return <pre className="hitl-arg-pre">{JSON.stringify(v, null, 2)}</pre>;
}

function StringValue({
  k,
  v,
  dir,
}: {
  k: string;
  v: string;
  dir?: string;
}) {
  if (/(^|_)(file_)?path$|^file_?path$|^source_?path$/i.test(k)) {
    const name = v.split("/").pop() || v;
    return (
      <span className="hitl-file" title={v}>
        <span className="hitl-file-icon">
          <FileTypeIcon name={name} size={14} />
        </span>
        <span className="hitl-file-name">{name}</span>
        <span className="hitl-file-path">{v}</span>
      </span>
    );
  }
  if (/^(command|cmd)$/i.test(k)) {
    return (
      <div className="hitl-command">
        {dir ? (
          <span className="hitl-command-dir" title={dir}>
            <FolderIcon size={11} />
            {/* Isolated, so the right-to-left truncation does not reorder the path. */}
            <span className="hitl-command-dir-path">{`⁨${dir}⁩`}</span>
          </span>
        ) : null}
        <pre className="hitl-shell">{v}</pre>
      </div>
    );
  }
  if (
    /^(contents?|body|text|code|prompt|instructions?|input|query)$/i.test(k)
  ) {
    return <pre className="hitl-arg-pre">{v}</pre>;
  }
  if (v.length < 80 && !v.includes("\n")) {
    return <code className="hitl-arg-code">{v}</code>;
  }
  return <pre className="hitl-arg-pre">{v}</pre>;
}

function DiffPair({ oldStr, newStr }: { oldStr: string; newStr: string }) {
  return (
    <div className="hitl-arg-row">
      <div className="hitl-arg-key">change</div>
      <div className="hitl-arg-val">
        <pre className="hitl-diff hitl-diff-del">{oldStr || "(empty)"}</pre>
        <pre className="hitl-diff hitl-diff-add">{newStr || "(empty)"}</pre>
      </div>
    </div>
  );
}
