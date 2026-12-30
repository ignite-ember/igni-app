// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { HITLRequest } from "../protocol/messages";
import type { NotifyInput } from "../notifications/notifier";
import { AskNotices, useAskNotices } from "./askNotices";

function ask(id: string, overrides: Partial<HITLRequest> = {}): HITLRequest {
  return {
    type: "hitl_request",
    requirement_id: id,
    tool_name: "run_shell_command",
    friendly_name: "Run shell",
    tool_args: { command: "make deploy" },
    details: "",
    agent_path: [],
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AskNotices", () => {
  it("is in front only when the window is shown and has the focus", () => {
    expect(AskNotices.inFront({ visibilityState: "visible", hasFocus: () => true })).toBe(true);
    expect(AskNotices.inFront({ visibilityState: "visible", hasFocus: () => false })).toBe(false);
    expect(AskNotices.inFront({ visibilityState: "hidden", hasFocus: () => true })).toBe(false);
  });

  it("asks to allow the call, or to approve it on the phone at the signing tier", () => {
    expect(AskNotices.notice(ask("a", { details: "Deploys the site" }))).toEqual({
      title: "Allow Run shell?",
      body: "Deploys the site",
      category: "approval",
      data: { requirement_id: "a" },
    });
    expect(AskNotices.notice(ask("b", { tier: 2, signed_from_tier: 2 }))).toMatchObject({
      title: "Approve Run shell on your phone",
      body: "igni is waiting, and this call needs your phone's signature.",
      category: "approval",
    });
  });

  it("raises each ask that opens while igni is not in front, once", () => {
    const first = AskNotices.step(new Set(), [ask("a")], false);
    expect(first.raise.map((r) => r.requirement_id)).toEqual(["a"]);
    const second = AskNotices.step(first.told, [ask("a"), ask("b")], false);
    expect(second.raise.map((r) => r.requirement_id)).toEqual(["b"]);
  });

  it("raises nothing while igni is in front, and does not raise those later", () => {
    const seen = AskNotices.step(new Set(), [ask("a")], true);
    expect(seen.raise).toEqual([]);
    expect(AskNotices.step(seen.told, [ask("a")], false).raise).toEqual([]);
  });

  it("forgets an ask once it is answered, so the same id opening again is new", () => {
    const told = AskNotices.step(new Set(), [ask("a")], false).told;
    const answered = AskNotices.step(told, null, false).told;
    expect(AskNotices.step(answered, [ask("a")], false).raise).toHaveLength(1);
  });
});

describe("useAskNotices", () => {
  it("hands the OS one notification per ask that opens while igni is away", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const notifier = { notify: vi.fn(async (_notice: NotifyInput) => {}) };
    let open: HITLRequest[] | null = null;
    const { rerender } = renderHook(() => useAskNotices(notifier, open));
    expect(notifier.notify).not.toHaveBeenCalled();
    open = [ask("a", { tier: 2, signed_from_tier: 2 })];
    rerender();
    open = [...open];
    rerender();
    expect(notifier.notify).toHaveBeenCalledTimes(1);
    expect(notifier.notify.mock.calls[0]?.[0].title).toBe("Approve Run shell on your phone");
  });

  it("stays quiet while igni is in front", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const notifier = { notify: vi.fn(async (_notice: NotifyInput) => {}) };
    let open: HITLRequest[] | null = null;
    const { rerender } = renderHook(() => useAskNotices(notifier, open));
    open = [ask("a")];
    rerender();
    expect(notifier.notify).not.toHaveBeenCalled();
  });
});
