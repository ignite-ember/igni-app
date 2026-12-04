/**
 * The Files viewer's "Changes in this chat" mode: the file with the
 * chat's changes inline — removed lines red and marked −, added lines
 * green and marked +, each also said in words for a screen reader — or,
 * where the changes could not be placed, each change on its own,
 * labelled by its step. The change the person opened from is marked and
 * scrolled to.
 */

import { useLayoutEffect, useRef } from "react";

import type { ChangeHunk, ChangeLine, FileChangesView } from "../../../chat/fileChanges";

const MARKER = { add: "+", del: "−", context: " " } as const;
const SAID = { add: "Added: ", del: "Removed: ", context: "" } as const;

function DiffRows({ lines }: { lines: readonly ChangeLine[] }) {
  return (
    <>
      {lines.map((line, i) => (
        // eslint-disable-next-line react/no-array-index-key -- lines are positional and never reordered
        <div
          key={i}
          className={`files-line files-diff-line ${line.kind}${line.focused ? " is-focused" : ""}`}
          data-kind={line.kind}
        >
          <span className="files-line-no" aria-hidden="true">
            {line.newNo ?? line.oldNo ?? ""}
          </span>
          <span className="files-diff-marker" aria-hidden="true">
            {MARKER[line.kind]}
          </span>
          <code className="files-line-src">
            {SAID[line.kind] && <span className="sr-only">{SAID[line.kind]}</span>}
            {line.text || "​"}
          </code>
        </div>
      ))}
    </>
  );
}

function Hunk({ hunk }: { hunk: ChangeHunk }) {
  return (
    <section
      className={`files-diff-hunk${hunk.focused ? " is-focused" : ""}`}
      aria-label={hunk.title}
      data-step={hunk.step}
    >
      <h3 className="files-diff-hunk-title">{hunk.title}</h3>
      {hunk.note && <p className="files-diff-note">{hunk.note}</p>}
      <DiffRows lines={hunk.lines} />
    </section>
  );
}

export function FileChangesPane({
  view,
  wordWrap,
  tabSize,
}: {
  view: FileChangesView;
  wordWrap: boolean;
  tabSize: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // The marked change is the one asked about: bring it into view.
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(".is-focused");
    el?.scrollIntoView?.({ block: "center" });
  }, [view]);
  return (
    <div
      className="files-code files-diff"
      ref={ref}
      data-wrap={wordWrap ? "on" : "off"}
      data-mode={view.mode}
      aria-label="Changes in this chat"
      role="region"
      style={{ tabSize, MozTabSize: tabSize } as React.CSSProperties}
    >
      {view.notes.map((note) => (
        <p key={note} className="files-diff-note">
          {note}
        </p>
      ))}
      {view.mode === "applied" ? (
        <DiffRows lines={view.lines} />
      ) : (
        view.hunks.map((hunk) => <Hunk key={hunk.itemId} hunk={hunk} />)
      )}
    </div>
  );
}
