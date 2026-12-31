/**
 * Host capability layer — adapts the FE to whatever runtime is
 * shelling it: a regular browser tab (the web client) or the Tauri
 * desktop client. The rest of the app
 * calls `host.openFile(path)` and doesn't need to know which one.
 *
 * Host detection is by feature, not user-agent:
 *
 *   • Tauri          → injects `window.__TAURI__` and (when our
 *                       desktop client wires the bridge) `__IGNI_HOST__.openFile`
 *   • Plain browser  → no native open available — fall back to the
 *                       in-app preview modal (driven by an onPreview
 *                       callback the caller supplies).
 *
 * Adding a new host = teach `detectHost()` to spot it and provide an
 * `openFile` that returns `true` after dispatching. No other code
 * needs to change.
 */

import { SpanKind, type ClientSpan } from "../telemetry/clientSpan";
import type { ClientTelemetry } from "../telemetry/clientTelemetry";

export type HostKind = "tauri" | "web";

interface NativeBridge {
  openFile?: (path: string) => unknown;
  revealInFolder?: (path: string) => unknown;
  /** Send a desktop notification (OS banner). When this returns
   *  truthy, the FE assumes the host took ownership of the surface;
   *  otherwise the FE shows its in-app toast as the fallback. */
  notify?: (payload: NotifyPayload) => unknown;
  /** Tauri-only: macOS Finder-style title bar — folder name plus
   *  an optional org as a middle-dot suffix. */
  setAppTitle?: (folder: string, org: string) => unknown;
  /** Tauri-only: open a link with the operating system. */
  openUrl?: (url: string) => unknown;
}

/** A link igni may open outside itself: absolute `https:` with a host
 *  and no credentials. The backend checks `host.app.open_external`'s
 *  URL first; this is the window's own check before it opens one. */
export function isOpenableLink(url: string): boolean {
  if (!url || /[\s\u0000-\u001f]/.test(url)) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    parsed.hostname !== "" &&
    parsed.username === "" &&
    parsed.password === ""
  );
}

export interface NotifyPayload {
  title: string;
  body?: string;
  /** Opaque token forwarded back to the FE when the user clicks the
   *  native notification. The FE attaches the meaning (e.g. open the
   *  Schedule panel and select task X). */
  data?: Record<string, unknown>;
}

/** The slice of Tauri's global API (`withGlobalTauri`) igni calls. */
interface TauriGlobal {
  core?: {
    invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
    /** What a command sends messages back on. */
    Channel?: new () => { onmessage: (message: unknown) => void };
  };
  window?: {
    getCurrentWindow?: () => {
      label?: string;
      startDragging?: () => Promise<void> | void;
    };
  };
}

declare global {
  interface Window {
    __TAURI__?: TauriGlobal;
    __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } };
    __IGNI_HOST__?: NativeBridge;
  }
}

/** The native menu items the desktop shell routes to the web UI. */
export const HOST_MENU_IDS = ["new_chat", "check_update"] as const;
export type HostMenuId = (typeof HOST_MENU_IDS)[number];

/** The `igni-host` CustomEvent's detail: `{type, payload}`. */
interface HostMenuEvent {
  type?: string;
  payload?: { id?: unknown };
}

/** The window event the desktop shell dispatches its menu items on. */
const HOST_EVENT = "igni-host";
const HOST_MENU_TYPE = "igni:menu";
/** The desktop shell was handed an `igni://` link for this window. */
const HOST_OPEN_LINK_TYPE = "igni:open-link";
/** The desktop shell's cloud switch changed (`igni-backend-state`). */
const HOST_BACKEND_STATE_TYPE = "igni:backend-state";
/** What started a connect to the cloud: the switch, another space, **Retry** or **Sign in**. */
type CloudConnectTrigger = "switch" | "space" | "retry" | "sign_in";

/** Header descendants that keep their own click rather than dragging. */
const DRAG_EXEMPT =
  "button, input, textarea, a, .chip, .file-pill, .file-pill-wrap";

function detectHost(): HostKind {
  if (typeof window === "undefined") return "web";
  if (window.__TAURI__ || window.__TAURI_INTERNALS__) return "tauri";
  return "web";
}

/**
 * Per-window identity, when the host has a concept of one.
 *
 * Tauri labels every webview window, and that label is what makes
 * two windows of ONE app instance distinguishable: they share an
 * origin, so they share `localStorage`, so without this they would
 * also share the persisted `client_id` — and therefore the session
 * each one is bound to, its composer draft, and its sidebar state.
 * See `clientState.ts`.
 *
 * Every other host shells exactly one view per bundle instance, so
 * they return `""` and callers keep their single-view behaviour.
 *
 * Read synchronously from the globals Tauri injects before any page
 * script runs — `getCurrentWindow()` when the global API is exposed
 * (`withGlobalTauri`), else the internals metadata.
 */
function detectViewKey(): string {
  if (typeof window === "undefined") return "";
  const w = window;
  try {
    const label = w.__TAURI__?.window?.getCurrentWindow?.()?.label;
    if (label) return label;
  } catch {
    /* getCurrentWindow throws outside a real Tauri webview — fall
       through to the internals metadata. */
  }
  return w.__TAURI_INTERNALS__?.metadata?.currentWindow?.label || "";
}

/** The side this window was loaded on: the desktop shell puts
 *  `side=cloud` in the URL of a window it points at the cloud relay. */
function loadedOnCloud(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location?.search ?? "").get("side") === "cloud";
}

export class Host {
  /** Cached host kind. We re-detect lazily while it is still
   *  ``"web"``, in case a shell's globals land after the FE bundle's
   *  first ``detectHost()`` runs at module init; once a non-web host
   *  is seen we never look back. */
  private _kind: HostKind;
  /** Cached window label — see `viewKey`. */
  private _viewKey = "";
  /** When the host can't natively open files, the FE shows this
   *  preview instead. Set once at app boot. */
  private fallback: ((path: string) => void) | null = null;
  /** Told of every file opened, whichever way it opened. */
  private openListeners = new Set<(path: string) => void>();
  /** The window's telemetry, which times the person's connect to the cloud. */
  private telemetry: ClientTelemetry | null = null;

  constructor() {
    this._kind = detectHost();
  }

  get kind(): HostKind {
    // Once we've identified a non-web host, stop re-detecting —
    // those bridges only get richer, never disappear. While still
    // "web", a later Tauri shim injection should still flip us
    // over to the right host.
    if (this._kind === "web") {
      const next = detectHost();
      if (next !== "web") this._kind = next;
    }
    return this._kind;
  }

  /** This view's identity within the host, or `""` when the host has
   *  only one view. Today that means the Tauri window label.
   *
   *  Re-detected while empty for the same reason `kind` is: a host
   *  shim can land after module init. Once a label is seen it never
   *  changes — a window keeps its label for its whole lifetime. */
  get viewKey(): string {
    if (!this._viewKey) this._viewKey = detectViewKey();
    return this._viewKey;
  }

  /** Register the in-app preview opener used by the web fallback. */
  setPreviewFallback(fn: (path: string) => void) {
    this.fallback = fn;
  }

  /** Be told whenever a file is opened — in the host's editor or the
   *  preview. The window's model keeps it as the file picked. */
  onOpen(fn: (path: string) => void): () => void {
    this.openListeners.add(fn);
    return () => {
      this.openListeners.delete(fn);
    };
  }

  /** `true` if the host can open files in something other than the
   *  built-in preview modal. Useful for tooltips. */
  get canOpenNatively(): boolean {
    return this.kind !== "web" && !this.onCloud;
  }

  /** Whether this window is on the desktop's cloud side. A path there is
   *  on the VM, so nothing opens or reveals it on this computer: the
   *  in-app preview, which the backend serves, stands in (design §5). */
  get onCloud(): boolean {
    return loadedOnCloud();
  }

  /**
   * Open ``path`` in whatever the host considers the right place.
   * Returns true if the open attempt was dispatched; false if we
   * fell back to the preview (or had nothing to do at all).
   */
  /**
   * Open an https link in the person's browser, as igni opens every
   * link outside it: the desktop app's opener, else a new tab with no
   * way back to this one. Refuses anything {@link isOpenableLink}
   * does not accept. Returns true if the open was dispatched.
   */
  async openExternal(url: string): Promise<boolean> {
    if (!isOpenableLink(url)) return false;
    try {
      const bridge = window.__IGNI_HOST__;
      if (this.kind === "tauri" && bridge?.openUrl) {
        await Promise.resolve(bridge.openUrl(url));
        return true;
      }
      // ``noopener`` makes ``window.open`` answer null whether or not
      // it opened, so there is nothing to read back.
      window.open(url, "_blank", "noopener,noreferrer");
      return true;
    } catch (e) {
      console.warn("host.openExternal failed for", this.kind, e);
      return false;
    }
  }

  /**
   * Surface a notification through the native host (the OS) when
   * a bridge is wired. Returns ``true`` if dispatched; ``false`` for
   * plain web (the caller should fall back to its in-app toast).
   *
   * Wiring per host:
   *   • ``__IGNI_HOST__.notify`` when the shell injected one
   *   • Tauri          → ``plugin:notification|notify`` (mac/Windows banner)
   */
  async notify(payload: NotifyPayload): Promise<boolean> {
    if (!payload?.title && !payload?.body) return false;
    try {
      const bridge = window.__IGNI_HOST__;
      if (bridge?.notify) {
        await Promise.resolve(bridge.notify(payload));
        return true;
      }
      switch (this.kind) {
        case "tauri": {
          const tauri = window.__TAURI__;
          if (tauri?.core?.invoke) {
            await tauri.core.invoke("plugin:notification|notify", {
              options: { title: payload.title, body: payload.body || "" },
            });
            return true;
          }
          break;
        }
        case "web":
          break;
      }
    } catch (e) {
      console.warn("host.notify failed for", this.kind, e);
    }
    return false;
  }

  /**
   * Stamp the host-aware CSS hooks (`data-host`, `data-platform`) on
   * the document. The Tauri shell sets them at page load, but does not
   * re-run that script when the loading view navigates to the app, so
   * the app re-stamps on mount. Idempotent.
   */
  stampPlatform(html: HTMLElement, platform: string = navigator.platform || ""): void {
    if (!window.__TAURI__) return;
    html.dataset.host = "tauri";
    const p = platform.toLowerCase();
    html.dataset.platform = /mac/.test(p) ? "mac" : /win/.test(p) ? "win" : "linux";
  }

  /** Be told of the desktop shell's native menu items. */
  onMenu(handler: (id: HostMenuId) => void): () => void {
    const listener = (e: Event) => {
      const detail = (e as CustomEvent<HostMenuEvent | null>).detail;
      if (detail?.type !== HOST_MENU_TYPE) return;
      const id = HOST_MENU_IDS.find((known) => known === String(detail.payload?.id ?? ""));
      if (id) handler(id);
    };
    window.addEventListener(HOST_EVENT, listener);
    return () => window.removeEventListener(HOST_EVENT, listener);
  }

  /**
   * Be told that the desktop shell has an `igni://` link waiting: one
   * followed while the app was running. The link itself is fetched with
   * `takeOpenLink`, so a window takes it once, whichever way it learnt.
   */
  onOpenLink(handler: () => void): () => void {
    const listener = (e: Event) => {
      const detail = (e as CustomEvent<{ type?: string } | null>).detail;
      if (detail?.type === HOST_OPEN_LINK_TYPE) handler();
    };
    window.addEventListener(HOST_EVENT, listener);
    return () => window.removeEventListener(HOST_EVENT, listener);
  }

  /** The `igni://` link the desktop shell is holding, taken (it is
   *  given out once), or `null`: none, or not the desktop app. The
   *  link is untrusted; `Arrivals.fromDeepLink` reads it. */
  async takeOpenLink(): Promise<string | null> {
    const invoke = window.__TAURI__?.core?.invoke;
    if (!invoke) return null;
    try {
      const link = await invoke("igni_take_open_link");
      return typeof link === "string" ? link : null;
    } catch {
      return null;
    }
  }

  /** The desktop window's title, Finder-style: the project folder's
   *  name, then the org after a middle dot. Nothing outside Tauri. */
  setAppTitle(projectDir: string, org: string): void {
    const setTitle = window.__IGNI_HOST__?.setAppTitle;
    if (typeof setTitle !== "function") return;
    const folder = projectDir ? projectDir.split(/[\\/]/).filter(Boolean).pop() || projectDir : "";
    try {
      setTitle(folder, org);
    } catch {
      /* shell unavailable: the title stays what the window was built with */
    }
  }

  /**
   * Make `el` drag the desktop window. A native listener calling
   * `startDragging` directly, because neither `data-tauri-drag-region`
   * nor `-webkit-app-region` is hit-tested reliably on an absolutely
   * positioned, near-transparent header. Interactive children keep
   * their clicks. Returns the unbind; a no-op outside Tauri.
   */
  bindDragRegion(el: HTMLElement): () => void {
    const tauriWindow = window.__TAURI__?.window;
    if (!tauriWindow?.getCurrentWindow) return () => {};
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (!target || target.closest(DRAG_EXEMPT)) return;
      e.preventDefault();
      try {
        void tauriWindow.getCurrentWindow?.().startDragging?.();
      } catch (err) {
        console.warn("[igni] startDragging failed", err);
      }
    };
    el.addEventListener("mousedown", onDown);
    return () => el.removeEventListener("mousedown", onDown);
  }

  // ── The cloud switch (desktop only) ───────────────────────────

  /** Time the person's connects to the cloud with ``telemetry``. While it
   *  is on, each is a span whose ``traceparent`` goes to the shell, which
   *  sends it on to igni server and the Fleet gateway: the click, the
   *  gateway's connect and the VM's wake are one trace. */
  traceConnectsWith(telemetry: ClientTelemetry | null): void {
    this.telemetry = telemetry;
  }

  /** ``command`` for a connect to the cloud, inside a ``cloud connect`` span
   *  whose ``traceparent`` the shell is given, while the telemetry is on. */
  private async connect(
    invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>,
    trigger: CloudConnectTrigger,
    command: string,
    args: Record<string, unknown> = {},
  ): Promise<unknown> {
    const telemetry = this.telemetry;
    const span = telemetry?.start("cloud connect", SpanKind.CLIENT, { "igni.cloud.trigger": trigger }) ?? null;
    try {
      return await invoke(command, { ...args, ...Host.traced(span) });
    } catch (e) {
      span?.fail("refused");
      throw e;
    } finally {
      span?.end();
      // A switch reloads this window onto the other side: hand the span
      // over now rather than with the next batch.
      if (span) void telemetry?.flush();
    }
  }

  /** The shell's trace arguments for ``span``: none without one. */
  private static traced(span: ClientSpan | null): { traceparent?: string } {
    return span ? { traceparent: span.traceparent() } : {};
  }

  private invoke(): ((cmd: string, args?: Record<string, unknown>) => Promise<unknown>) | null {
    return window.__TAURI__?.core?.invoke ?? null;
  }

  /** The shell's switch state now, or `null` outside the desktop app.
   *  Untyped; `BackendSnapshot.parse` reads it. */
  async backendState(): Promise<unknown> {
    const invoke = this.invoke();
    if (!invoke) return null;
    try {
      return await invoke("backend_state");
    } catch {
      return null;
    }
  }

  /** The desktop shell's backend starts since it was last asked (``igni_take_shell_spans``),
   *  for the telemetry; an empty list outside the desktop app. Untyped;
   *  ``ShellWatcher.parse`` reads it. */
  async takeShellSpans(): Promise<unknown> {
    const invoke = this.invoke();
    if (!invoke) return [];
    try {
      return await invoke("igni_take_shell_spans");
    } catch {
      return [];
    }
  }

  /** Be told whenever the shell's switch state changes. */
  onBackendState(handler: (raw: unknown) => void): () => void {
    const listener = (e: Event) => {
      const detail = (e as CustomEvent<{ type?: string; payload?: unknown } | null>).detail;
      if (detail?.type === HOST_BACKEND_STATE_TYPE) handler(detail.payload);
    };
    window.addEventListener(HOST_EVENT, listener);
    return () => window.removeEventListener(HOST_EVENT, listener);
  }

  /** Flip the app to `side`. Rejects with the shell's reason. */
  async switchBackend(side: "local" | "cloud"): Promise<void> {
    const invoke = this.invoke();
    if (!invoke) throw new Error("only the desktop app switches sides");
    if (side === "cloud") await this.connect(invoke, "switch", "switch_backend", { side });
    else await invoke("switch_backend", { side });
  }

  /** The person's cloud spaces: open one (every window goes to it), make,
   *  rename or delete one. Each rejects with the shell's or igni server's
   *  sentence. */
  async openSpace(space: string): Promise<void> {
    await this.connect(this.spacesInvoke(), "space", "open_space", { space });
  }

  async makeSpace(name: string, profileId: string): Promise<void> {
    await this.spacesInvoke()("make_space", { name, profileId });
  }

  async renameSpace(space: string, name: string): Promise<void> {
    await this.spacesInvoke()("rename_space", { space, name });
  }

  async deleteSpace(space: string): Promise<void> {
    await this.spacesInvoke()("delete_space", { space });
  }

  private spacesInvoke(): (cmd: string, args?: Record<string, unknown>) => Promise<unknown> {
    const invoke = this.invoke();
    if (!invoke) throw new Error("only the desktop app has cloud spaces");
    return invoke;
  }

  /** The needs-sign-in banner's **Sign in**. */
  async cloudSignIn(): Promise<void> {
    const invoke = this.invoke();
    if (!invoke) throw new Error("only the desktop app signs the cloud in");
    await this.connect(invoke, "sign_in", "cloud_sign_in");
  }

  /** The unreachable banner's **Retry**. */
  cloudRetry(): void {
    const invoke = this.invoke();
    if (invoke) void this.connect(invoke, "retry", "cloud_retry").catch(() => undefined);
  }

  /** Dismiss the shell's notice, or a refusal already handled. */
  dismissBackendNotice(): void {
    void this.invoke()?.("dismiss_backend_notice").catch(() => undefined);
  }

  /** This window's local runs and approvals, for the switch's badge. */
  reportLocalActivity(report: { session_id: string; runs: number; approvals: number }): void {
    void this.invoke()?.("report_local_activity", { report }).catch(() => undefined);
  }

  /** An account call on this computer's backend, while the window's own
   *  socket is the cloud's. `null` outside the desktop app. */
  accountRpc(method: string, args: Record<string, unknown> = {}): Promise<unknown> | null {
    const invoke = this.invoke();
    return invoke ? invoke("account_rpc", { method, args }) : null;
  }

  /** The desktop shell's update check, or `null` when this host has
   *  none and the backend should be asked instead. The answer is
   *  untyped; `UpdateInfo.parse` reads it. */
  checkUpdate(): Promise<unknown> | null {
    const invoke = window.__TAURI__?.core?.invoke;
    return invoke ? invoke("igni_check_update") : null;
  }

  async openFile(path: string): Promise<boolean> {
    if (!path) return false;
    for (const fn of this.openListeners) fn(path);
    try {
      switch (this.onCloud ? "web" : this.kind) {
        case "tauri": {
          const bridge = window.__IGNI_HOST__;
          if (bridge?.openFile) {
            await Promise.resolve(bridge.openFile(path));
            return true;
          }
          // Tauri injects __TAURI__ but our desktop client may not yet
          // have wired __IGNI_HOST__. Try the standard shell plugin.
          const tauri = window.__TAURI__;
          if (tauri?.core?.invoke) {
            await tauri.core.invoke("plugin:shell|open", { path });
            return true;
          }
          break;
        }
        case "web":
          break;
      }
    } catch (e) {
      console.warn("host.openFile failed for", this.kind, e);
    }
    // No native handler — fall back to the in-app preview.
    if (this.fallback) {
      this.fallback(path);
      return false;
    }
    return false;
  }
}

export const host = new Host();
