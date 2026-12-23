// @vitest-environment jsdom
/**
 * The chip's view of the policy: read on mount and again when the mode
 * moves; a refusal kept until the next pick or the mode moving; a set
 * mode's state taken from the answer.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PermissionModeState } from "../protocol/permissionModeState";
import type { ModePick } from "./runSettingsSwitcher";
import { useModePolicy } from "./useModePolicy";

const state = (mode: string) => PermissionModeState.parse({ mode, allowed: ["default", "plan"], locked_by: "group" })!;

function switcher(pick: ModePick) {
  return {
    readMode: vi.fn(async () => state("default")),
    pickMode: vi.fn(async () => pick),
  };
}

describe("useModePolicy", () => {
  it("reads the policy, and again when the mode moves", async () => {
    const s = switcher({ kind: "sent" });
    const { result, rerender } = renderHook(({ mode }) => useModePolicy(s, mode), { initialProps: { mode: "default" } });
    await waitFor(() => expect(result.current.state?.lockedBy).toBe("group"));
    rerender({ mode: "plan" });
    await waitFor(() => expect(s.readMode).toHaveBeenCalledTimes(2));
  });

  it("keeps a refusal until the next pick, and clears it when the mode moves", async () => {
    const s = switcher({ kind: "refused", reason: "not here" });
    const { result, rerender } = renderHook(({ mode }) => useModePolicy(s, mode), { initialProps: { mode: "default" } });
    act(() => result.current.pick("bypassPermissions"));
    await waitFor(() => expect(result.current.refusal).toBe("not here"));
    expect(s.pickMode).toHaveBeenCalledWith("default", "bypassPermissions");
    s.pickMode.mockResolvedValueOnce({ kind: "sent" });
    act(() => result.current.pick("plan"));
    expect(result.current.refusal).toBe("");
    s.pickMode.mockResolvedValueOnce({ kind: "refused", reason: "again" });
    act(() => result.current.pick("bypassPermissions"));
    await waitFor(() => expect(result.current.refusal).toBe("again"));
    rerender({ mode: "plan" });
    await waitFor(() => expect(result.current.refusal).toBe(""));
  });

  it("takes the state a set answers", async () => {
    const s = switcher({ kind: "set", state: state("plan") });
    const { result } = renderHook(() => useModePolicy(s, "default"));
    await waitFor(() => expect(result.current.state?.mode).toBe("default"));
    act(() => result.current.pick("plan"));
    await waitFor(() => expect(result.current.state?.mode).toBe("plan"));
  });
});
