import { useRef, type ReactNode, type Ref } from "react";

import type { RunPhase } from "../../chat/runPhase";
import type { WindowModel } from "../../clientState";
import { host } from "../../lib/host";
import type { IgniClient } from "../../protocol/client";
import { EditableInput, type EditableInputHandle } from "../EditableInput";
import { ComposerBar } from "./ComposerBar";
import type { ComposerActions, ComposerCatalog, ComposerHandle } from "./composerContract";
import { DISCONNECTED_PLACEHOLDER, MODE_UI } from "./modeUi";
import { COMPLETION_LIST_ID, ComposerPopupLayer, completionOptionId } from "./popups";
import { UploadChips } from "./UploadChips";
import { useComposerController } from "./useComposerController";
import { useComposerPopup, type ModelMenuRequest } from "./useComposerPopup";

export interface ComposerProps {
  /** Filled in with the composer's handle while it is mounted. */
  ref?: Ref<ComposerHandle>;
  client: IgniClient;
  connected: boolean;
  /** Typing stays open while not connected (the cloud reconnecting); sending waits. */
  editable?: boolean;
  /** The current turn's phase: Stop replaces Send while it is processing. */
  runPhase: RunPhase;
  /** The backend says the session has a run going: Stop replaces Send
   *  whatever the phase (``canStopSession``). */
  sessionActive?: boolean;
  catalog: ComposerCatalog;
  actions: ComposerActions;
  /** The window's model; the draft and its mode are its `ui.composer`. */
  windowModel: WindowModel;
  /** Current model name, shown as a picker chip next to Send. */
  model?: string;
  /** External request to open the model menu (the /model command). */
  modelMenuSignal?: ModelMenuRequest | null;
  /** Rendered inside the composer box, above the editor: the HITL
   *  approval form rises out of the input panel instead of floating. */
  hitlSlot?: ReactNode;
  /** Rendered under the composer box, inside its zone so it aligns with
   *  the input: the environment, folder, mode and session controls
   *  (`ComposerDock`). */
  dockSlot?: ReactNode;
  /** The product's name in the placeholder — a group can rebrand it.
   *  See `lib/theme.ts`. */
  brandName?: string;
}

/**
 * Claude-style composer: `/` command menu, `@` file mentions (BE-side
 * FileIndex), `$` shell mode badge, pasted code as pills, Up/Down input
 * history, send/stop button.
 */
export function Composer({
  ref,
  client,
  connected,
  editable = connected,
  runPhase,
  sessionActive = false,
  catalog,
  actions,
  windowModel,
  model,
  modelMenuSignal,
  hitlSlot,
  dockSlot,
  brandName = "igni",
}: ComposerProps) {
  const editorRef = useRef<EditableInputHandle>(null);
  const { controller, completion, attachments, paste, registry, dictation } = useComposerController({
    client,
    windowModel,
    catalog,
    onTyping: actions.onTyping,
    onSubmit: actions.onSubmit,
    editorRef,
    ref,
  });
  const popups = useComposerPopup({ client, modelMenuSignal, onOpen: completion.close });
  const keymap = controller.keymap();
  const { draft } = controller;
  const ui = MODE_UI[draft.mode];
  // On the cloud side a file is uploaded into the VM's workspace, and one
  // already there is attached through the mention menu.
  const cloud = host.onCloud;

  return (
    <div {...attachments.dropZoneProps}>
      <div className="composer">
        {hitlSlot && <div className="composer-hitl">{hitlSlot}</div>}
        <ComposerPopupLayer
          popups={popups}
          tools={catalog.tools}
          onTool={actions.onTool}
          onPickModel={actions.onPickModel}
          completion={completion}
          onChoose={(entry) => controller.applyChoice(entry)}
        />
        <UploadChips uploads={attachments.uploads} cloud={cloud} />
        <input {...attachments.fileInputProps} />
        <EditableInput
          ref={editorRef}
          value={draft.text}
          disabled={!connected && !editable}
          className={ui.className}
          placeholder={connected ? ui.placeholder(brandName) : DISCONNECTED_PLACEHOLDER}
          codePillLabel={(id) => registry.label(id)}
          onValueChange={(value, caret) => controller.changeValue(value, caret)}
          onKeyDown={(e) => {
            // Nothing is sent before the socket is back: the draft stays.
            if (!connected && e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              return;
            }
            keymap.handle(e);
          }}
          onPaste={(e) => paste.handle(e)}
          controls={completion.menu ? COMPLETION_LIST_ID : undefined}
          activeDescendant={
            completion.menu?.entries.length ? completionOptionId(completion.menu.active) : undefined
          }
        />
        <ComposerBar
          ui={ui}
          draftMode={draft.mode}
          popups={popups}
          onAttach={attachments.pick}
          onAttachFromWorkspace={cloud ? () => controller.startMention() : undefined}
          model={model}
          runPhase={runPhase}
          sessionActive={sessionActive}
          connected={connected}
          dictation={dictation}
          canDictate={connected || editable}
          canSend={controller.canSend}
          onSubmit={() => controller.submit()}
          onStop={actions.onStop}
        />
      </div>
      {dockSlot}
    </div>
  );
}
