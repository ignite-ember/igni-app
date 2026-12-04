// @vitest-environment jsdom
/**
 * "Trust this folder?" — the window's half of workspace trust.
 *
 * The three answers reach the backend as `set_workspace_trust`; a policy
 * refusal shows its reason and offers only OK (no way to trust); a failed
 * answer says why and leaves the dialog open.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import { CLICK_SHIELD_MS, ClickShield } from "../lib/clickShield";
import { WorkspaceTrustDialog } from "./WorkspaceTrustDialog";
import {
  isTrustStatus,
  trustFromPush,
  type WorkspaceTrustStatus,
} from "../workspaceTrust/model";

const asking: WorkspaceTrustStatus = {
  state: "ask",
  can_trust: true,
  reason: "You have not decided whether to trust this folder yet.",
  path: "/work/app",
  remote: "github.com/acme/app",
  policy_mode: "ask",
  gated: "project tools, hooks, workflows",
};

afterEach(() => {
  cleanup();
  ClickShield.lowerAll();
});

function rpcStub(result: unknown = asking) {
  return vi.fn(
    async (_method: string, _args?: unknown) => result,
  ) as unknown as (
    method: string,
    args?: Record<string, unknown>,
  ) => Promise<never>;
}

/** A client whose session-addressed call fails the test if reached. */
function clientOf(rpc: ReturnType<typeof rpcStub>) {
  const rpcInSession = vi.fn(async () => {
    throw new Error("answered in a named session");
  }) as unknown as (session: string, method: string, args?: Record<string, unknown>) => Promise<never>;
  return { rpc, rpcInSession };
}

describe("WorkspaceTrustDialog", () => {
  it("shows the folder and its git remote", () => {
    render(
      <WorkspaceTrustDialog
        client={clientOf(rpcStub())}
        status={asking}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText("Trust this folder?")).toBeTruthy();
    expect(screen.getByText("/work/app")).toBeTruthy();
    expect(screen.getByText("github.com/acme/app")).toBeTruthy();
  });

  it.each([
    ["Trust", "trust"],
    ["Don't trust", "distrust"],
    ["This time only", "once"],
  ])("%s answers %s", async (label, decision) => {
    const rpc = rpcStub();
    const onClose = vi.fn();
    render(
      <WorkspaceTrustDialog
        client={clientOf(rpc)}
        status={asking}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: label }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(rpc).toHaveBeenCalledWith("set_workspace_trust", { decision });
  });

  it("answers in the session it asked about, not the one bound since", async () => {
    const rpc = rpcStub();
    const rpcInSession = vi.fn(async () => asking) as unknown as (
      session: string,
      method: string,
      args?: Record<string, unknown>,
    ) => Promise<never>;
    const onClose = vi.fn();
    render(
      <WorkspaceTrustDialog
        client={{ rpc, rpcInSession }}
        status={asking}
        session="s-boot"
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Trust" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(rpcInSession).toHaveBeenCalledWith("s-boot", "set_workspace_trust", { decision: "trust" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("draws Trust as the kit's primary and the other answers as secondary", () => {
    render(<WorkspaceTrustDialog client={clientOf(rpcStub())} status={asking} onClose={() => undefined} />);
    const cls = (name: string) => screen.getByRole("button", { name }).className;
    expect(cls("Trust")).toContain("button--primary");
    expect(cls("Don't trust")).toContain("button--secondary");
    expect(cls("This time only")).toContain("button--secondary");
  });

  it("explains a policy refusal and offers no way to trust", () => {
    const refused = {
      ...asking,
      state: "untrusted" as const,
      can_trust: false,
      reason:
        "Your organisation only allows folders from approved git remotes.",
    };
    render(
      <WorkspaceTrustDialog
        client={clientOf(rpcStub())}
        status={refused}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText(refused.reason)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Trust" })).toBeNull();
    expect(screen.getByRole("button", { name: "OK" })).toBeTruthy();
  });

  it("keeps the dialog open and says why when the answer fails", async () => {
    const rpc = vi.fn(async () => {
      throw new Error("refused by policy");
    }) as unknown as (
      method: string,
      args?: Record<string, unknown>,
    ) => Promise<never>;
    const onClose = vi.fn();
    render(
      <WorkspaceTrustDialog
        client={clientOf(rpc)}
        status={asking}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Trust" }));
    await waitFor(() =>
      expect(screen.getByText("refused by policy")).toBeTruthy(),
    );
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("workspace trust push", () => {
  it("reads the status off its channel and nothing else", () => {
    expect(
      trustFromPush({
        type: "push_notification",
        channel: "workspace_trust_required",
        payload: asking,
      }),
    ).toEqual(asking);
    expect(
      trustFromPush({
        type: "push_notification",
        channel: "notifications_changed",
        payload: asking,
      }),
    ).toBeNull();
    expect(isTrustStatus({ state: "maybe", can_trust: true, path: "/x" })).toBe(
      false,
    );
  });
});

describe("after an answer", () => {
  it("a second press does not reach what lay beneath the dialog", async () => {
    vi.useFakeTimers();
    try {
      const beneath = vi.fn();
      const { rerender } = render(
        <>
          <button onClick={beneath}>Scheduled tasks</button>
          <WorkspaceTrustDialog client={clientOf(rpcStub())} status={asking} onClose={() => {}} />
        </>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Trust" }));
      await vi.advanceTimersByTimeAsync(0);
      rerender(<button onClick={beneath}>Scheduled tasks</button>);
      fireEvent.click(screen.getByRole("button", { name: "Scheduled tasks" }));
      expect(beneath).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(CLICK_SHIELD_MS);
      fireEvent.click(screen.getByRole("button", { name: "Scheduled tasks" }));
      expect(beneath).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

