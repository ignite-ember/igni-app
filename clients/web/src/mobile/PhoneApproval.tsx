import { useState } from "react";

import { HitlArgsEditor } from "../components/HitlArgsEditor";
import { cwdOf, CWD_KEYS } from "../components/HitlArgsView";
import { PhoneSignature } from "../chat/phoneSignature";
import { EDIT_TOOL_NAMES } from "../components/HitlDialog";
import { FileTypeIcon } from "../components/FileTypeIcon";
import { FolderIcon } from "../components/Icons";
import type { HITLDecision } from "../protocol/clientMessages";
import type { HITLRequest } from "../protocol/messages";
import {
  allowEditsFrom,
  diffParts,
  diffSummary,
  foldText,
  lineDiff,
  nextUnanswered,
  showAllLabel,
  signingWords,
  type DiffLine,
} from "./approval";
import { signRequest, useApprovals } from "./approvals";
import { haptic } from "./haptics";
import { phonePlatform } from "./mobileApp";

const isEditTool = (tool: string) => EDIT_TOOL_NAMES.has(tool);

/**
 * igni mobile's approval screen, in place of the desktop's card: what is
 * asked at the top, the exact call in the middle, scrolling, with long
 * values folded and an edit read as lines taken out and put in, and the
 * answer at the bottom, full width, under the thumb.
 *
 * It answers a batch as the desktop's card does, one ask at a time, and
 * sends every answer together once the last is given. Allow once and
 * Reject answer the ask on screen; "Other answers" holds the rest: always
 * allow, allow similar, change the call first, allow every edit in this
 * task, and reject all and stop (the desktop's Escape).
 *
 * From the signing tier up (CORE-6), only a decision signed on this
 * phone allows the call, and the backend refuses the chat's own yes:
 * Allow once signs the ask as its page in the Inbox does, with Face ID
 * or a fingerprint, and DocChain hands igni the decision. Reject is
 * answered here, as before; the other ways to allow are not offered.
 */
export function PhoneApproval({
  requirements,
  onResolve,
  currentMode = "",
  onAcceptEditsThisRun,
  projectDir,
  onStop,
}: {
  requirements: HITLRequest[];
  onResolve: (decisions: HITLDecision[]) => void;
  /** The session's permission mode: "Allow all edits in this task" is
   *  offered in the default one only. */
  currentMode?: string;
  /** Switch to accepting edits until this run ends. */
  onAcceptEditsThisRun?: () => void;
  /** The folder a command runs in when the call does not name one. */
  projectDir?: string;
  /** Reject everything waiting and stop the run. */
  onStop?: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<HITLDecision[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [edited, setEdited] = useState<Record<string, unknown> | null>(null);
  const [others, setOthers] = useState(false);
  /** The request signed on this phone: igni goes on once it reads it. */
  const [signedId, setSignedId] = useState<string | null>(null);
  const approvals = useApprovals();
  const req = requirements[index];
  if (!req) return null;
  const onPhone = PhoneSignature.needed(req);
  const sending = onPhone && approvals.busy !== null;
  const refused = onPhone && approvals.error?.slug === req.requirement_id ? approvals.error.text : "";
  const signed = signedId === req.requirement_id;
  const isEditing = editing === req.requirement_id;
  const name = req.friendly_name || req.tool_name;
  const by = req.agent_path.filter(Boolean).join(" → ");
  const defaultMode = currentMode === "" || currentMode === "default";
  const offerAllEdits = isEditTool(req.tool_name) && defaultMode && onAcceptEditsThisRun !== undefined;

  const answer = (given: HITLDecision[]) => {
    const all = [...answers, ...given];
    setEditing(null);
    setEdited(null);
    setOthers(false);
    const next = nextUnanswered(requirements, index, all);
    if (next === -1) {
      onResolve(all);
    } else {
      setAnswers(all);
      setIndex(next);
    }
  };
  const decide = (action: HITLDecision["action"], choice: HITLDecision["choice"], editedArgs?: Record<string, unknown>) => {
    haptic(action === "reject" ? "reject" : "allow");
    const decision: HITLDecision = { requirement_id: req.requirement_id, action, choice };
    if (editedArgs) decision.edited_args = editedArgs;
    answer([decision]);
  };
  const allowSigned = async () => {
    if (await signRequest(req.requirement_id, req, "approve")) {
      haptic("allow");
      setSignedId(req.requirement_id);
    }
  };
  const startEdit = () => {
    setEdited(req.edit_draft ?? req.tool_args ?? {});
    setEditing(req.requirement_id);
    setOthers(false);
  };

  return (
    <section className="phone-approval" aria-label={`Allow ${name}?`}>
      <header className="phone-approval-head">
        <div className="phone-approval-title-row">
          <h2 className="phone-approval-title">Allow {name}?</h2>
          {requirements.length > 1 && (
            <span className="phone-approval-count">
              {index + 1} of {requirements.length}
            </span>
          )}
        </div>
        {by && <p className="phone-approval-by">Asked by {by}</p>}
      </header>
      <div className="phone-approval-body">
        {/* In the part that scrolls, so a long account of the call never
            pushes the answer off the screen. */}
        {req.details_pending ? (
          <p className="phone-approval-summary is-pending" role="status">
            <span className="phone-approval-spinner" aria-hidden="true" />
            Working out what this call would do…
          </p>
        ) : (
          req.details && <p className="phone-approval-summary">{req.details}</p>
        )}
        {req.edit_refused && (
          <p className="phone-approval-refused" role="alert">
            Not allowed with your changes: {req.edit_refused}
          </p>
        )}
        {refused && (
          <p className="phone-approval-refused" role="alert">
            {refused}
          </p>
        )}
        {isEditing ? (
          <div className="phone-approval-edit">
            <HitlArgsEditor key={req.requirement_id} args={req.edit_draft ?? req.tool_args ?? {}} onChange={setEdited} />
          </div>
        ) : (
          <PhoneArgs args={req.tool_args} cwd={projectDir} />
        )}
      </div>
      <div className="phone-approval-actions">
        {signed ? (
          <p className="phone-approval-needs" role="status">
            Signed on this phone. The agent goes on once igni reads your decision.
          </p>
        ) : onPhone && !others ? (
          <>
            <p className="phone-approval-needs">{signingWords(req, requirements.length, phonePlatform() === "ios")}</p>
            <button type="button" className="phone-approval-allow" disabled={sending} onClick={() => void allowSigned()}>
              Allow once
            </button>
            <button type="button" className="phone-approval-reject" disabled={sending} onClick={() => decide("reject", "")}>
              Reject
            </button>
            {onStop && (
              <button type="button" className="phone-approval-plain" disabled={sending} onClick={() => setOthers(true)}>
                Other answers
              </button>
            )}
          </>
        ) : isEditing ? (
          <>
            <button
              type="button"
              className="phone-approval-allow"
              disabled={edited === null}
              onClick={() => edited && decide("confirm", "once", edited)}
            >
              Allow with changes
            </button>
            <button type="button" className="phone-approval-plain" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </>
        ) : others ? (
          <>
            <div className="phone-approval-choices" role="group" aria-label="Other answers">
              {!onPhone && (
                <button type="button" onClick={() => decide("confirm", "always")}>
                  Always allow
                </button>
              )}
              {!onPhone && (
                <button type="button" onClick={() => decide("confirm", "similar")}>
                  Allow similar calls
                </button>
              )}
              {req.editable && !onPhone && (
                <button type="button" onClick={startEdit}>
                  Change it, then allow
                </button>
              )}
              {offerAllEdits && !onPhone && (
                <button
                  type="button"
                  onClick={() => {
                    onAcceptEditsThisRun?.();
                    answer(allowEditsFrom(requirements, index, isEditTool));
                  }}
                >
                  Allow all edits in this task
                </button>
              )}
              {onStop && (
                <button
                  type="button"
                  className="is-destructive"
                  onClick={() => {
                    haptic("reject");
                    onStop();
                  }}
                >
                  Reject all and stop
                </button>
              )}
            </div>
            <button type="button" className="phone-approval-plain" onClick={() => setOthers(false)}>
              Back
            </button>
          </>
        ) : (
          <>
            <button type="button" className="phone-approval-allow" onClick={() => decide("confirm", "once")}>
              Allow once
            </button>
            <button type="button" className="phone-approval-reject" onClick={() => decide("reject", "")}>
              Reject
            </button>
            <button type="button" className="phone-approval-plain" onClick={() => setOthers(true)}>
              Other answers
            </button>
          </>
        )}
      </div>
    </section>
  );
}

/** The call's arguments, one under another, each named above its value:
 *  the file, the command and the folder it runs in, an edit as lines out
 *  and in, and anything long folded. */

export function PhoneArgs({ args, cwd }: { args: Record<string, unknown> | undefined; cwd?: string }) {
  if (!args || typeof args !== "object" || !Object.keys(args).length) {
    return <p className="phone-arg-none">This call takes no arguments.</p>;
  }
  const dir = cwdOf(args, cwd);
  const isEdit = typeof args.old_string === "string" && typeof args.new_string === "string";
  const rows = Object.entries(args).filter(
    ([k, v]) =>
      !(isEdit && (k === "old_string" || k === "new_string")) &&
      !(CWD_KEYS.test(k) && typeof v === "string" && v.trim() === dir),
  );
  return (
    <div className="phone-args">
      {rows.map(([k, v]) => (
        <div key={k} className="phone-arg">
          <div className="phone-arg-key">{k.replace(/_/g, " ")}</div>
          <PhoneValue k={k} v={v} dir={dir} />
        </div>
      ))}
      {isEdit && (
        <div className="phone-arg">
          <div className="phone-arg-key">change</div>
          <PhoneDiff before={String(args.old_string)} after={String(args.new_string)} />
        </div>
      )}
    </div>
  );
}

function PhoneValue({ k, v, dir }: { k: string; v: unknown; dir?: string }) {
  if (v === null || v === undefined) return <span className="phone-arg-faint">—</span>;
  if (typeof v === "boolean" || typeof v === "number") return <code className="phone-arg-code">{String(v)}</code>;
  if (Array.isArray(v) && v.every((x) => typeof x === "string" || typeof x === "number")) {
    return (
      <div className="phone-arg-tags">
        {v.map((x, i) => (
          <span key={i} className="phone-arg-tag">
            {String(x)}
          </span>
        ))}
      </div>
    );
  }
  if (typeof v !== "string") return <Folded text={JSON.stringify(v, null, 2)} />;
  if (/(^|_)(file_)?path$|^file_?path$|^source_?path$|^file_?name$/i.test(k)) {
    const file = v.split("/").pop() || v;
    return (
      <div className="phone-arg-file">
        <span className="phone-arg-file-name">
          <FileTypeIcon name={file} size={15} />
          {file}
        </span>
        {file !== v && <span className="phone-arg-file-path">{v}</span>}
      </div>
    );
  }
  if (/^(command|cmd)$/i.test(k)) {
    return (
      <div className="phone-arg-command">
        {dir && (
          <span className="phone-arg-dir">
            <FolderIcon size={12} />
            {dir}
          </span>
        )}
        <Folded text={v} />
      </div>
    );
  }
  if (v.length < 80 && !v.includes("\n")) return <code className="phone-arg-code">{v}</code>;
  return <Folded text={v} />;
}

/** A long value's start, and the rest behind "Show all". */
function Folded({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const fold = foldText(text);
  return (
    <div className="phone-fold">
      <pre className="phone-pre">{open || !fold.folded ? text : fold.head}</pre>
      {fold.folded && (
        <button type="button" className="phone-fold-toggle" onClick={() => setOpen((o) => !o)}>
          {open ? "Show less" : showAllLabel(fold)}
        </button>
      )}
    </div>
  );
}

/** An edit as the lines it takes out and puts in, with a few unchanged
 *  lines around each change and the longer unchanged runs folded. */
function PhoneDiff({ before, after }: { before: string; after: string }) {
  const [shown, setShown] = useState<ReadonlySet<number>>(new Set());
  const lines = lineDiff(before, after);
  const parts = diffParts(lines);
  const summary = diffSummary(lines);
  return (
    <div className="phone-diff">
      {summary && <div className="phone-diff-summary">{summary}</div>}
      <div className="phone-diff-lines">
        {parts.map((part, i) =>
          part.kind === "gap" && !shown.has(i) ? (
            <button
              key={i}
              type="button"
              className="phone-diff-gap"
              onClick={() => setShown((s) => new Set(s).add(i))}
            >
              {part.lines.length} unchanged lines
            </button>
          ) : (
            part.lines.map((line, j) => <DiffRow key={`${i}-${j}`} line={line} />)
          ),
        )}
      </div>
    </div>
  );
}

function DiffRow({ line }: { line: DiffLine }) {
  const sign = line.kind === "del" ? "−" : line.kind === "add" ? "+" : " ";
  return (
    <div className={`phone-diff-line is-${line.kind}`}>
      <span className="phone-diff-sign" aria-hidden="true">
        {sign}
      </span>
      {line.kind !== "same" && <span className="sr-only">{line.kind === "del" ? "Taken out: " : "Put in: "}</span>}
      <span className="phone-diff-text">{line.text || " "}</span>
    </div>
  );
}
