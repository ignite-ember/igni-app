import { describe, expect, it, vi } from "vitest";

import { RpcError } from "../protocol/client";
import { RunSettingsSwitcher } from "./runSettingsSwitcher";

function setup(client: { switchModel?: unknown; handleCommand?: unknown; rpc?: unknown }) {
  const view = { info: vi.fn(), error: vi.fn() };
  const refreshStatus = vi.fn(async () => {});
  const switcher = new RunSettingsSwitcher({ client: client as never, view, refreshStatus });
  return { switcher, view, refreshStatus };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("RunSettingsSwitcher.pickModel", () => {
  it("shows the backend's acknowledgement and refreshes the footer", async () => {
    const { switcher, view, refreshStatus } = setup({
      switchModel: vi.fn(async () => ({ type: "info", text: "switched" })),
    });
    await switcher.pickModel("m2");
    expect(view.info).toHaveBeenCalledWith("switched");
    expect(refreshStatus).toHaveBeenCalled();
  });

  it("reports a refused switch in the transcript", async () => {
    const { switcher, view, refreshStatus } = setup({
      switchModel: vi.fn(async () => {
        throw new Error("no such model");
      }),
    });
    await switcher.pickModel("nope");
    expect(view.error).toHaveBeenCalledWith("Error: no such model");
    expect(refreshStatus).not.toHaveBeenCalled();
  });
});

describe("RunSettingsSwitcher.pickModeByCommand (a backend before set_permission_mode)", () => {
  it("does nothing for the mode already on", () => {
    const handleCommand = vi.fn(async () => ({}));
    setup({ handleCommand }).switcher.pickModeByCommand("plan", "plan");
    expect(handleCommand).not.toHaveBeenCalled();
  });

  it("sends the slash command that flips it, from the default when none is known", () => {
    const handleCommand = vi.fn(async () => ({}));
    setup({ handleCommand }).switcher.pickModeByCommand(undefined, "plan");
    expect(handleCommand).toHaveBeenCalledTimes(1);
  });

  it("reports a rejected switch through the view", async () => {
    const { switcher, view } = setup({
      handleCommand: vi.fn(async () => {
        throw new Error("refused");
      }),
    });
    switcher.pickModeByCommand("default", "plan");
    await flush();
    expect(view.error).toHaveBeenCalledWith("Mode switch failed: refused");
  });

  it("says why the organisation refused unchecked mode", async () => {
    const reason = "Error: unchecked is not allowed here: your organisation's group policy does not allow it (allow_unchecked).";
    const handleCommand = vi.fn(async () => ({ type: "command_result", kind: "error", content: reason }));
    const { switcher, view } = setup({ handleCommand });
    switcher.pickModeByCommand("default", "unchecked");
    await flush();
    expect(handleCommand).toHaveBeenCalledWith("/unchecked on");
    expect(view.error).toHaveBeenCalledWith(`Mode switch failed: ${reason}`);
  });

  it("says nothing when the switch went through", async () => {
    const handleCommand = vi.fn(async () => ({ type: "command_result", kind: "markdown", content: "ok" }));
    const { switcher, view } = setup({ handleCommand });
    switcher.pickModeByCommand("default", "unchecked");
    await flush();
    expect(view.error).not.toHaveBeenCalled();
  });
});

const STATE = { mode: "plan", started_in: "default", allowed: ["default", "plan", "acceptEdits"], locked_by: "group" };

describe("RunSettingsSwitcher.pickMode", () => {
  it("does nothing for the mode already on", async () => {
    const rpc = vi.fn();
    expect(await setup({ rpc }).switcher.pickMode("plan", "plan")).toEqual({ kind: "sent" });
    expect(await setup({ rpc }).switcher.pickMode(undefined, "default")).toEqual({ kind: "sent" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("switches with set_permission_mode and answers the state, then the footer catches up", async () => {
    const rpc = vi.fn(async () => STATE);
    const handleCommand = vi.fn();
    const { switcher, refreshStatus } = setup({ rpc, handleCommand });
    const outcome = await switcher.pickMode("default", "plan");
    expect(rpc).toHaveBeenCalledWith("set_permission_mode", { mode: "plan" });
    expect(outcome.kind).toBe("set");
    if (outcome.kind === "set") {
      expect(outcome.state.mode).toBe("plan");
      expect(outcome.state.lockedBy).toBe("group");
    }
    expect(refreshStatus).toHaveBeenCalled();
    expect(handleCommand).not.toHaveBeenCalled();
  });

  it("hands a policy refusal back, not to the transcript", async () => {
    const rpc = vi.fn(async () => {
      throw new RpcError("unchecked is not allowed here: your group's policy does not allow it", "mode_refused");
    });
    const { switcher, view } = setup({ rpc });
    expect(await switcher.pickMode("default", "unchecked")).toEqual({
      kind: "refused",
      reason: "unchecked is not allowed here: your group's policy does not allow it",
    });
    expect(view.error).not.toHaveBeenCalled();
  });

  it("falls back to the slash command on a backend without the method", async () => {
    const rpc = vi.fn(async () => {
      throw new RpcError("Unknown RPC method: set_permission_mode", "unknown_method");
    });
    const handleCommand = vi.fn(async () => ({ type: "command_result", kind: "markdown", content: "ok" }));
    const { switcher } = setup({ rpc, handleCommand });
    expect(await switcher.pickMode("default", "plan")).toEqual({ kind: "sent" });
    expect(handleCommand).toHaveBeenCalledWith("/plan on");
  });

  it("says any other failure in the transcript", async () => {
    const rpc = vi.fn(async () => {
      throw new RpcError("the session is gone", "not_found");
    });
    const { switcher, view } = setup({ rpc });
    expect(await switcher.pickMode("default", "plan")).toEqual({ kind: "failed" });
    expect(view.error).toHaveBeenCalledWith("Mode switch failed: the session is gone");
  });
});

describe("RunSettingsSwitcher.readMode", () => {
  it("reads the state, and nothing from a backend that cannot say", async () => {
    const ok = setup({ rpc: vi.fn(async () => STATE) });
    const state = await ok.switcher.readMode();
    expect(state?.allowed).toEqual(["default", "plan", "acceptEdits"]);
    expect(state?.startedIn).toBe("default");
    const old = setup({ rpc: vi.fn(async () => Promise.reject(new RpcError("Unknown RPC method", "unknown_method"))) });
    expect(await old.switcher.readMode()).toBeNull();
  });
});
