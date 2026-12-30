/**
 * The project-folder picker in igni mobile, laid out as iOS's document
 * picker: a sheet that rises from the bottom, the folders of the chosen
 * one in an inset list with chevrons, each folder pushed in from the right
 * with its parent behind the back chevron (and a swipe from the left
 * edge), a search bar for the folder's own folders, a switch for hidden
 * ones, Home and Open in the toolbar at the foot, and a drag down on the
 * bar at the top to put it away.
 *
 * Folders come from the backend's `list_dirs`, as on the desktop
 * (DirectoryPicker), which keeps its own dialog. The sheet starts with
 * every folder down to the starting one already on the stack, so back
 * climbs above it.
 */

import { useEffect, useRef, useState } from "react";

import type { IgniClient } from "../protocol/client";
import { IosList, IosRow, IosScreen, IosSearchField, IosStack, IosSwitch, NavButton, type StackPage } from "./Ios";
import { FolderTile } from "./PhoneFiles";

interface DirListing {
  path: string;
  parent: string;
  dirs: string[];
  home: string;
  error: string;
}

const SHEET_MS = 320;

/** Whether `path` is written the Windows way (a drive, backslashes). */
function windowsPath(path: string): boolean {
  return /^[A-Za-z]:[\\/]?/.test(path) || (path.includes("\\") && !path.includes("/"));
}

/** Every folder from the top of the disk down to `path`, the top first. */
export function ancestors(path: string): string[] {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  if (windowsPath(path)) {
    const [drive = "C:", ...rest] = parts;
    const chain = [`${drive}\\`];
    let at = drive;
    for (const part of rest) {
      at = `${at}\\${part}`;
      chain.push(at);
    }
    return chain;
  }
  const chain = ["/"];
  let at = "";
  for (const part of parts) {
    at = `${at}/${part}`;
    chain.push(at);
  }
  return chain;
}

/** A folder inside `parent`. */
export function childPath(parent: string, name: string): string {
  const sep = windowsPath(parent) ? "\\" : "/";
  return parent.endsWith(sep) ? `${parent}${name}` : `${parent}${sep}${name}`;
}

/** What a folder is called on its screen and its back button. */
export function folderTitle(path: string, home: string): string {
  if (home && path === home) return "Home";
  const name = path.split(/[\\/]+/).filter(Boolean).pop();
  return name ?? path;
}

function HomeGlyph() {
  return (
    <svg width="24" height="22" viewBox="0 0 24 22" aria-hidden="true">
      <path d="M3 10.2 12 2.5l9 7.7M5.5 8.4V19a1 1 0 0 0 1 1h3.8v-6h3.4v6h3.8a1 1 0 0 0 1-1V8.4" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PhoneDirectoryPicker({
  client,
  title,
  initialPath,
  onSelect,
  onCancel,
}: {
  client: IgniClient;
  title: string;
  initialPath?: string;
  onSelect: (path: string) => void;
  onCancel: () => void;
}) {
  const [chain, setChain] = useState<string[] | null>(null);
  const [home, setHome] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [closing, setClosing] = useState(false);
  const [failed, setFailed] = useState("");
  const sheet = useRef<HTMLDivElement>(null);

  // Where to start: the session's folder, or the backend's home.
  useEffect(() => {
    let alive = true;
    client
      .rpc<DirListing>("list_dirs", { path: initialPath || "", show_hidden: false })
      .then((res) => {
        if (!alive) return;
        setHome(res.home);
        setChain(ancestors(res.path || res.home || "/"));
      })
      .catch((e) => alive && setFailed(String(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dismiss = (then: () => void) => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(then, SHEET_MS);
  };

  // A drag down on the sheet's top bar puts it away, as on iOS.
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    let y0: number | null = null;
    let last = 0;
    let lastT = 0;
    let vy = 0;
    const onStart = (e: TouchEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target?.closest(".ios-sheet-grabber, .ios-nav") || target.closest("button")) return;
      y0 = e.touches[0].clientY;
      last = y0;
      lastT = e.timeStamp;
      vy = 0;
    };
    const onMove = (e: TouchEvent) => {
      if (y0 === null) return;
      const y = e.touches[0].clientY;
      const dt = e.timeStamp - lastT;
      if (dt > 0) vy = (y - last) / dt;
      last = y;
      lastT = e.timeStamp;
      e.preventDefault();
      el.style.transition = "none";
      el.style.transform = `translateY(${Math.max(0, y - y0)}px)`;
    };
    const onEnd = () => {
      if (y0 === null) return;
      const dy = Math.max(0, last - y0);
      y0 = null;
      el.style.transition = "";
      el.style.transform = "";
      if (dy > 110 || vy > 0.6) dismiss(onCancel);
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  });

  const current = chain?.[chain.length - 1] ?? "";
  const cancel = () => dismiss(onCancel);

  const pages: StackPage[] = (chain ?? []).map((path, i) => ({
    key: path,
    render: (back) => (
      <FolderPage
        client={client}
        path={path}
        title={folderTitle(path, home)}
        prompt={i === (chain?.length ?? 0) - 1 ? title : undefined}
        back={i > 0 ? folderTitle(chain![i - 1], home) : undefined}
        onBack={i > 0 ? back : undefined}
        showHidden={showHidden}
        onShowHidden={setShowHidden}
        onOpen={(name) => setChain((now) => (now ? [...now, childPath(path, name)] : now))}
        onCancel={cancel}
      />
    ),
  }));

  return (
    <div className={`ios-sheet-overlay${closing ? " is-closing" : ""}`} onClick={cancel}>
      <div
        ref={sheet}
        className="ios-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ios-sheet-grabber" aria-hidden="true" />
        <div className="ios-sheet-body">
          {chain ? (
            <IosStack pages={pages} onPop={() => setChain((now) => (now && now.length > 1 ? now.slice(0, -1) : now))} />
          ) : (
            <IosScreen title="Folders" trailing={<NavButton onClick={cancel}>Cancel</NavButton>}>
              <div className="ios-empty" role="status">
                {failed ? (
                  <>
                    <strong>Can’t Open Folders</strong>
                    <span>{failed}</span>
                  </>
                ) : (
                  <>
                    <span className="ios-spinner" aria-hidden="true" />
                    <span>Loading</span>
                  </>
                )}
              </div>
            </IosScreen>
          )}
        </div>
        <div className="ios-sheet-toolbar">
          <button
            type="button"
            className="ios-toolbar-icon"
            aria-label="Go to Home"
            disabled={!home || current === home}
            onClick={() => setChain(ancestors(home))}
          >
            <HomeGlyph />
          </button>
          <button
            type="button"
            className="ios-prominent"
            disabled={!chain}
            onClick={() => dismiss(() => onSelect(current))}
          >
            {chain ? `Open “${folderTitle(current, home)}”` : "Open"}
          </button>
        </div>
      </div>
    </div>
  );
}

function FolderPage({
  client,
  path,
  title,
  prompt,
  back,
  onBack,
  showHidden,
  onShowHidden,
  onOpen,
  onCancel,
}: {
  client: IgniClient;
  path: string;
  title: string;
  prompt?: string;
  back?: string;
  onBack?: () => void;
  showHidden: boolean;
  onShowHidden: (next: boolean) => void;
  onOpen: (name: string) => void;
  onCancel: () => void;
}) {
  const [listing, setListing] = useState<DirListing | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    let alive = true;
    client
      .rpc<DirListing>("list_dirs", { path, show_hidden: showHidden })
      .then((res) => {
        if (!alive) return;
        setListing(res);
        setError(res.error || "");
      })
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
  }, [client, path, showHidden]);

  const term = query.trim().toLowerCase();
  const dirs = (listing?.dirs ?? []).filter((name) => !term || name.toLowerCase().includes(term));

  let body;
  if (error) {
    body = (
      <div className="ios-empty" role="status">
        <strong>Can’t Open This Folder</strong>
        <span>{error}</span>
      </div>
    );
  } else if (!listing) {
    body = (
      <div className="ios-empty" role="status">
        <span className="ios-spinner" aria-hidden="true" />
        <span>Loading</span>
      </div>
    );
  } else if (dirs.length === 0) {
    body = (
      <div className="ios-empty ios-empty--short" role="status">
        <strong>{term ? "No Results" : "No Folders"}</strong>
        {term && <span>for “{query.trim()}”</span>}
      </div>
    );
  } else {
    body = (
      <IosList icons>
        {dirs.map((name) => (
          <IosRow key={name} icon={<FolderTile />} title={name} chevron onClick={() => onOpen(name)} />
        ))}
      </IosList>
    );
  }

  return (
    <IosScreen title={title} back={back} onBack={onBack} trailing={<NavButton onClick={onCancel}>Cancel</NavButton>}>
      {prompt && <p className="ios-prompt">{prompt}</p>}
      <div className="ios-search-slot">
        <IosSearchField value={query} onChange={setQuery} placeholder="Search" label={`Search ${title}`} />
      </div>
      {body}
      <IosList>
        <IosRow
          title="Show Hidden Folders"
          trailing={<IosSwitch checked={showHidden} onChange={onShowHidden} label="Show hidden folders" />}
        />
      </IosList>
    </IosScreen>
  );
}
