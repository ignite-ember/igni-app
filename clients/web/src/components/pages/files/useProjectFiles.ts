/**
 * The project's files, as the flat list ``complete_files`` already serves
 * (the same index the ``@``-mention picker uses), from which
 * {@link fileTree} derives every folder level, plus the folders no file
 * lives in.
 *
 * Fetched when the connection opens, and again whenever igni pushes
 * ``files_changed`` (a file or folder came, went or moved, whoever did
 * it) or the window comes back into view. Those refetches are quiet:
 * the tree keeps showing the last list until the new one lands.
 *
 * Capped on purpose: the index is best-first and large trees are cut to
 * {@link FILE_INDEX_LIMIT}, which is exactly the "some entries may not
 * be listed — keep typing to narrow" the viewer shows. ``total`` says
 * whether the cut happened.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import type { IgniClient } from "../../../protocol/client";
import type { ServerMessage } from "../../../protocol/messages";

/** How many project paths to pull for the tree. Enough to browse any
 *  ordinary repo whole; a monorepo past this leans on the search box. */
export const FILE_INDEX_LIMIT = 4000;

/** How long a burst of ``files_changed`` pushes is gathered into one fetch. */
export const REFETCH_DEBOUNCE_MS = 150;

/** The push igni sends when the chat's project gained, lost or renamed a file or folder. */
export const FILES_CHANGED = "files_changed";

interface FileCompletions {
  matches: string[];
  total: number;
  /** Folders with no listed file; absent from an older igni. */
  directories?: string[];
}

interface FileIndex {
  matches: string[];
  total: number;
  directories: string[];
}

export interface ProjectFiles {
  paths: string[];
  /** Folders with no file in them (just made, or holding only ignored files). */
  folders: string[];
  /** The project's total file count; greater than ``paths.length`` when
   *  the index was cut to the limit. */
  total: number;
  loading: boolean;
  error: string;
  reload: () => void;
}

export function isFilesChanged(m: ServerMessage): boolean {
  return m.type === "push_notification" && m.channel === FILES_CHANGED;
}

export function useProjectFiles(client: IgniClient, connected: boolean): ProjectFiles {
  const [index, setIndex] = useState<FileIndex>({ matches: [], total: 0, directories: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const mounted = useRef(true);
  /** The newest fetch; an older answer landing late is dropped. */
  const latest = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const fetchIndex = useCallback(
    (quiet: boolean) => {
      const seq = ++latest.current;
      if (!quiet) {
        setLoading(true);
        setError("");
      }
      void client
        .rpc<FileCompletions>("complete_files", { query: "", limit: FILE_INDEX_LIMIT })
        .then((r) => {
          if (!mounted.current || seq !== latest.current) return;
          setIndex({ matches: r.matches ?? [], total: r.total ?? 0, directories: r.directories ?? [] });
          setError("");
        })
        .catch((e) => {
          if (mounted.current && seq === latest.current && !quiet) {
            setError(e instanceof Error ? e.message : String(e));
          }
        })
        .finally(() => {
          if (mounted.current && seq === latest.current) setLoading(false);
        });
    },
    [client],
  );

  const reload = useCallback(() => fetchIndex(false), [fetchIndex]);

  useEffect(() => {
    if (connected) reload();
  }, [connected, reload]);

  useEffect(() => {
    if (!connected) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refetch = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        fetchIndex(true);
      }, REFETCH_DEBOUNCE_MS);
    };
    const off = client.onEvent((m) => {
      if (isFilesChanged(m)) refetch();
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") refetch();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", refetch);
    return () => {
      off();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", refetch);
      if (timer !== null) clearTimeout(timer);
    };
  }, [client, connected, fetchIndex]);

  return {
    paths: index.matches,
    folders: index.directories,
    total: index.total,
    loading,
    error,
    reload,
  };
}
