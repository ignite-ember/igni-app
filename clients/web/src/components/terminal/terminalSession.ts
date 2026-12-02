/**
 * One terminal tab of one chat over the backend connection, without
 * React or xterm: when to open a shell or reattach to the one it has,
 * what to do with its output, and what a dropped connection or a shell
 * that ended means for the pane.
 *
 * A shell is the chat's, not the connection's: igni keeps it running
 * while the window shows another chat or its connection drops. When the
 * connection comes back (a VM that went to sleep, a node move, a
 * restart) the tab reattaches to the same shell and redraws what it
 * printed meanwhile; only when igni no longer has it (igni restarted)
 * does the tab open a new one, and say so in a dim line. A shell that
 * ends by itself stays ended until the person asks for another (Enter,
 * or the pane's button). A refusal — terminals turned off by policy, or
 * none on this igni — is shown once and not retried until the pane is
 * opened again.
 */

import type { TerminalAttached, TerminalOpened, TerminalsListed } from "../../protocol/backendCallResults";
import type { TerminalEvent } from "./terminalWire";

/** What the pane shows besides the shell's own text. */
export type TerminalPhase =
  | { kind: "idle" }
  | { kind: "opening" }
  | { kind: "open"; terminalId: string; shell: string; cwd: string }
  | { kind: "exited"; exitCode: number | null }
  /** ``final``: igni said there is no terminal here, so the next
   *  connection does not ask again. */
  | { kind: "failed"; message: string; final: boolean; code: string | null };

/** Where the session draws: xterm in the pane, a fake in tests. */
export interface TerminalScreen {
  /** The shell's output, as it came. */
  write(text: string): void;
  /** Clear the screen and its scrollback, before a replay redraws them. */
  reset(): void;
  /** The terminal's size now, in cells. */
  size(): { cols: number; rows: number };
}

/** The terminal calls of one chat: every one goes to that chat's terminals. */
export interface TerminalCalls {
  terminalOpen(cols: number, rows: number): Promise<TerminalOpened>;
  terminalList(): Promise<TerminalsListed>;
  terminalAttach(terminalId: string): Promise<TerminalAttached>;
  terminalInput(terminalId: string, data: string): Promise<void>;
  terminalResize(terminalId: string, cols: number, rows: number): Promise<void>;
  terminalClose(terminalId: string): Promise<void>;
}

/** Error codes that mean "no terminal here": not worth asking again
 *  on the next connection. ``unknown_method`` is an igni older than
 *  terminals. */
const FINAL_CODES = new Set(["refused", "unavailable", "unknown_method"]);

/** Error codes that mean igni no longer has the shell the tab names
 *  (``unknown_method``: an igni older than reattaching). */
const GONE_CODES = new Set(["not_found", "unknown_method"]);

/** The most output kept for a terminal whose open has not answered yet. */
const EARLY_OUTPUT_CAP = 256;

/** A line the pane writes itself, dimmed so it reads as not the shell's. */
export function dimLine(text: string): string {
  return `\r\n\x1b[2m${text}\x1b[0m\r\n`;
}

export function exitedLine(exitCode: number | null): string {
  return exitCode === null ? "[process exited]" : `[process exited with code ${exitCode}]`;
}

export const RECONNECTED_LINE = "[reconnected — new shell]";

/** The error's sentence, without the method name igni puts before it. */
function errorMessage(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).replace(/^terminal_(open|attach):\s*/, "");
}

function errorCode(e: unknown): string | null {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : null;
}

export class TerminalSession {
  private phase: TerminalPhase = { kind: "idle" };
  /** Bumped by every open, every reattach and every drop, so an answer
   *  the session has since moved past is recognised as stale. */
  private epoch = 0;
  /** Whether a shell was ever drawn here: one opened anew after igni
   *  lost it is announced as a reconnect. */
  private hadShell = false;
  /** The shell this tab is for, kept across a dropped connection so the
   *  next one reattaches to it. */
  private terminalId: string | null = null;
  /** Whether a shell was ever opened here. */
  get everOpened(): boolean {
    return this.hadShell;
  }

  /** The shell this tab is for, open or waiting to be reattached. */
  get knownId(): string | null {
    return this.terminalId;
  }

  /** Whether the connection is up, as last told. */
  private online = false;
  /** Output that arrived before ``terminal_open`` or ``terminal_attach`` answered. */
  private early: TerminalEvent[] = [];
  private disposed = false;

  constructor(
    private readonly calls: TerminalCalls,
    private readonly screen: TerminalScreen,
    private readonly onPhase: (phase: TerminalPhase) => void,
    /** A shell of the chat igni is already running, for this tab to reattach to. */
    adopted?: TerminalOpened,
  ) {
    if (adopted) this.terminalId = adopted.terminalId;
  }

  get current(): TerminalPhase {
    return this.phase;
  }

  /** The connection came up — or came back, behind the same socket. */
  connected(): void {
    this.online = true;
    if (this.phase.kind === "exited" || (this.phase.kind === "failed" && this.phase.final)) return;
    if (this.terminalId) void this.reattach();
    else void this.open(this.hadShell);
  }

  /** The connection dropped; igni keeps the shell for the next one. */
  disconnected(): void {
    this.online = false;
    if (this.phase.kind === "open" || this.phase.kind === "opening") {
      this.epoch += 1;
      this.early = [];
      this.set({ kind: "idle" });
    }
  }

  /** Start a new shell after the last one ended or could not start. */
  restart(): void {
    if (!this.online || this.phase.kind === "open" || this.phase.kind === "opening") return;
    this.terminalId = null;
    void this.open(false);
  }

  /** Keystrokes from xterm. Enter on an ended shell starts a new one. */
  input(data: string): void {
    if (this.phase.kind === "open") {
      void this.calls.terminalInput(this.phase.terminalId, data).catch(() => undefined);
    } else if (this.phase.kind === "exited" && data === "\r") {
      this.restart();
    }
  }

  /** The pane was resized to ``cols`` × ``rows`` cells. */
  resize(cols: number, rows: number): void {
    if (this.phase.kind !== "open") return;
    void this.calls.terminalResize(this.phase.terminalId, cols, rows).catch(() => undefined);
  }

  /** A push for some terminal; one that is not this tab's is ignored. */
  event(ev: TerminalEvent): void {
    if (this.phase.kind === "opening") {
      if (this.early.length < EARLY_OUTPUT_CAP) this.early.push(ev);
      return;
    }
    if (this.phase.kind !== "open" || ev.terminalId !== this.phase.terminalId) return;
    if (ev.channel === "terminal_output") {
      this.screen.write(ev.data);
      return;
    }
    this.terminalId = null;
    this.screen.write(dimLine(exitedLine(ev.exitCode)));
    this.set({ kind: "exited", exitCode: ev.exitCode });
  }

  /** The tab was closed: end the shell. */
  dispose(): void {
    this.release();
    if (this.terminalId) void this.calls.terminalClose(this.terminalId).catch(() => undefined);
  }

  /** The window is going: stop drawing, and leave the shell running for the chat. */
  release(): void {
    this.disposed = true;
    this.epoch += 1;
  }

  private async reattach(): Promise<void> {
    const terminalId = this.terminalId;
    if (!terminalId) return;
    const epoch = ++this.epoch;
    this.early = [];
    this.set({ kind: "opening" });
    try {
      const attached = await this.calls.terminalAttach(terminalId);
      if (epoch !== this.epoch) return;
      this.screen.reset();
      if (attached.scrollback) this.screen.write(attached.scrollback);
      this.hadShell = true;
      this.opened(attached.terminalId || terminalId, attached.shell, attached.cwd);
    } catch (e) {
      if (epoch !== this.epoch) return;
      const code = errorCode(e);
      if (GONE_CODES.has(code ?? "")) {
        // igni no longer has it: it restarted, or the shell ended while
        // nobody watched.
        this.terminalId = null;
        if (this.hadShell) {
          void this.open(true);
        } else {
          this.screen.write(dimLine(exitedLine(null)));
          this.set({ kind: "exited", exitCode: null });
        }
        return;
      }
      if (!this.online) {
        this.set({ kind: "idle" });
        return;
      }
      this.set({ kind: "failed", message: errorMessage(e), final: false, code });
    }
  }

  private async open(reconnect: boolean): Promise<void> {
    const epoch = ++this.epoch;
    this.early = [];
    this.set({ kind: "opening" });
    const { cols, rows } = this.screen.size();
    try {
      const opened = await this.calls.terminalOpen(cols, rows);
      if (epoch !== this.epoch) {
        // The connection dropped or the tab closed meanwhile; a shell
        // igni did start is closed rather than left running.
        if (opened.terminalId) void this.calls.terminalClose(opened.terminalId).catch(() => undefined);
        return;
      }
      if (!opened.terminalId) throw new Error("igni started no terminal");
      this.terminalId = opened.terminalId;
      this.hadShell = true;
      if (reconnect) this.screen.write(dimLine(RECONNECTED_LINE));
      this.opened(opened.terminalId, opened.shell, opened.cwd);
    } catch (e) {
      if (epoch !== this.epoch) return;
      const code = errorCode(e);
      const final = FINAL_CODES.has(code ?? "");
      // A call lost with its connection is not an answer: the next
      // connection tries again.
      if (!this.online && !final) {
        this.set({ kind: "idle" });
        return;
      }
      this.set({ kind: "failed", message: errorMessage(e), final, code });
    }
  }

  private opened(terminalId: string, shell: string, cwd: string): void {
    this.set({ kind: "open", terminalId, shell, cwd });
    const early = this.early;
    this.early = [];
    for (const ev of early) this.event(ev);
  }

  private set(phase: TerminalPhase): void {
    this.phase = phase;
    if (!this.disposed) this.onPhase(phase);
  }
}
