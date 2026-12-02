import { describe, expect, it, vi } from "vitest";

import { TerminalAttached, TerminalOpened, TerminalsListed } from "../../protocol/backendCallResults";
import { RpcError } from "../../protocol/client";
import { RECONNECTED_LINE, TerminalSession, exitedLine, type TerminalPhase } from "./terminalSession";

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(adopted?: TerminalOpened) {
  const written: string[] = [];
  const phases: TerminalPhase[] = [];
  let resets = 0;
  const calls = {
    terminalOpen: vi.fn(async (_cols: number, _rows: number) => new TerminalOpened("t1", "/bin/bash", "/w")),
    terminalList: vi.fn(async () => new TerminalsListed([])),
    terminalAttach: vi.fn(
      async (id: string): Promise<TerminalAttached> => new TerminalAttached(id, "/bin/bash", "/w", "earlier\r\n"),
    ),
    terminalInput: vi.fn(async (_id: string, _data: string) => {}),
    terminalResize: vi.fn(async (_id: string, _cols: number, _rows: number) => {}),
    terminalClose: vi.fn(async (_id: string) => {}),
  };
  const session = new TerminalSession(
    calls,
    {
      write: (t) => written.push(t),
      reset: () => {
        resets += 1;
        written.length = 0;
      },
      size: () => ({ cols: 90, rows: 20 }),
    },
    (p) => phases.push(p),
    adopted,
  );
  return { session, calls, written, phases, screen: () => written.join(""), resets: () => resets };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const output = (terminalId: string, data: string) => ({ channel: "terminal_output" as const, terminalId, data });

describe("TerminalSession", () => {
  it("keeps output that arrives before the open answers, for its own terminal", async () => {
    const { session, calls, screen } = setup();
    const open = deferred<TerminalOpened>();
    calls.terminalOpen.mockReturnValueOnce(open.promise);
    session.connected();
    session.event(output("t9", "hello "));
    session.event(output("other", "nope"));
    open.resolve(new TerminalOpened("t9", "", ""));
    await flush();
    expect(screen()).toBe("hello ");
    expect(session.current).toMatchObject({ kind: "open", terminalId: "t9" });
  });

  it("closes a shell whose open answered after the connection dropped", async () => {
    const { session, calls } = setup();
    const open = deferred<TerminalOpened>();
    calls.terminalOpen.mockReturnValueOnce(open.promise);
    session.connected();
    session.disconnected();
    expect(session.current.kind).toBe("idle");
    open.resolve(new TerminalOpened("late", "", ""));
    await flush();
    expect(calls.terminalClose).toHaveBeenCalledWith("late");
    expect(session.current.kind).toBe("idle");
  });

  it("an open lost with its connection is tried again on the next one", async () => {
    const { session, calls, screen } = setup();
    const open = deferred<TerminalOpened>();
    calls.terminalOpen.mockReturnValueOnce(open.promise);
    session.connected();
    // The socket closes under the call before the session hears of it.
    (session as unknown as { online: boolean }).online = false;
    open.reject(new Error("connection closed"));
    await flush();
    expect(session.current.kind).toBe("idle");
    session.connected();
    await flush();
    expect(session.current.kind).toBe("open");
    // No shell was had, so this is not a reconnect.
    expect(screen()).not.toContain(RECONNECTED_LINE);
  });

  it("a resync behind the same socket reattaches to the same shell and redraws it", async () => {
    const { session, calls, screen, resets } = setup();
    session.connected();
    await flush();
    session.event(output("t1", "before "));
    calls.terminalAttach.mockResolvedValueOnce(new TerminalAttached("t1", "/bin/bash", "/w", "before "));
    session.connected();
    await flush();
    expect(calls.terminalClose).not.toHaveBeenCalled();
    expect(calls.terminalOpen).toHaveBeenCalledTimes(1);
    expect(calls.terminalAttach).toHaveBeenCalledExactlyOnceWith("t1");
    expect(resets()).toBe(1);
    expect(screen()).toBe("before ");
    expect(session.current).toMatchObject({ kind: "open", terminalId: "t1" });
    expect(screen()).not.toContain(RECONNECTED_LINE);
  });

  it("after a dropped connection it reattaches and replays what the shell printed meanwhile", async () => {
    const { session, calls, screen } = setup();
    session.connected();
    await flush();
    session.disconnected();
    expect(session.knownId).toBe("t1");
    const attach = deferred<TerminalAttached>();
    calls.terminalAttach.mockReturnValueOnce(attach.promise);
    session.connected();
    // Output pushed before the answer is drawn after the replay.
    session.event(output("t1", "after"));
    attach.resolve(new TerminalAttached("t1", "/bin/bash", "/w", "while away\r\n"));
    await flush();
    expect(screen()).toBe("while away\r\nafter");
    expect(calls.terminalOpen).toHaveBeenCalledTimes(1);
  });

  it("opens a new shell, and says so, when igni no longer has the one it had", async () => {
    const { session, calls, screen } = setup();
    session.connected();
    await flush();
    session.disconnected();
    calls.terminalAttach.mockRejectedValueOnce(new RpcError("terminal_attach: no terminal 't1'", "not_found"));
    calls.terminalOpen.mockResolvedValueOnce(new TerminalOpened("t2", "/bin/bash", "/w"));
    session.connected();
    await flush();
    await flush();
    expect(session.current).toMatchObject({ kind: "open", terminalId: "t2" });
    expect(screen()).toContain(RECONNECTED_LINE);
  });

  it("an adopted shell reattaches on its first connection, and ended meanwhile shows as ended", async () => {
    const adopted = setup(new TerminalOpened("t7", "/bin/zsh", "/w"));
    adopted.session.connected();
    await flush();
    expect(adopted.calls.terminalAttach).toHaveBeenCalledExactlyOnceWith("t7");
    expect(adopted.calls.terminalOpen).not.toHaveBeenCalled();
    expect(adopted.screen()).toBe("earlier\r\n");
    expect(adopted.session.everOpened).toBe(true);

    const gone = setup(new TerminalOpened("t8", "/bin/zsh", "/w"));
    gone.calls.terminalAttach.mockRejectedValueOnce(new RpcError("terminal_attach: no terminal", "not_found"));
    gone.session.connected();
    await flush();
    expect(gone.session.current).toEqual({ kind: "exited", exitCode: null });
    expect(gone.calls.terminalOpen).not.toHaveBeenCalled();
  });

  it("a reattach that fails otherwise can be tried again with a new shell", async () => {
    const { session, calls } = setup(new TerminalOpened("t7", "", ""));
    calls.terminalAttach.mockRejectedValueOnce(new RpcError("terminal_attach: boom", "failed"));
    session.connected();
    await flush();
    expect(session.current).toEqual({ kind: "failed", message: "boom", final: false, code: "failed" });
    session.restart();
    await flush();
    expect(session.current).toMatchObject({ kind: "open", terminalId: "t1" });
  });

  it("a reattach lost with its connection waits for the next one", async () => {
    const { session, calls } = setup(new TerminalOpened("t7", "", ""));
    const attach = deferred<TerminalAttached>();
    calls.terminalAttach.mockReturnValueOnce(attach.promise);
    session.connected();
    (session as unknown as { online: boolean }).online = false;
    attach.reject(new Error("connection closed"));
    await flush();
    expect(session.current.kind).toBe("idle");
    expect(session.knownId).toBe("t7");
  });

  it("closing the tab ends its shell; the window going leaves it running", async () => {
    const closed = setup(new TerminalOpened("t7", "", ""));
    closed.session.dispose();
    expect(closed.calls.terminalClose).toHaveBeenCalledExactlyOnceWith("t7");

    const released = setup();
    released.session.connected();
    await flush();
    released.session.release();
    expect(released.calls.terminalClose).not.toHaveBeenCalled();
  });

  it("an answer without a terminal is a failure the next connection retries", async () => {
    const { session, calls } = setup();
    calls.terminalOpen.mockResolvedValueOnce(new TerminalOpened("", "", ""));
    session.connected();
    await flush();
    expect(session.current).toEqual({
      kind: "failed",
      message: "igni started no terminal",
      final: false,
      code: null,
    });
    session.connected();
    await flush();
    expect(session.current.kind).toBe("open");
  });

  it("an igni without terminals is final", async () => {
    const { session, calls } = setup();
    calls.terminalOpen.mockRejectedValueOnce(new RpcError("unknown method: terminal_open", "unknown_method"));
    session.connected();
    await flush();
    expect(session.current).toMatchObject({ kind: "failed", final: true });
  });

  it("does nothing with input, a resize or a restart while no shell runs", async () => {
    const { session, calls } = setup();
    session.input("x");
    session.resize(1, 1);
    session.restart();
    expect(calls.terminalInput).not.toHaveBeenCalled();
    expect(calls.terminalResize).not.toHaveBeenCalled();
    expect(calls.terminalOpen).not.toHaveBeenCalled();
    session.connected();
    await flush();
    session.restart();
    expect(calls.terminalOpen).toHaveBeenCalledTimes(1);
  });

  it("stays ended across a reconnect until asked", async () => {
    const { session, calls } = setup();
    session.connected();
    await flush();
    session.event({ channel: "terminal_exited", terminalId: "t1", exitCode: 0 });
    session.disconnected();
    session.connected();
    expect(calls.terminalOpen).toHaveBeenCalledTimes(1);
  });

  it("reports no phase after it is disposed", async () => {
    const { session, calls, phases } = setup();
    const open = deferred<TerminalOpened>();
    calls.terminalOpen.mockReturnValueOnce(open.promise);
    session.connected();
    session.dispose();
    const seen = phases.length;
    open.resolve(new TerminalOpened("t1", "", ""));
    await flush();
    expect(phases.length).toBe(seen);
    expect(calls.terminalClose).toHaveBeenCalledWith("t1");
  });

  it("words an exit with and without a code", () => {
    expect(exitedLine(0)).toBe("[process exited with code 0]");
    expect(exitedLine(null)).toBe("[process exited]");
  });
});
