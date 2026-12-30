/**
 * This window's model — the M its views bind to. The host owns it.
 *
 * `docs/HOST_OBJECT_MODEL.md`, *The UI is part of the model*: which page
 * this window is on, the panel over its chat, its sidebar, the preview,
 * what is selected, the composer, toasts, the dialog, where the
 * transcript is scrolled, whether the window has focus, and which
 * session it shows are fields of a model the backend keeps per window
 * (`igni_core.extensions.host.windows`). igni's own views are the
 * first client of that model: they read it through {@link useWindowField}
 * and change it through {@link WindowModel.write} — the same path an
 * extension's `host.ui` takes on the backend, so every change is a
 * signal whoever made it, and an extension's change arrives here as a
 * push the views apply exactly as their own.
 *
 * The model is not cached state beside the views; it is the views'
 * only state. `tests` hold that structurally: `viewState.test.ts`
 * forbids `useState` for anything this model describes.
 *
 * ## Responsive, and still the model's
 *
 * A write shows at once: it is held as *pending* and every view
 * re-renders from it. It is sent as the `window_model` RPC — composer
 * typing after the short pause it always had, everything else
 * immediately — with a token of this window's. The backend applies
 * writes in the order they reach it and pushes each change, with the
 * writer's token, to every window (`window_model_changed`). Then:
 *
 * - **Our own echo** clears the pending write; the pushed value is now
 *   the confirmed one.
 * - **Somebody else's change** (an extension, another window, another
 *   browser tab showing this same window) becomes
 *   the confirmed value. A pending write *not yet sent* — typing inside
 *   the pause — is dropped in its favour: what the model was told last
 *   wins. A pending write already sent stays on screen until its echo,
 *   which the backend necessarily ordered after the change that just
 *   arrived, so it then wins.
 *
 * Either way every window ends on the value the backend applied last.
 * A write the backend *refuses* (it did not fit the field's type) is
 * dropped and the model's value shows. A write that cannot reach the
 * backend at all — no connection, or a backend with no window model,
 * like the e2e fixtures' — is kept: the window goes on working, its
 * own model for the moment.
 */

import { useCallback, useSyncExternalStore } from "react";
import type { IgniClient } from "./protocol/client";
import type { PageRoute } from "./chat/pageStack";

/** The key every window used before client state was kept per backend. */
const LEGACY_CLIENT_ID_KEY = "ember-code:client-id";
/** `igni:client-id:<backend>[:<label>]` (design §4.4). */
const CLIENT_ID_PREFIX = "igni:client-id";

/** The label part of a key: none for the first window (`main`, which
 *  predates multi-window) and for a host with a single view (`""`). */
function labelSuffix(viewKey: string): string {
  return !viewKey || viewKey === "main" ? "" : `:${viewKey}`;
}

/**
 * Which `localStorage` slot holds this view's id on `backend`.
 *
 * `localStorage` is per-origin, so every Tauri window of one app
 * instance shares it. An unpartitioned key would hand all of them
 * the same `client_id` — and since the model holds *which session
 * this window is bound to*, a second window would open onto the
 * first one's chat and fight it over drafts and sidebar state.
 * Partitioning by the host's view key (the Tauri window label) gives
 * each window its own identity while keeping the model on the BE.
 *
 * It is partitioned by backend too: `local`, or `cloud-<12 hex>` for one
 * account on one gateway (the desktop shell hashes it, so a second
 * account never collides and no address is written here in clear). The
 * window model is kept by each backend, so a window has one id per side.
 *
 * In a browser every tab of one profile reads the same key, so the tabs
 * are one window: they show the same session and follow each other,
 * each with its own write tokens ({@link WindowModel}).
 *
 * Note for whoever wires up "New Window": labels must be stable
 * across app restarts, not minted fresh each launch. A random label
 * per launch means a window can never restore its model, and the
 * BE's store accrues a dead row set per window per run.
 */
export function storageKeyFor(viewKey: string, backend = "local"): string {
  return `${CLIENT_ID_PREFIX}:${backend}${labelSuffix(viewKey)}`;
}

/** The key the same window used before the per-backend keys. */
function legacyKeyFor(viewKey: string): string {
  return `${LEGACY_CLIENT_ID_KEY}${labelSuffix(viewKey)}`;
}

/** localStorage adapter; swap for the host's API in IDE clients. */
function readClientId(storageKey: string): string {
  try {
    return localStorage.getItem(storageKey) || "";
  } catch {
    return "";
  }
}

function writeClientId(storageKey: string, id: string): void {
  try {
    localStorage.setItem(storageKey, id);
  } catch {
    /* localStorage may be disabled — accept that the window's model
       won't be found again after a reload in that environment. */
  }
}

function newClientId(): string {
  const cr = (globalThis as { crypto?: Crypto }).crypto;
  if (cr && typeof cr.randomUUID === "function") return cr.randomUUID();
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** A nonce of this view's, for its write tokens: unique per tab, so two
 *  tabs of one window never share one. */
function viewNonce(): string {
  const cr = (globalThis as { crypto?: Crypto }).crypto;
  if (cr && typeof cr.randomUUID === "function") return cr.randomUUID().slice(0, 8);
  return Math.random().toString(36).slice(2, 10);
}

/**
 * This view's stable `client_id` on `backend` — the id its model is kept
 * under — minting one on first use.
 *
 * `viewKey` comes from `host.viewKey` — the Tauri window label, or
 * `""` on hosts that shell a single view. `backend` is the desktop
 * shell's `?backend=` (`local` everywhere else). The local id migrates
 * once from the key it was kept under before: it is copied, and the old
 * key is left for a release, so a downgrade still finds its windows.
 */
export function ensureClientId(viewKey = "", backend = "local"): string {
  const storageKey = storageKeyFor(viewKey, backend);
  let id = readClientId(storageKey);
  if (!id && backend === "local") {
    id = readClientId(legacyKeyFor(viewKey));
    if (id) writeClientId(storageKey, id);
  }
  if (!id) {
    id = newClientId();
    writeClientId(storageKey, id);
  }
  return id;
}

// ── The model's shape (the host schema's `ui` types) ─────────────

/** What igni itself opens over the chat: pick a folder and go, get
 *  through sign-in, glance at what is waiting, find in the conversation. */
export type PanelKind = "notifications" | "search" | "login" | "dir-picker" | "files";

/** `Panel`: what is open over the chat. One at a time — but a panel
 *  that is a step over the chat (the folder picker, chat search, signing
 *  in) can name in `params.beside` the work it leaves in view, where the
 *  window shows its work beside the chat ({@link WindowModel.keepWorkBeside}). */
export interface Panel {
  kind: PanelKind | string;
  params?: Record<string, unknown> | null;
}

/** The panels that show the window's work, the files and the inbox,
 *  rather than a step taken over the chat. */
export const WORK_PANELS: ReadonlySet<string> = new Set<PanelKind>(["files", "notifications"]);

/** The work panel in view: the one open, or the one the panel open over
 *  the chat keeps beside it; `null` for none. */
export function workInView(panel: Panel | null): string | null {
  if (!panel) return null;
  if (WORK_PANELS.has(panel.kind)) return panel.kind;
  const beside = panel.params?.beside;
  return typeof beside === "string" && WORK_PANELS.has(beside) ? beside : null;
}

/** At or below this window width the sidebar starts closed, and picking
 *  a session closes it. */
export const SIDEBAR_BREAKPOINT_PX = 700;

export interface Sidebar {
  open: boolean;
  /** Pixels; `null` for the stylesheet's own width. */
  width: number | null;
  /** The part in view: `links` or `sessions`. */
  section: "links" | "sessions" | null;
}

export interface Preview {
  path: string;
}

export interface Selection {
  /** The picked-out message, by its run id. */
  message_id: string | null;
  /** Text selected in the transcript. */
  text: string | null;
  /** The file last picked. */
  file: string | null;
}

export type ComposerMode = "chat" | "command" | "shell";

export interface Composer {
  text: string;
  /** The `@path` references in `text`. Derived; never written. */
  attachments: string[];
  mode: ComposerMode;
}

export interface ModelToast {
  id: string;
  text: string;
  kind: "info" | "success" | "warning" | "error" | string;
  body?: string | null;
  target?: PageRoute | null;
  /** The extension that showed it; `null` for igni. */
  source?: string | null;
  /** What it is about, when igni says: a `NotificationCategories` key. */
  category?: string | null;
}

export interface Dialog {
  id: string;
  /** `{kind: "update", …}` for igni's own; `{kind: "extension", title,
   *  body, buttons, input}` for an extension's `show_dialog`. */
  spec: Record<string, unknown>;
  source?: string | null;
}

export interface Scroll {
  /** The message at the top of the view, by its run id. */
  message_id: string | null;
  at_bottom: boolean;
}

/** What the dock shows for the session the window shows: that session's
 *  own open files, file tree and terminal tab. Kept per session by the
 *  model, as the draft is, so showing another chat shows its own. */
export interface Workspace {
  /** The files open as tabs, in the order opened. */
  files: string[];
  /** The file the viewer shows; `null` for none. */
  active_file: string | null;
  /** Where the file tree is: a folder (ending in `/`) or a search; `""` for the root. */
  folder: string;
  /** The terminal tab shown, by its `terminal_id`; `null` for none. */
  terminal: string | null;
}

export function emptyWorkspace(): Workspace {
  return { files: [], active_file: null, folder: "", terminal: null };
}

export interface WindowState {
  session: string;
  project_dir: string;
  route: PageRoute[];
  panel: Panel | null;
  sidebar: Sidebar;
  preview: Preview | null;
  selection: Selection;
  composer: Composer;
  toasts: ModelToast[];
  dialog: Dialog | null;
  scroll: Scroll;
  focused: boolean;
  workspace: Workspace;
}

export type WindowField = keyof WindowState;

/** The fields a view writes with {@link WindowModel.write}. Toasts and
 *  the dialog change through their own operations, so a stale list
 *  can never drop a toast somebody else just added. */
export type WritableField = Exclude<WindowField, "toasts" | "dialog">;

/** One change, as the backend pushes it (`window_model_changed`). */
export interface WindowChange {
  window: string;
  field: WindowField;
  value: unknown;
  rev: number;
  token: string;
  event?: string;
  item?: Record<string, unknown> | null;
  answer?: unknown;
}

/** What a window is before it has heard from its model. */
export function emptyWindowState(): WindowState {
  return {
    session: "",
    project_dir: "",
    route: [],
    panel: null,
    sidebar: { open: false, width: null, section: null },
    preview: null,
    selection: { message_id: null, text: null, file: null },
    composer: { text: "", attachments: [], mode: "chat" },
    toasts: [],
    dialog: null,
    scroll: { message_id: null, at_bottom: true },
    focused: false,
    workspace: emptyWorkspace(),
  };
}

const REFERENCE = /(?:^|(?<=\s))@(?!code:)(\S+)/g;

/** The `@path` references in a draft, in order, without repeats — the
 *  same rule as the backend's `references`. */
export function references(text: string): string[] {
  const seen: string[] = [];
  for (const m of text.matchAll(REFERENCE)) {
    if (!seen.includes(m[1])) seen.push(m[1]);
  }
  return seen;
}

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** The backend said no to the write itself, rather than not answering.
 *  A field the backend does not have yet (an older igni, say without
 *  `workspace`) is not a refusal of the value: the window keeps it. */
function isRefusal(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.startsWith("window_model:") &&
    !error.message.includes("model has no field")
  );
}

interface Pending {
  value: unknown;
  token: string;
  sent: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  send?: () => void;
}

/** Who made a change this window did not: another view of this same
 *  window (a second browser tab — every tab of a profile keeps the one
 *  id in `localStorage`), or somebody else (an extension, another
 *  window). */
export type ChangeOrigin = "sibling" | "elsewhere";

type RemoteListener = (change: WindowChange, origin: ChangeOrigin) => void;

export interface WriteOptions {
  /** Hold the network write for the store's pause, collapsing a burst
   *  (typing) into one. Only the composer asks for this. */
  debounce?: boolean;
  /** Tell the model even when the view already shows this value — for
   *  a value the model is about to lose, such as a draft carried onto a
   *  new session. */
  force?: boolean;
}

export class WindowModel {
  private confirmed: WindowState;
  /** The model's revision each confirmed field was last set at. A push
   *  or an answer older than that is about a value already replaced. */
  private revs = new Map<WindowField, number>();
  private pending = new Map<WindowField, Pending>();
  /** A draft typed while the backend could not be told (the socket
   *  closed), with the session it belongs to. The backend's copy is
   *  older: a hydrate on reconnect keeps this one and sends it. */
  private unsentDraft: { value: Composer; session: string } | null = null;
  private view: WindowState;
  private hydrated = false;
  /** Fields the backend has nothing lasting for — the view's defaults
   *  apply (`unset` in the hydrate answer). */
  private unsetFields: WindowField[] = [];
  private listeners = new Set<() => void>();
  private remoteListeners = new Set<RemoteListener>();
  /** How many times each field changed here, from either side. */
  private counts = new Map<WindowField, number>();
  private seq = 0;
  private localToast = 0;
  /** Each session's workspace as last seen here, so showing another
   *  session shows its own at once — before the model answers, and
   *  with no model at all. */
  private workspaces = new Map<string, Workspace>();
  /** The count of this view's last session write: an echo of a
   *  workspace written before it belongs to the session it left. */
  private sessionSeq = 0;
  /**
   * This view's own prefix for the tokens its writes carry: the window's
   * id and a nonce of this view's. Two browser tabs share the window id
   * (and so the model), and each counts its writes from 1, so a token of
   * the id and the count alone named both tabs' writes alike: a tab took
   * the other's change for its own echo — it never followed the other
   * onto a new chat, and dropped every event of it — and a pending write
   * was cleared by the other tab's write that happened to share its
   * count. F5 (igni-app #96, CHAT-027).
   */
  private readonly writer: string;
  /** Whether the window shows its work beside the chat, not over it
   *  ({@link keepWorkBeside}). */
  private workBeside = false;

  constructor(
    private client: IgniClient,
    public readonly clientId: string,
    private debounceMs = 250,
    /** `tauri` or `web` — `host.kind`. */
    private viewKind = "web",
    /** What the views show before the model answers. */
    initial: Partial<WindowState> = {},
  ) {
    this.confirmed = { ...emptyWindowState(), ...initial };
    this.view = this.confirmed;
    this.writer = `${clientId}#${viewNonce()}`;
  }

  // ── Reading ───────────────────────────────────────────────────

  /** The whole model as the views should show it: confirmed, with
   *  this window's pending writes over it. A new object on every
   *  change and the same one otherwise. */
  state(): WindowState {
    return this.view;
  }

  get<K extends WindowField>(field: K): WindowState[K] {
    return this.view[field];
  }

  /** How many times `field` changed — a counter a view can key on to
   *  hear "again", such as a link to the page already open. */
  changes(field: WindowField): number {
    return this.counts.get(field) ?? 0;
  }

  isHydrated(): boolean {
    return this.hydrated;
  }

  /** Lasting fields with nothing stored: the view's own defaults apply. */
  unset(): readonly WindowField[] {
    return this.unsetFields;
  }

  /** Be told whenever what {@link state} returns changes. */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Be told of each change somebody else made — an extension, another
   *  window, another tab of this one (`origin`) — after it is applied.
   *  For what a change *asks* of a view beyond rendering it: scroll
   *  there, switch to that session. */
  onRemote(fn: RemoteListener): () => void {
    this.remoteListeners.add(fn);
    return () => this.remoteListeners.delete(fn);
  }

  // ── The backend ───────────────────────────────────────────────

  /** Read the whole model, once the connection is up. A window that
   *  cannot (no backend model) keeps the empty one and works locally. */
  async hydrate(): Promise<void> {
    let resend: Composer | null = null;
    try {
      const answer = await this.client.rpc<{
        state: Partial<WindowState>;
        rev: number;
        unset?: WindowField[];
      }>("window_model", {
        op: "hydrate",
        window: this.clientId,
        // Which connection this window is on, and what kind of window
        // it is: `host.windows` is built from this, and learns the
        // window closed when that connection does.
        connection_id: this.client.clientId,
        kind: this.viewKind,
      });
      this.confirmed = { ...this.confirmed, ...(answer?.state ?? {}) };
      const unsent = this.unsentDraft;
      if (unsent && unsent.session === this.confirmed.session) {
        this.confirmed.composer = unsent.value;
        resend = unsent.value;
      } else {
        this.unsentDraft = null;
      }
      this.confirmed.workspace = { ...emptyWorkspace(), ...(this.confirmed.workspace ?? {}) };
      if (this.confirmed.session) this.workspaces.set(this.confirmed.session, this.confirmed.workspace);
      this.unsetFields = answer?.unset ?? [];
      for (const field of Object.keys(this.confirmed) as WindowField[]) {
        this.revs.set(field, answer?.rev ?? 0);
      }
    } catch {
      this.unsetFields = ["sidebar"];
    } finally {
      this.hydrated = true;
      this.recompute();
    }
    // The draft typed while unreachable reaches the backend now.
    if (resend && !this.pending.has("composer")) {
      this.write("composer", resend, { force: true });
    }
  }

  /** Apply a `window_model_changed` push. Pushes about other windows
   *  are ignored. */
  applyPush(change: WindowChange): void {
    if (change.window !== this.clientId) return;
    const own = Boolean(change.token) && change.token.startsWith(`${this.writer}#`);
    const fresh = change.rev > (this.revs.get(change.field) ?? -1);
    // Our own workspace, written for the session we have since left: it
    // is that session's, and already kept for it here.
    const left =
      change.field === "workspace" && own && Number(change.token.split("#").pop()) < this.sessionSeq;
    if (fresh && !own && change.field === "composer") this.unsentDraft = null;
    if (fresh && !left) {
      this.confirmed = { ...this.confirmed, [change.field]: change.value };
      if (change.field === "workspace" && this.confirmed.session) {
        this.workspaces.set(this.confirmed.session, change.value as Workspace);
      }
    }
    if (fresh) this.revs.set(change.field, change.rev);
    const pending = this.pending.get(change.field);
    if (pending) {
      if (pending.token === change.token) {
        this.pending.delete(change.field);
      } else if (!own && !pending.sent) {
        // Somebody else told the model something while we were still
        // pausing before telling it ours: theirs is the newer word.
        if (pending.timer) clearTimeout(pending.timer);
        this.pending.delete(change.field);
      }
    }
    // Our own echo is not news: the write already counted.
    if (!own && fresh) this.bump(change.field);
    this.recompute();
    if (!own && fresh) {
      const origin: ChangeOrigin = change.token.startsWith(`${this.clientId}#`) ? "sibling" : "elsewhere";
      for (const fn of this.remoteListeners) fn(change, origin);
    }
  }

  // ── Writing ───────────────────────────────────────────────────

  /** Change one field. Shown at once; told to the model now (or after
   *  the pause, with `debounce`). A write of what is already shown is
   *  nothing. */
  write<K extends WritableField>(
    field: K,
    value: WindowState[K],
    options: WriteOptions = {},
  ): void {
    let next: unknown = value;
    if (field === "composer") {
      const c = value as Composer;
      next = { text: c.text, mode: c.mode, attachments: references(c.text) };
    }
    if (same(this.view[field], next) && field !== "route" && !options.force) return;
    if (field === "session") {
      // The draft and the workspace are the session's. One still in its
      // pause belongs to the session being left: tell the model now,
      // before the move.
      this.sendNow("composer");
      this.sendNow("workspace");
      // The session being shown shows its own workspace at once; the
      // model's answer follows.
      this.pending.delete("workspace");
      this.confirmed = {
        ...this.confirmed,
        workspace: this.workspaces.get(next as string) ?? emptyWorkspace(),
      };
      this.bump("workspace");
    }
    if (field === "workspace") this.workspaces.set(this.view.session, next as Workspace);
    const previous = this.pending.get(field);
    if (previous?.timer) clearTimeout(previous.timer);
    const token = `${this.writer}#${++this.seq}`;
    if (field === "session") this.sessionSeq = this.seq;
    const entry: Pending = { value: next, token, sent: false, timer: null };
    this.pending.set(field, entry);
    this.bump(field);
    this.recompute();
    const send = () => {
      entry.timer = null;
      entry.sent = true;
      const sent = field === "composer" ? { text: (next as Composer).text, mode: (next as Composer).mode } : next;
      void this.client
        .rpc<{ rev: number }>("window_model", {
          op: "write",
          window: this.clientId,
          field,
          value: sent,
          token,
        })
        .then((answer) => this.confirmedAt(field, entry, answer?.rev ?? 0))
        .catch((error) => this.unconfirmed(field, entry, error));
    };
    entry.send = send;
    if (options.debounce) entry.timer = setTimeout(send, this.debounceMs);
    else send();
  }

  /** Say whether the window shows its work beside the chat rather than
   *  over it, as igni mobile's split screen does: the files or the inbox
   *  on one side, the chat on the other. While it does, a step opened
   *  over the chat ({@link openPanel}) keeps the work in view, and gives
   *  it back when it closes. */
  keepWorkBeside(on: boolean): void {
    this.workBeside = on;
  }

  /** Open `kind` over the chat, replacing whatever was open — except the
   *  work kept beside the chat, when {@link keepWorkBeside} says so. */
  openPanel(kind: PanelKind): void {
    const beside = this.workBeside && !WORK_PANELS.has(kind) ? workInView(this.get("panel")) : null;
    this.write("panel", beside ? { kind, params: { beside } } : { kind });
  }

  /** Close the panel; a step over the chat gives back the work it kept
   *  beside it while the window still shows its work so. */
  closePanel(): void {
    const open = this.get("panel");
    const beside = this.workBeside && open && !WORK_PANELS.has(open.kind) ? workInView(open) : null;
    this.write("panel", beside ? { kind: beside } : null);
  }

  /** Open `kind`, or close it when it is what is open. */
  togglePanel(kind: PanelKind): void {
    if (this.get("panel")?.kind === kind) this.closePanel();
    else this.openPanel(kind);
  }

  private sendNow(field: WindowField): void {
    const entry = this.pending.get(field);
    if (!entry || entry.sent || !entry.send) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.send();
  }

  /** Show a toast in this window. */
  toast(toast: Omit<ModelToast, "id" | "source">): void {
    void this.client
      .rpc("window_model", {
        op: "toast",
        window: this.clientId,
        value: toast,
        token: `${this.writer}#${++this.seq}`,
      })
      .catch((error) => {
        if (isRefusal(error)) return;
        // No model to tell: the window shows it on its own account.
        const shown: ModelToast = { id: `local-${++this.localToast}`, source: null, ...toast };
        this.local("toasts", [...this.confirmed.toasts, shown]);
      });
  }

  dismissToast(id: string): void {
    const remaining = this.confirmed.toasts.filter((t) => t.id !== id);
    if (id.startsWith("local-")) {
      this.local("toasts", remaining);
      return;
    }
    void this.client
      .rpc("window_model", {
        op: "dismiss_toast",
        window: this.clientId,
        value: id,
        token: `${this.writer}#${++this.seq}`,
      })
      .catch((error) => {
        if (!isRefusal(error)) this.local("toasts", remaining);
      });
  }

  /** Open one of igni's own dialogs (`spec.kind`, e.g. `update`). */
  openDialog(spec: Record<string, unknown>): void {
    void this.client
      .rpc("window_model", {
        op: "open_dialog",
        window: this.clientId,
        value: spec,
        token: `${this.writer}#${++this.seq}`,
      })
      .catch((error) => {
        if (!isRefusal(error)) this.local("dialog", { id: `local-${++this.localToast}`, spec, source: null });
      });
  }

  /** The person answered the open dialog — `null` for dismissed. The
   *  extension that asked gets the answer. */
  answerDialog(id: string, answer: unknown): void {
    if (id.startsWith("local-")) {
      this.local("dialog", null);
      return;
    }
    void this.client
      .rpc("window_model", {
        op: "answer_dialog",
        window: this.clientId,
        dialog_id: id,
        value: answer,
        token: `${this.writer}#${++this.seq}`,
      })
      .catch((error) => {
        if (!isRefusal(error)) this.local("dialog", null);
      });
  }

  /** Send any write still in its pause — before the page unloads. */
  flush(): void {
    for (const field of [...this.pending.keys()]) this.sendNow(field);
  }

  // ── Internals ─────────────────────────────────────────────────

  /**
   * The model took the write, at revision `rev`. Its answer and its push
   * can arrive in either order; whichever comes first settles the value,
   * and the revision keeps a later change somebody else made from being
   * overwritten by an answer that arrived after it.
   */
  private confirmedAt(field: WindowField, entry: Pending, rev: number): void {
    if (this.pending.get(field) !== entry) return;
    this.pending.delete(field);
    if (field === "composer") this.unsentDraft = null;
    if (rev > (this.revs.get(field) ?? -1)) {
      this.confirmed = { ...this.confirmed, [field]: entry.value };
      this.revs.set(field, rev);
    }
    this.recompute();
  }

  private unconfirmed(field: WindowField, entry: Pending, error: unknown): void {
    if (this.pending.get(field) !== entry) return;
    this.pending.delete(field);
    if (!isRefusal(error)) {
      // Not refused — unreachable. Keep what the person did.
      this.confirmed = { ...this.confirmed, [field]: entry.value };
      if (field === "composer") {
        this.unsentDraft = { value: entry.value as Composer, session: this.confirmed.session };
      }
    }
    this.bump(field);
    this.recompute();
  }

  private local<K extends WindowField>(field: K, value: WindowState[K]): void {
    this.confirmed = { ...this.confirmed, [field]: value };
    this.bump(field);
    this.recompute();
  }

  private bump(field: WindowField): void {
    this.counts.set(field, (this.counts.get(field) ?? 0) + 1);
  }

  private recompute(): void {
    const next: WindowState = { ...this.confirmed };
    for (const [field, entry] of this.pending) {
      (next as unknown as Record<string, unknown>)[field] = entry.value;
    }
    this.view = next;
    for (const fn of this.listeners) fn();
  }
}

/**
 * One field of the window's model, bound: the component re-renders
 * when that field changes and only then.
 */
export function useWindowField<K extends WindowField>(
  model: WindowModel,
  field: K,
): WindowState[K] {
  const subscribe = useCallback((fn: () => void) => model.subscribe(fn), [model]);
  const read = useCallback(() => model.get(field), [model, field]);
  return useSyncExternalStore(subscribe, read, read);
}

