/**
 * What the Files viewer is showing for the chat the window shows — the
 * open tabs, which is active, where the navigator is pointed, and how
 * far each file is scrolled.
 *
 * The tabs, the active file and the navigator are the chat's workspace
 * in the window's model (`ui.workspace`), kept per session as the draft
 * is: showing another chat shows its own (none for a chat that never
 * had any), coming back shows what was left there, and it lasts across
 * restarts as the window's other lasting fields do. Held above the
 * dock, so closing the dock keeps them. The scroll offsets are the
 * window's own, per chat, for as long as it is open.
 */

import { useCallback, useRef } from "react";

import { useWindowField, type WindowModel, type Workspace } from "../../../clientState";
import { parentDir } from "./fileTree";

export interface FilesSession {
  /** Open files, in the order opened. */
  tabs: string[];
  /** The file the viewer shows (``""`` for none). */
  activePath: string;
  /** The navigator's search box. */
  query: string;
  setQuery: (next: string) => void;
  setActive: (path: string) => void;
  /** Open a file (adds a tab if new) and show its folder. */
  open: (path: string) => void;
  /** Close a tab, falling back to a neighbour. */
  close: (path: string) => void;
  /** Per-file scroll offsets, surviving the dock's open and close. */
  scrollMemory: Map<string, number>;
}

export function useFilesSession(model: WindowModel): FilesSession {
  const workspace = useWindowField(model, "workspace");
  const session = useWindowField(model, "session");
  const scrollMemories = useRef(new Map<string, Map<string, number>>());
  let scrollMemory = scrollMemories.current.get(session);
  if (!scrollMemory) {
    scrollMemory = new Map();
    scrollMemories.current.set(session, scrollMemory);
  }

  // Each change reads the workspace as the model has it now, so two in
  // one event build on each other.
  const update = useCallback(
    (change: (current: Workspace) => Partial<Workspace>, debounce = false) => {
      const current = model.get("workspace");
      model.write("workspace", { ...current, ...change(current) }, { debounce });
    },
    [model],
  );

  const open = useCallback(
    (path: string) =>
      update((w) => ({
        files: w.files.includes(path) ? w.files : [...w.files, path],
        active_file: path,
        folder: parentDir(path) ? `${parentDir(path)}/` : "",
      })),
    [update],
  );

  const close = useCallback(
    (path: string) => {
      update((w) => {
        const at = w.files.indexOf(path);
        const files = w.files.filter((p) => p !== path);
        const active = w.active_file === path ? (files[at] ?? files[at - 1] ?? null) : w.active_file;
        return { files, active_file: active };
      });
      scrollMemory.delete(path);
    },
    [update, scrollMemory],
  );

  const setActive = useCallback((path: string) => update(() => ({ active_file: path || null })), [update]);
  // Typing in the navigator is held for the model's short pause.
  const setQuery = useCallback((next: string) => update(() => ({ folder: next }), true), [update]);

  return {
    tabs: workspace.files,
    activePath: workspace.active_file ?? "",
    query: workspace.folder,
    setQuery,
    setActive,
    open,
    close,
    scrollMemory,
  };
}
