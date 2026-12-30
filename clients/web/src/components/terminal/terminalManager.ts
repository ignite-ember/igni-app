/**
 * One chat's terminals, as tabs, living as long as the window rather
 * than as long as the pane that shows them.
 *
 * Hiding the dock, or showing another chat, only takes the pane away:
 * every shell keeps running and its xterm keeps taking output into its
 * buffer, so showing the chat again brings back the same tabs,
 * scrollback and cursor. Each tab's xterm draws into an element of its
 * own, which the pane moves into its host while the tab is the one
 * shown. The chat's shells are igni's: a window that just connected
 * lists them and reattaches, redrawing what each printed. A shell ends
 * when its tab is closed, when it exits by itself, or when its chat is
 * deleted; the window going ends none of them.
 */

import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";

import type { TerminalOpened } from "../../protocol/backendCallResults";
import type { ServerMessage } from "../../protocol/messages";
import { isMobileApp } from "../../mobile";
import { TerminalSession, type TerminalCalls, type TerminalPhase } from "./terminalSession";
import { parseTerminalEvent } from "./terminalWire";
import { readXtermLook } from "./xtermTheme";

/** How long a refused new tab's message stays up. */
export const NOTICE_MS = 4000;

/** One tab as the pane draws it. */
export interface TerminalTabView {
  key: number;
  label: string;
  phase: TerminalPhase;
}

export interface TerminalsSnapshot {
  tabs: readonly TerminalTabView[];
  activeKey: number | null;
  /** A passing message: a new tab igni refused (the eight-terminal cap). */
  notice: string | null;
}

class TerminalTab {
  readonly element: HTMLDivElement;
  readonly term: Terminal;
  readonly fit = new FitAddon();
  readonly session: TerminalSession;
  phase: TerminalPhase = { kind: "idle" };
  opened = false;
  started = false;
  /** The size igni was last told. */
  sent: { cols: number; rows: number } | null = null;

  constructor(
    readonly key: number,
    calls: TerminalCalls,
    onPhase: (tab: TerminalTab, phase: TerminalPhase) => void,
    onData: (tab: TerminalTab, data: string) => void,
    adopted?: TerminalOpened,
  ) {
    this.element = document.createElement("div");
    this.element.className = "terminal-screen";
    const look = readXtermLook();
    this.term = new Terminal({
      fontFamily: look.fontFamily,
      fontSize: 12,
      cursorBlink: true,
      scrollback: 5000,
      theme: look.theme,
    });
    this.term.loadAddon(this.fit);
    this.session = new TerminalSession(
      calls,
      {
        write: (text) => this.term.write(text),
        reset: () => this.term.reset(),
        size: () => ({ cols: this.term.cols, rows: this.term.rows }),
      },
      (phase) => onPhase(this, phase),
      adopted,
    );
    this.term.onData((data) => onData(this, data));
    if (adopted) this.lastShell = adopted.shell;
  }

  shellName(): string {
    const shell = this.phase.kind === "open" ? this.phase.shell : this.lastShell;
    return shell ? shell.slice(shell.lastIndexOf("/") + 1) : "Terminal";
  }

  /** The shell the tab last ran, kept for its label after it ends. */
  lastShell = "";
}

/** Labels for tabs by shell name, numbering repeats: zsh, zsh 2, bash. */
export function numberedLabels(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} ${n}`;
  });
}

/** What a chat's tabs tell the window: which terminal is shown, to keep in its workspace. */
export interface TerminalManagerHooks {
  /** The terminal the chat last showed, by its id: shown again when igni lists it. */
  preferred?: () => string | null;
  /** The shown terminal changed (``null``: none). */
  onActive?: (terminalId: string | null) => void;
}

export class TerminalManager {
  private tabs: TerminalTab[] = [];
  private activeKey: number | null = null;
  private notice: string | null = null;
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;
  private nextKey = 1;
  private online = false;
  /** Whether a tab was ever made or found: the first showing opens one
   *  only when the chat has none, later ones show what is there, even
   *  nothing. */
  private started = false;
  /** The pane was shown before igni said what the chat has running. */
  private wantsFirst = false;
  /** Whether igni said, on this connection, what the chat has running. */
  private synced = false;
  private syncing: Promise<void> | null = null;
  private reportedActive: string | null = null;
  private listeners = new Set<() => void>();
  private snap: TerminalsSnapshot = { tabs: [], activeKey: null, notice: null };

  constructor(
    private readonly calls: TerminalCalls,
    private readonly hooks: TerminalManagerHooks = {},
  ) {}

  // ── For React (useSyncExternalStore) ──────────────────────────────

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  readonly snapshot = (): TerminalsSnapshot => this.snap;

  // ── The connection ────────────────────────────────────────────────

  /** A server message; terminal pushes go to every tab, which keeps its own. */
  message(m: ServerMessage): void {
    const ev = parseTerminalEvent(m);
    if (ev) for (const tab of this.tabs) tab.session.event(ev);
  }

  connected(): void {
    this.online = true;
    this.synced = false;
    for (const tab of this.tabs) if (tab.started) tab.session.connected();
    void this.sync();
  }

  disconnected(): void {
    this.online = false;
    this.synced = false;
    for (const tab of this.tabs) tab.session.disconnected();
  }

  /** Ask igni what the chat has running, and give each shell the window
   *  has no tab for a tab of its own; they reattach when shown. */
  sync(): Promise<void> {
    this.syncing ??= this.listRunning().finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async listRunning(): Promise<void> {
    let running: readonly TerminalOpened[];
    try {
      running = (await this.calls.terminalList()).terminals;
    } catch {
      // An igni older than listing, or a call lost with its connection.
      running = [];
    }
    if (!this.online) return;
    const known = new Set(this.tabs.map((t) => t.session.knownId).filter(Boolean));
    const preferred = this.hooks.preferred?.() ?? null;
    for (const info of running) {
      if (known.has(info.terminalId)) continue;
      const tab = this.addTab(info);
      if (this.activeKey === null || info.terminalId === preferred) this.activeKey = tab.key;
    }
    this.synced = true;
    if (this.wantsFirst) {
      this.wantsFirst = false;
      if (!this.started) this.newTab();
    }
    this.changed();
  }

  // ── Tabs ──────────────────────────────────────────────────────────

  /** Open the first tab the first time the pane is shown, unless the
   *  chat has terminals of its own running. */
  ensureStarted(): void {
    if (this.started) return;
    if (this.synced) this.newTab();
    else this.wantsFirst = true;
  }

  /** A new tab, shown; its shell opens once the pane has given it a size. */
  newTab(): number {
    const tab = this.addTab();
    this.activeKey = tab.key;
    this.changed();
    return tab.key;
  }

  private addTab(adopted?: TerminalOpened): TerminalTab {
    this.started = true;
    const tab = new TerminalTab(
      this.nextKey++,
      this.calls,
      (t, phase) => this.phaseChanged(t, phase),
      (t, data) => t.session.input(data),
      adopted,
    );
    this.tabs.push(tab);
    return tab;
  }

  activate(key: number): void {
    if (this.activeKey === key || !this.find(key)) return;
    this.activeKey = key;
    this.changed();
  }

  /** Close a tab and its shell. */
  closeTab(key: number): void {
    const at = this.tabs.findIndex((t) => t.key === key);
    if (at < 0) return;
    const [tab] = this.tabs.splice(at, 1);
    tab.session.dispose();
    tab.term.dispose();
    tab.element.remove();
    if (this.activeKey === key) {
      this.activeKey = (this.tabs[at] ?? this.tabs[at - 1])?.key ?? null;
    }
    this.changed();
  }

  restart(key: number): void {
    this.find(key)?.session.restart();
  }

  // ── The pane ──────────────────────────────────────────────────────

  /** Show the active tab in ``host``: open its xterm there the first
   *  time, start its shell, fit it and give it the keyboard. */
  attach(host: HTMLElement): void {
    const tab = this.active();
    if (!tab) {
      host.replaceChildren();
      return;
    }
    if (tab.element.parentElement !== host) host.replaceChildren(tab.element);
    if (!tab.opened) {
      tab.term.open(tab.element);
      tab.opened = true;
    }
    tab.fit.fit();
    if (!tab.started) {
      tab.started = true;
      tab.sent = { cols: tab.term.cols, rows: tab.term.rows };
      if (this.online) tab.session.connected();
    } else {
      this.sendSize(tab);
      tab.term.refresh(0, tab.term.rows - 1);
    }
    // In igni mobile the keyboard comes up when the person taps the
    // terminal, not as soon as it opens.
    if (!isMobileApp()) tab.term.focus();
  }

  /** Refit the shown tab to its host; tell igni the size when it changed. */
  fitActive(): void {
    const tab = this.active();
    if (!tab?.opened) return;
    tab.fit.fit();
  }

  /** Tell igni the shown tab's size, if it moved since it was last told. */
  settleActive(): void {
    const tab = this.active();
    if (tab?.opened) this.sendSize(tab);
  }

  /** Re-theme every tab, shown or not. */
  retheme(): void {
    const look = readXtermLook();
    for (const tab of this.tabs) {
      tab.term.options.theme = look.theme;
      tab.term.options.fontFamily = look.fontFamily;
    }
  }

  /** The window is going: stop drawing, and leave every shell running for the chat. */
  dispose(): void {
    for (const tab of [...this.tabs]) {
      tab.session.release();
      tab.term.dispose();
    }
    this.tabs = [];
    this.activeKey = null;
    this.started = false;
    this.online = false;
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.noticeTimer = null;
    this.notice = null;
    this.changed();
  }

  private sendSize(tab: TerminalTab): void {
    const { cols, rows } = tab.term;
    if (tab.sent && tab.sent.cols === cols && tab.sent.rows === rows) return;
    tab.sent = { cols, rows };
    tab.session.resize(cols, rows);
  }

  private phaseChanged(tab: TerminalTab, phase: TerminalPhase): void {
    if (!this.find(tab.key)) return;
    tab.phase = phase;
    if (phase.kind === "open") {
      tab.lastShell = phase.shell;
      // A shell the list found while this tab's own open was answering
      // is this tab's: the other tab goes, the shell stays.
      for (const twin of this.tabs.filter((t) => t !== tab && t.session.knownId === phase.terminalId)) {
        this.drop(twin);
      }
    }
    // A new tab igni refused beside others (the cap on terminals per
    // window): drop it and say why for a moment, keeping the rest.
    if (
      phase.kind === "failed" &&
      phase.code === "refused" &&
      !tab.session.everOpened &&
      this.tabs.length > 1
    ) {
      this.showNotice(phase.message);
      this.closeTab(tab.key);
      return;
    }
    this.changed();
  }

  private showNotice(message: string): void {
    this.notice = message;
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => {
      this.noticeTimer = null;
      this.notice = null;
      this.changed();
    }, NOTICE_MS);
  }

  /** Take a tab away without ending its shell. */
  private drop(tab: TerminalTab): void {
    const at = this.tabs.indexOf(tab);
    if (at < 0) return;
    this.tabs.splice(at, 1);
    tab.session.release();
    tab.term.dispose();
    tab.element.remove();
    if (this.activeKey === tab.key) this.activeKey = (this.tabs[at] ?? this.tabs[at - 1])?.key ?? null;
  }

  private find(key: number): TerminalTab | undefined {
    return this.tabs.find((t) => t.key === key);
  }

  private active(): TerminalTab | undefined {
    return this.activeKey === null ? undefined : this.find(this.activeKey);
  }

  private changed(): void {
    const labels = numberedLabels(this.tabs.map((t) => t.shellName()));
    this.snap = {
      tabs: this.tabs.map((t, i) => ({ key: t.key, label: labels[i], phase: t.phase })),
      activeKey: this.activeKey,
      notice: this.notice,
    };
    const shown = this.active()?.session.knownId ?? null;
    if (shown !== this.reportedActive) {
      this.reportedActive = shown;
      this.hooks.onActive?.(shown);
    }
    for (const fn of this.listeners) fn();
  }
}
