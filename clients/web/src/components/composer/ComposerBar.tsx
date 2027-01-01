import { useEffect, useState } from "react";

import { canStopSession, type RunPhase } from "../../chat/runPhase";
import type { ComposerMode } from "../../clientState";
import { ArrowUpIcon, ChevronIcon, StopIcon } from "../Icons";
import { Button } from "../page/Button";
import { MicButton } from "./MicButton";
import type { ModeUi } from "./modeUi";
import type { ComposerPopupApi } from "./useComposerPopup";
import type { DictationApi } from "./useDictation";

/** The row under the editor: the tools and attach buttons, the mode
 *  badge, the model chip, the microphone, and Send — or Stop while the session has any
 *  run going: replying, waiting on an approval, or going on after one. */
export function ComposerBar({
  ui,
  draftMode,
  popups,
  onAttach,
  onAttachFromWorkspace,
  model,
  runPhase,
  sessionActive,
  connected,
  dictation = null,
  canDictate = connected,
  canSend,
  onSubmit,
  onStop,
}: {
  ui: ModeUi;
  draftMode: ComposerMode;
  popups: ComposerPopupApi;
  onAttach: () => void;
  /** The cloud side: `+` offers an upload from this computer into the
   *  cloud workspace, or a file already in it. */
  onAttachFromWorkspace?: () => void;
  model?: string;
  runPhase: RunPhase;
  /** The backend says the session has a run going (``canStopSession``). */
  sessionActive: boolean;
  connected: boolean;
  /** The microphone beside Send; none where there is no dictation. */
  dictation?: DictationApi | null;
  /** The editor takes text now. */
  canDictate?: boolean;
  canSend: boolean;
  onSubmit: () => void;
  onStop: () => void;
}) {
  const { popup } = popups;
  return (
    <div className="composer-bar">
      <button
        className={`slash-btn${popup.kind === "tools" || draftMode === "command" ? " open" : ""}`}
        title="Tools & commands"
        aria-label="Tools & commands"
        onClick={popups.toggleTools}
      >
        /
      </button>
      {onAttachFromWorkspace ? (
        <CloudAttachMenu onUpload={onAttach} onFromWorkspace={onAttachFromWorkspace} />
      ) : (
        <button className="slash-btn attach-btn" title="Attach files" aria-label="Attach files" onClick={onAttach}>
          +
        </button>
      )}
      {ui.badge && <span className={ui.badge.className}>{ui.badge.label}</span>}
      <span className="composer-hint">Enter to send · Shift+Enter newline · ↑ history</span>
      <div className="header-spacer" />
      {model && (
        <button className="chip composer-model" title="Switch model" onClick={popups.toggleModel}>
          {model} <ChevronIcon size={9} down />
        </button>
      )}
      {dictation && <MicButton dictation={dictation} disabled={!canDictate} />}
      {canStopSession(runPhase, sessionActive) ? (
        <Button
          variant="primary"
          size="sm"
          className="send-btn stop"
          label="Stop"
          title="Stop (Esc)"
          icon={<StopIcon />}
          onClick={onStop}
        />
      ) : (
        <button
          type="button"
          className="send-btn"
          title="Send"
          disabled={!connected || !canSend}
          onClick={onSubmit}
        >
          <ArrowUpIcon />
        </button>
      )}
    </div>
  );
}

/** The cloud side's `+`: two ways to attach, in a menu that rises from
 *  the button like the dock's. */
function CloudAttachMenu({ onUpload, onFromWorkspace }: { onUpload: () => void; onFromWorkspace: () => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  const run = (action: () => void) => () => {
    setOpen(false);
    action();
  };
  return (
    <div className="dock-menu-wrap">
      <button
        className={`slash-btn attach-btn${open ? " open" : ""}`}
        title="Attach files"
        aria-label="Attach files"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        +
      </button>
      {open && (
        <>
          <div className="dock-backdrop" onClick={() => setOpen(false)} />
          <div className="dropdown dock-menu" role="menu">
            <button type="button" role="menuitem" className="popup-item dock-action" onClick={run(onUpload)}>
              <span>Upload from this computer…</span>
            </button>
            <button type="button" role="menuitem" className="popup-item dock-action" onClick={run(onFromWorkspace)}>
              <span>Attach from your workspace…</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}
