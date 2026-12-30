import { useState } from "react";
import { PhoneSignature } from "../chat/phoneSignature";
import type { HITLDecision } from "../protocol/clientMessages";
import type { HITLRequest } from "../protocol/messages";
import { HitlArgsEditor } from "./HitlArgsEditor";
import { HitlArgsView } from "./HitlArgsView";
import { Button } from "./page/Button";

/** Tools that mutate files — the set ``acceptEdits`` mode auto-allows.
 *  When the dialog is asking about one of these AND the session is
 *  in default mode, we show an inline shortcut to enable acceptEdits
 *  for the rest of the session. Names include the friendly catalog
 *  names (``Edit``, ``Write``, ``NotebookEdit``) AND the internal
 *  Agno function names (``edit_file`` etc.) because the BE may
 *  surface either depending on call site. Mirrors
 *  ``FILE_EDIT_TOOLS`` in ``src/igni_core/core/config/permission_eval.py``. */
export const EDIT_TOOL_NAMES: ReadonlySet<string> = new Set([
  "Edit",
  "Write",
  "NotebookEdit",
  "edit_file",
  "edit_file_replace_all",
  "save_file",
  "create_file",
]);

/**
 * Permission dialog — steps through each pending requirement and
 * collects all decisions, then submits the batch in one round-trip
 * (mirrors the TUI's HITLResponseBatch flow).
 *
 * When the agent asks about a file-edit tool and the session is in
 * default mode, an extra full-width button appears in its own row:
 * *"Accept all edits during this session"*. Clicking it confirms
 * every remaining *file-edit* requirement in the batch — anything
 * else (a ``run_shell_command``, say) is left for the user to see
 * and answer, because the dialog only ever renders the requirement
 * at the cursor — AND invokes
 * ``onAcceptEditsThisRun`` so the parent can flip into acceptEdits
 * for the duration of the current run (the parent auto-reverts
 * when the agent finishes — see ``App.tsx``). Hidden when the
 * user is already in ``acceptEdits`` / ``bypassPermissions`` /
 * ``plan`` or when the tool isn't a file-edit tool.
 */
export function HitlDialog({
  requirements,
  onResolve,
  currentMode = "",
  onAcceptEditsThisRun,
  projectDir,
}: {
  requirements: HITLRequest[];
  onResolve: (decisions: HITLDecision[]) => void;
  /** Active permission mode from the live ``StatusUpdate``. Used to
   *  gate the acceptEdits shortcut button — only shown when
   *  ``"default"`` (or empty for back-compat with older statuses). */
  currentMode?: string;
  /** Flip into acceptEdits mode for the rest of the current agent
   *  run. Parent auto-reverts on ``StreamingDone`` so the
   *  permission posture doesn't quietly persist across turns —
   *  matches the user's mental model of "accept edits FOR THIS
   *  TASK", not "permanently lower the gate". */
  onAcceptEditsThisRun?: () => void;
  /** The folder this session is locked to — the folder a shell
   *  command would run in, when the call does not name one. */
  projectDir?: string;
}) {
  const [index, setIndex] = useState(0);
  const [decisions, setDecisions] = useState<HITLDecision[]>([]);
  // The requirement whose arguments are being edited, and where the
  // edit stands (``null`` while a field is invalid).
  const [editing, setEditing] = useState<string | null>(null);
  const [edited, setEdited] = useState<Record<string, unknown> | null>(null);
  const req = requirements[index];
  if (!req) return null;
  const isEditing = editing === req.requirement_id;

  const startEdit = () => {
    const from = req.edit_draft ?? req.tool_args ?? {};
    setEdited(from);
    setEditing(req.requirement_id);
  };
  const stopEdit = () => {
    setEditing(null);
    setEdited(null);
  };

  /** Index of the next requirement the user still has to answer, or
   *  ``-1`` when the batch is complete.
   *
   *  Skips anything already present in ``decided`` rather than just
   *  stepping ``index + 1``: the acceptEdits shortcut answers the
   *  edit-tool requirements *ahead* of the cursor in one go, so a
   *  naive increment would re-prompt for a requirement that already
   *  has a decision and submit it twice. */
  const nextUndecided = (from: number, decided: HITLDecision[]) => {
    const answered = new Set(decided.map((d) => d.requirement_id));
    for (let i = from + 1; i < requirements.length; i++) {
      const candidate = requirements[i];
      if (candidate && !answered.has(candidate.requirement_id)) return i;
    }
    return -1;
  };

  const decide = (
    action: HITLDecision["action"],
    choice: HITLDecision["choice"],
    editedArgs?: Record<string, unknown>,
  ) => {
    const decision: HITLDecision = { requirement_id: req.requirement_id, action, choice };
    if (editedArgs) decision.edited_args = editedArgs;
    const next = [...decisions, decision];
    stopEdit();
    const nextIdx = nextUndecided(index, next);
    if (nextIdx === -1) {
      onResolve(next);
    } else {
      setDecisions(next);
      setIndex(nextIdx);
    }
  };

  const isEditTool = EDIT_TOOL_NAMES.has(req.tool_name);
  // ``""`` covers older BE messages that didn't ship a mode; we
  // optimistically treat that as default so the shortcut appears.
  const isDefaultMode = currentMode === "" || currentMode === "default";
  // From the signing tier up only the person's phone may allow the call
  // (igni-core refuses a window's yes): the window offers Reject alone.
  const phoneOnly = PhoneSignature.needed(req);
  const showAcceptEditsShortcut =
    !phoneOnly && isEditTool && isDefaultMode && onAcceptEditsThisRun !== undefined;

  const approveAllEditsInBatch = () => {
    // Confirm THIS req plus every remaining one in the batch with
    // ``choice="once"``. The CURRENT (in-flight) decision carries
    // ``set_permission_mode="acceptEdits"`` so the BE flips the
    // session mode atomically with the resume — the next tool
    // permission check after this HITL pause resolves already
    // sees the new mode, no race with a separate `/accept on`
    // slash command. ``onAcceptEditsThisRun`` still flips the
    // ref so the parent fires `/accept off` on ``streaming_done``
    // and the gate doesn't quietly persist past this task.
    const head: HITLDecision = {
      requirement_id: req.requirement_id,
      action: "confirm",
      choice: "once",
      set_permission_mode: "acceptEdits",
    };
    // ONLY the edit tools in the rest of the batch. The button says
    // "Accept all EDITS"; a HITL batch is heterogeneous (the BE packs
    // every pending requirement of the turn into one message), so an
    // unfiltered blanket-confirm here would silently approve a
    // ``run_shell_command`` the user never saw — ``HitlArgsView``
    // only ever renders the requirement at ``index``, and resolving
    // immediately meant the skipped ones were never drawn. The
    // non-edit requirements stay unanswered and the dialog steps to
    // the first of them below.
    const rest = requirements
      .slice(index + 1)
      .filter((r) => EDIT_TOOL_NAMES.has(r.tool_name))
      .map((r): HITLDecision => ({
        requirement_id: r.requirement_id,
        action: "confirm",
        choice: "once",
      }));
    const next = [...decisions, head, ...rest];
    onAcceptEditsThisRun?.();
    const nextIdx = nextUndecided(index, next);
    if (nextIdx === -1) {
      onResolve(next);
    } else {
      setDecisions(next);
      setIndex(nextIdx);
    }
  };

  return (
    <div className="hitl-inline">
      <div className="hitl-card">
        <div className="dialog-title">
          <span className="tool-status running" />
          Allow {req.friendly_name || req.tool_name}?
          {requirements.length > 1 && (
            <span style={{ color: "var(--fg-faint)", fontWeight: 400 }}>
              {index + 1}/{requirements.length}
            </span>
          )}
        </div>
        {/* Labelled, not bare. On a single-agent run this rendered as
            the word "main" floating under the heading, which reads as
            debris; on a team run the path is the point — a sub-agent
            the user never saw is asking to run something. F136. */}
        {agentPath(req.agent_path) && (
          <div className="dialog-sub">
            Requested by{" "}
            <span className="hitl-agent-path">{agentPath(req.agent_path)}</span>
          </div>
        )}
        {req.details_pending ? (
          <div className="dialog-sub hitl-explaining" role="status">
            <span className="hitl-explaining-spinner" aria-hidden="true" />
            Working out what this call would do…
          </div>
        ) : (
          req.details && <div className="dialog-sub">{req.details}</div>
        )}
        {req.edit_refused && (
          <div className="dialog-sub hitl-edit-refused" role="alert">
            Not allowed with your changes: {req.edit_refused}
          </div>
        )}
        {phoneOnly && <div className="dialog-sub hitl-phone-only">{PhoneSignature.why(req)}</div>}
        {isEditing ? (
          // Escape here leaves the edit; the window's Escape (reject all
          // and stop) is not reached while a field has the key.
          <div
            className="hitl-edit"
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.preventDefault();
              e.stopPropagation();
              stopEdit();
            }}
          >
            <HitlArgsEditor
              key={req.requirement_id}
              args={req.edit_draft ?? req.tool_args ?? {}}
              onChange={setEdited}
            />
          </div>
        ) : (
          <HitlArgsView args={req.tool_args} cwd={projectDir} />
        )}
        {/* Action rows are indented to align with col-2 of the
            ``.hitl-args`` grid above — that's where the args' value
            "rectangles" (file pill, diff old/new, command block)
            start. The grid template is
            ``minmax(72px, max-content) 1fr`` with a 14px gap, so
            col-2 lands at ~86px from the card's left edge. Buttons
            then sit visually beneath the values they're acting on,
            not floating against the card's left wall. */}
        {isEditing ? (
          <div className="dialog-actions" style={{ paddingLeft: 86 }}>
            <Button
              variant="primary"
              disabled={edited === null}
              onClick={() => edited && decide("confirm", "once", edited)}
              title="Run the call with the arguments above, this once"
            >
              Allow with changes
            </Button>
            <Button onClick={stopEdit}>Cancel</Button>
          </div>
        ) : phoneOnly ? (
          <div className="dialog-actions" style={{ paddingLeft: 86 }}>
            <span className="hitl-on-your-phone">
              <PhoneGlyph />
              Approve on your phone
            </span>
            <Button variant="danger" onClick={() => decide("reject", "")}>
              Reject
            </Button>
          </div>
        ) : showAcceptEditsShortcut ? (
          <div
            style={{
              display: "inline-flex",
              flexDirection: "column",
              gap: 8,
              paddingLeft: 86,
            }}
          >
            <Button
              variant="primary"
              onClick={approveAllEditsInBatch}
              title="Confirm this edit and auto-approve any further edits the agent makes for the rest of this task. Reverts to default when the agent finishes."
            >
              Accept all edits during this session
            </Button>
            <div className="dialog-actions">
              <Button onClick={() => decide("confirm", "once")}>
                Allow once
              </Button>
              <Button
                onClick={() => decide("confirm", "always")}
              >
                Always allow
              </Button>
              <Button
                onClick={() => decide("confirm", "similar")}
              >
                Allow similar
              </Button>
              {req.editable && <Button onClick={startEdit}>Edit</Button>}
              <Button
                variant="danger"
                onClick={() => decide("reject", "")}
              >
                Reject
              </Button>
            </div>
          </div>
        ) : (
          <div className="dialog-actions" style={{ paddingLeft: 86 }}>
            <Button
              variant="primary"
              onClick={() => decide("confirm", "once")}
            >
              Allow once
            </Button>
            <Button onClick={() => decide("confirm", "always")}>
              Always allow
            </Button>
            <Button
              onClick={() => decide("confirm", "similar")}
            >
              Allow similar
            </Button>
            {req.editable && (
              <Button onClick={startEdit} title="Change the call's arguments, then allow it once">
                Edit
              </Button>
            )}
            <Button
              variant="danger"
              onClick={() => decide("reject", "")}
            >
              Reject
            </Button>
          </div>
        )}
        {/* Escape is global (``useHitl``) and does more than close the
            dialog, so it is said where the answer is given. */}
        <div className="hitl-esc-hint">
          {isEditing ? "Esc leaves the edit" : "Esc rejects all and stops"}
        </div>
      </div>
    </div>
  );
}

/** A phone, drawn in the text's colour. */
function PhoneGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="4" y="1.5" width="8" height="13" rx="1.8" />
      <path d="M7 12.2h2" strokeLinecap="round" />
    </svg>
  );
}

/** "igni → safety check" from the path the BE sends; "" when there is none. */
function agentPath(path: string[]): string {
  return path.filter(Boolean).join(" → ");
}
