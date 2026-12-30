/**
 * Files in igni mobile, in igni's own look, as its other pages are: the
 * project's or the folder's name as the page's bold title, the search
 * field under it, and the folders and files on one of igni's cards, each
 * with the desktop navigator's own icon on a neutral tile, the number of
 * items and a chevron. A folder is pushed in from the right and a file
 * over its folder, to read. Back is a swipe right, from anywhere, as on
 * the other pages, or Android's back button; VoiceOver has a Back button.
 *
 * It replaces the desktop's dock (FilesDock: tabs, a side tree, a
 * settings menu) in the mobile app only. The files are the same ones,
 * from the same calls; a file opened from a chat's link comes up on top.
 */

import { useEffect, useMemo, useRef, useState } from "react";

import type { ReactNode } from "react";

import type { IgniClient } from "../protocol/client";
import { CodeBracketIcon, FileIcon, FolderIcon } from "../components/Icons";
import { FileViewer } from "../components/pages/files/FileViewer";
import { classify, isReadable } from "../components/pages/files/fileKind";
import { parentDir, readQuery } from "../components/pages/files/fileTree";
import type { PrefsControl } from "../components/pages/files/useFilesPrefs";
import type { FilesSession } from "../components/pages/files/useFilesSession";
import { useFileBytes } from "../components/pages/files/useFileBytes";
import { useFileContents } from "../components/pages/files/useFileContents";
import { useProjectFiles, type ProjectFiles } from "../components/pages/files/useProjectFiles";
import type { LoadedBytes } from "../components/pages/files/useFileBytes";
import { IosList, IosRow, IosSearchField, IosStack, type StackPage } from "./Ios";
import { fileSize, quickLooks, showInQuickLook } from "./quickLook";
import {
  baseName,
  childCounts,
  codeLike,
  dirChain,
  folderRows,
  itemsLabel,
  kindLabel,
  locationLabel,
} from "./filesList";

type Screen = { kind: "dir" | "file"; path: string };

/** A row's icon: the desktop navigator's own, on igni's neutral tile. */
function FilesGlyph({ name, dir }: { name: string; dir: boolean }) {
  return (
    <span className="entity-glyph phone-files-glyph" aria-hidden="true">
      {dir ? <FolderIcon size={17} /> : codeLike(name) ? <CodeBracketIcon /> : <FileIcon size={17} />}
    </span>
  );
}

/**
 * One level of Files, laid out as igni's pages are: the title in bold on
 * its own row under the status bar, the search field (if any) under it,
 * both on the system material, with what scrolls passing under them.
 * There is no back button to see (a swipe right goes back); VoiceOver
 * and a keyboard still find one.
 */
function FilesScreen({
  title,
  back,
  onBack,
  search,
  className = "",
  children,
}: {
  title: string;
  back?: string;
  onBack?: () => void;
  search?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`ios-screen phone-files-screen${className ? ` ${className}` : ""}`}>
      {onBack && (
        <button type="button" className="phone-files-back" onClick={onBack}>
          Back to {back}
        </button>
      )}
      <div className="phone-files-scroll">
        <header className="phone-files-head">
          <h1 className="phone-files-title">{title}</h1>
          {search && <div className="phone-files-search">{search}</div>}
        </header>
        {children}
      </div>
    </section>
  );
}

/** The stack that shows `file` over its own folder, or else the folders
 *  down to `folder` (the window model's, where Files was left). */
function stackFor(file: string, folder: string): Screen[] {
  const dirs: Screen[] = dirChain(file ? parentDir(file) : folder).map((path) => ({ kind: "dir", path }));
  return file ? [...dirs, { kind: "file", path: file }] : dirs;
}

export function FolderTile() {
  return (
    <svg className="ios-folder-tile" width="34" height="28" viewBox="0 0 34 28" aria-hidden="true">
      <path d="M2 5.5A3.5 3.5 0 0 1 5.5 2h7.3c1 0 1.9.4 2.6 1.1L17.5 5H28.5A3.5 3.5 0 0 1 32 8.5V9H2Z" fill="var(--ios-folder-back)" />
      <rect x="2" y="7.5" width="30" height="18.5" rx="3.5" fill="var(--ios-folder)" />
    </svg>
  );
}

export function PhoneFiles({
  client,
  connected,
  session,
  prefs,
  rootTitle = "Files",
}: {
  client: IgniClient;
  connected: boolean;
  session: FilesSession;
  prefs: PrefsControl;
  /** The root's title: the project folder's name. */
  rootTitle?: string;
}) {
  const project = useProjectFiles(client, connected);
  const counts = useMemo(() => childCounts(project.paths, project.folders), [project.paths, project.folders]);
  // The way down is this sheet's own; where it ends is the window
  // model's folder (`workspace.folder`, the desktop navigator's too), so
  // Files opens again where it was left.
  const [stack, setStack] = useState<Screen[]>(() => stackFor(session.activePath, readQuery(session.query).dir));
  const here = [...stack].reverse().find((screen) => screen.kind === "dir")?.path ?? "";
  const { query: folderQuery, setQuery: setFolder } = session;
  useEffect(() => {
    if (readQuery(folderQuery).dir !== here) setFolder(here ? `${here}/` : "");
    // Only a move here writes; the model's own changes come in through activePath.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [here]);

  // A file opened from elsewhere (a link in the chat) comes up on top;
  // a file over a file swaps it, as reading one link and then the next.
  useEffect(() => {
    const path = session.activePath;
    if (!path) return;
    setStack((now) => {
      const top = now[now.length - 1];
      if (top.kind === "file" && top.path === path) return now;
      const base = top.kind === "file" ? now.slice(0, -1) : now;
      return [...base, { kind: "file", path }];
    });
  }, [session.activePath]);

  const titleOf = (screen: Screen) => (screen.path ? baseName(screen.path) : rootTitle);

  const pop = () => {
    const top = stack[stack.length - 1];
    if (top.kind === "file") session.setActive("");
    setStack((now) => (now.length > 1 ? now.slice(0, -1) : now));
  };

  const openDir = (path: string) => setStack((now) => [...now, { kind: "dir", path }]);

  const pages: StackPage[] = stack.map((screen, i) => ({
    key: `${screen.kind}:${screen.path}`,
    render: (back) => {
      const below = i > 0 ? titleOf(stack[i - 1]) : undefined;
      return screen.kind === "dir" ? (
        <FolderScreen
          project={project}
          counts={counts}
          dir={screen.path}
          title={titleOf(screen)}
          rootTitle={rootTitle}
          back={below}
          onBack={i > 0 ? back : undefined}
          onOpenDir={openDir}
          onOpenFile={session.open}
        />
      ) : (
        <FileScreen
          client={client}
          path={screen.path}
          prefs={prefs}
          scrollMemory={session.scrollMemory}
          onOpenFile={session.open}
          back={below ?? rootTitle}
          onBack={back}
        />
      );
    },
  }));

  return (
    <div className="phone-files">
      <IosStack pages={pages} onPop={pop} anywhere />
    </div>
  );
}

function FolderScreen({
  project,
  counts,
  dir,
  title,
  rootTitle,
  back,
  onBack,
  onOpenDir,
  onOpenFile,
}: {
  project: ProjectFiles;
  counts: ReadonlyMap<string, number>;
  dir: string;
  title: string;
  rootTitle: string;
  back?: string;
  onBack?: () => void;
  onOpenDir: (path: string) => void;
  onOpenFile: (path: string) => void;
}) {
  const [query, setQuery] = useState("");
  const { rows, capped } = useMemo(
    () => folderRows(project.paths, project.folders, counts, dir, query),
    [project.paths, project.folders, counts, dir, query],
  );
  const searching = query.trim() !== "";
  const total = counts.get(dir) ?? 0;

  let body;
  if (project.error) {
    body = (
      <div className="ios-empty" role="status">
        <strong>Can’t Show Files</strong>
        <span>{project.error}</span>
      </div>
    );
  } else if (project.loading && project.paths.length === 0) {
    body = (
      <div className="ios-empty" role="status">
        <span className="ios-spinner" aria-hidden="true" />
        <span>Loading</span>
      </div>
    );
  } else if (rows.length === 0) {
    body = (
      <div className="ios-empty" role="status">
        <strong>{searching ? "No Results" : "No Items"}</strong>
        {searching && <span>for “{query.trim()}”</span>}
      </div>
    );
  } else {
    body = (
      <>
        <IosList icons>
          {rows.map((row) => (
            <IosRow
              key={`${row.kind}:${row.path}`}
              icon={<FilesGlyph name={row.name} dir={row.kind === "dir"} />}
              title={row.name}
              subtitle={
                searching
                  ? locationLabel(row.path, rootTitle)
                  : row.kind === "dir"
                    ? itemsLabel(counts.get(row.path) ?? 0)
                    : kindLabel(row.name)
              }
              chevron={row.kind === "dir"}
              onClick={() => (row.kind === "dir" ? onOpenDir(row.path) : onOpenFile(row.path))}
            />
          ))}
        </IosList>
        <p className="ios-list-note">
          {capped
            ? "More items than shown. Search to narrow."
            : searching
              ? itemsLabel(rows.length)
              : itemsLabel(total)}
        </p>
      </>
    );
  }

  return (
    <FilesScreen
      title={title}
      back={back}
      onBack={onBack}
      search={<IosSearchField value={query} onChange={setQuery} placeholder="Search" label={`Search ${title}`} />}
    >
      {body}
    </FilesScreen>
  );
}

/** One file, to read: its name as the title, the file under it, or, in
 *  the iOS app, Quick Look for what the web view cannot draw. Files
 *  shows it over its folder; a chat, over the chat (`PhoneArtifact`). */
export function FileScreen({
  client,
  path,
  prefs,
  scrollMemory,
  onOpenFile,
  back,
  onBack,
}: {
  client: IgniClient;
  path: string;
  prefs: PrefsControl;
  /** Where each file was scrolled to, kept as the reader moves between them. */
  scrollMemory: Map<string, number>;
  /** A link in the file to another one. */
  onOpenFile: (path: string) => void;
  back: string;
  onBack: () => void;
}) {
  const kind = classify(path);
  // In the iOS app, what the web view cannot show opens in Quick Look.
  const looks = quickLooks(path);
  const loaded = useFileContents(client, isReadable(kind) && !looks ? path : "");
  const bytesKind = kind === "image" || kind === "pdf" || looks;
  const loadedBytes = useFileBytes(client, bytesKind ? path : "");
  return (
    <FilesScreen title={baseName(path)} back={back} onBack={onBack} className="phone-files-screen--file">
      <div className="phone-file-viewer">
        {looks ? (
          <QuickLookFile path={path} loaded={loadedBytes} onClosed={onBack} />
        ) : (
        <FileViewer
          path={path}
          file={loaded.file}
          loading={loaded.loading}
          error={loaded.error}
          // A phone is too narrow to scroll code sideways.
          wordWrap
          tabSize={prefs.tabSize}
          renderMarkdown={prefs.renderMarkdown}
          empty=""
          scrollMemory={scrollMemory}
          bytes={loadedBytes.bytes}
          bytesLoading={loadedBytes.loading}
          bytesError={loadedBytes.error}
          onOpenFile={onOpenFile}
        />
        )}
      </div>
    </FilesScreen>
  );
}

/** A file Quick Look shows. It opens by itself once its bytes are in, as
 *  a tap in the Files app opens one, and closing it goes back to where
 *  the person was; the card under it opens it again, or says why not. */
function QuickLookFile({ path, loaded, onClosed }: { path: string; loaded: LoadedBytes; onClosed: () => void }) {
  const { bytes, loading, error } = loaded;
  const ready = bytes.path === path && !!bytes.data;
  const [failed, setFailed] = useState("");
  const opened = useRef(false);

  const open = (first: boolean) => {
    setFailed("");
    showInQuickLook(path, bytes.data).then(
      () => {
        if (first) onClosed();
      },
      (e: unknown) => setFailed(e instanceof Error ? e.message : String(e)),
    );
  };

  useEffect(() => {
    if (!ready || opened.current) return;
    opened.current = true;
    open(true);
    // Once per file: the card's button opens it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const note = error || failed || (ready ? `${kindLabel(path)} · ${fileSize(bytes.size)}` : loading ? "Loading…" : "");
  return (
    <div className="phone-quicklook">
      <span className="phone-quicklook-icon" aria-hidden="true">
        <FileIcon size={40} />
      </span>
      <p className="phone-quicklook-name">{baseName(path)}</p>
      <p className={`phone-quicklook-note${error || failed ? " is-error" : ""}`} role={error || failed ? "alert" : undefined}>
        {note}
      </p>
      {ready && (
        <button type="button" className="phone-quicklook-open" onClick={() => open(false)}>
          Open
        </button>
      )}
    </div>
  );
}
