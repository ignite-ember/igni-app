// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { BackendSnapshot } from "../cloud/backendState";
import { shellSnapshot } from "../cloud/testing";
import { BackendBanner, type BackendActions } from "./BackendBanner";
import { SeverityIcon } from "./Icons";
import { WAKING_DELAY_MS, WakingOverlay } from "./WakingOverlay";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const snap = (o: Record<string, unknown> = {}) => BackendSnapshot.parse(shellSnapshot(o))!;

function actions(): BackendActions & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    signIn: vi.fn(async () => void calls.push("signIn")),
    retry: vi.fn(() => void calls.push("retry")),
    useThisComputer: vi.fn(async () => void calls.push("local")),
    dismiss: vi.fn(() => void calls.push("dismiss")),
  };
}

describe("BackendBanner", () => {
  it("draws nothing on a healthy side", () => {
    for (const o of [{}, { side: "cloud", state: "cloud_ready" }, { side: "cloud", state: "waking" }, { side: "cloud", state: "needs_desktop_sign_in" }]) {
      const { container } = render(<BackendBanner backend={snap(o)} actions={actions()} />);
      expect(container.textContent).toBe("");
      cleanup();
    }
    const { container } = render(<BackendBanner backend={null} />);
    expect(container.textContent).toBe("");
  });

  it("asks the person to sign the cloud in again, and the button does", async () => {
    const a = actions();
    render(<BackendBanner backend={snap({ side: "cloud", state: "cloud_needs_sign_in" })} actions={a} />);
    expect(screen.getByText("Your cloud igni needs you to sign in again.")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Sign in" })));
    expect(a.calls).toEqual(["signIn"]);
  });

  it("shows a failed sign-in's reason", async () => {
    const a = actions();
    a.signIn = vi.fn(async () => {
      throw new Error("igni server refused the cloud: group_local_only.");
    });
    render(<BackendBanner backend={snap({ side: "cloud", state: "cloud_needs_sign_in" })} actions={a} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/group_local_only/);
  });

  it("says a sign-in is being tried again, whatever the cloud's state meanwhile, and offers nothing to press", () => {
    for (const state of ["cloud_needs_sign_in", "cloud_ready"]) {
      render(
        <BackendBanner
          backend={snap({ side: "cloud", state, sign_in_retry: { attempt: 2, attempts: 4, retry_in_ms: 1000 } })}
          actions={actions()}
        />,
      );
      expect(screen.getByRole("status").textContent).toBe(
        "Signing in to your cloud igni didn't go through. Trying again (2 of 4)…",
      );
      expect(screen.queryByRole("button")).toBeNull();
      cleanup();
    }
  });

  it("follows igni in the VM retrying the session itself, with nothing to press, until it says otherwise", () => {
    const { rerender } = render(
      <BackendBanner backend={snap({ side: "cloud", state: "cloud_needs_sign_in", sign_in_waiting: true })} actions={actions()} />,
    );
    expect(screen.getByRole("status").textContent).toBe(
      "Your cloud igni is signing in. It keeps trying igni server on its own…",
    );
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<BackendBanner backend={snap({ side: "cloud", state: "cloud_needs_sign_in" })} actions={actions()} />);
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  it("shows why a sign-in gave up beside the Sign in it brings back", async () => {
    const a = actions();
    a.signIn = vi.fn(async () => {
      throw new Error("Couldn't sign your cloud igni in after 4 tries. igni server answered 504. Press Sign in to try again.");
    });
    const { rerender } = render(<BackendBanner backend={snap({ side: "cloud", state: "cloud_needs_sign_in" })} actions={a} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    rerender(
      <BackendBanner
        backend={snap({ side: "cloud", state: "cloud_needs_sign_in", sign_in_retry: { attempt: 4, attempts: 4, retry_in_ms: 9000 } })}
        actions={a}
      />,
    );
    rerender(<BackendBanner backend={snap({ side: "cloud", state: "cloud_needs_sign_in" })} actions={a} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/after 4 tries.*Press Sign in/);
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  it("offers Retry and Use this computer when the cloud is unreachable", async () => {
    const a = actions();
    render(<BackendBanner backend={snap({ side: "cloud", state: "cloud_unreachable", reason: "network" })} actions={a} />);
    expect(screen.getByText("Can't reach your cloud igni. Retrying…")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Use this computer" })));
    expect(a.calls).toEqual(["retry", "local"]);
  });

  it("offers no way to this computer when the mode is cloud", () => {
    render(<BackendBanner backend={snap({ side: "cloud", state: "cloud_unreachable", reason: "busy", can_use_local: false })} actions={actions()} />);
    expect(screen.getByText("Your cloud is busy. Retrying…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use this computer" })).toBeNull();
  });

  it("names a refusal and, back on this computer, can be dismissed", () => {
    const a = actions();
    render(<BackendBanner backend={snap({ side: "local", state: "refused", reason: "inactive" })} actions={a} />);
    expect(screen.getByRole("status").textContent).toMatch(/not active.*Using this computer instead\./);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(a.calls).toEqual(["dismiss"]);
  });

  it("keeps a refusal on the cloud side without a dismiss", () => {
    render(<BackendBanner backend={snap({ side: "cloud", state: "refused", reason: "not_licensed", can_use_local: false })} actions={actions()} />);
    expect(screen.getByRole("status").getAttribute("data-state")).toBe("refused");
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
  });

  it("says a blocked workspace needs an action by the administrator, with the gateway's sentence", () => {
    // The workspace could not start, and the gateway said what has to be done about it.
    const { rerender } = render(
      <BackendBanner
        backend={snap({
          side: "cloud",
          state: "cloud_unreachable",
          reason: "could_not_start",
          detail: "its snapshot was taken without its volume frozen",
          can_use_local: false,
        })}
        actions={actions()}
      />,
    );
    expect(screen.getByText("Your workspace needs an action by your administrator: its snapshot was taken without its volume frozen")).toBeTruthy();
    // A refusal this app has no words for says the same.
    rerender(
      <BackendBanner
        backend={snap({ side: "cloud", state: "refused", reason: "brand_new_reason", detail: "the workspace is blocked", can_use_local: false })}
        actions={actions()}
      />,
    );
    expect(screen.getByText("Your workspace needs an action by your administrator: the workspace is blocked")).toBeTruthy();
  });

  it("tells of a mode the organisation changed", () => {
    const { rerender } = render(<BackendBanner backend={snap({ notice: { kind: "moving_to_cloud", approvals: 1 } })} actions={actions()} />);
    expect(screen.getByRole("status").textContent).toMatch(/Switching when the current run ends\. 1 approval/);
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
    rerender(<BackendBanner backend={snap({ notice: { kind: "moved_to_local" } })} actions={actions()} />);
    expect(screen.getByRole("status").textContent).toMatch(/now runs igni on this computer/);
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeTruthy();
  });
  it.each([
    ["error", { side: "cloud", state: "cloud_unreachable", reason: "network" }, "tone-bad"],
    ["error", { side: "local", state: "refused", reason: "inactive" }, "tone-bad"],
    ["warning", { side: "cloud", state: "cloud_needs_sign_in" }, "tone-warn"],
    ["info", { notice: { kind: "moved_to_local" } }, "tone-info"],
  ] as const)("shows a %s by its badge's icon and its words, on the quiet surface", (severity, o, tone) => {
    const { container } = render(<BackendBanner backend={snap(o)} actions={actions()} />);
    const banner = container.querySelector<HTMLElement>(".backend-banner")!;
    expect(banner.classList.contains(tone)).toBe(true);
    expect(banner.getAttribute("role")).toBe("status");
    const badge = banner.querySelector(".backend-banner-badge")!;
    expect(badge.getAttribute("aria-hidden")).toBe("true");
    const icon = render(<SeverityIcon severity={severity} size={16} />).container.querySelector("path")!;
    expect(badge.querySelector("path")!.getAttribute("d")).toBe(icon.getAttribute("d"));
    expect(banner.firstElementChild).toBe(badge);
    expect(banner.querySelector(".backend-banner-text")!.textContent).not.toBe("");
  });
});

describe("WakingOverlay", () => {
  it("appears only once the socket has waited 800 ms without a welcome", () => {
    vi.useFakeTimers();
    const { rerender } = render(<WakingOverlay backend={snap({ side: "cloud", state: "waking" })} />);
    expect(screen.queryByText("Waking your cloud igni…")).toBeNull();
    act(() => vi.advanceTimersByTime(WAKING_DELAY_MS - 1));
    expect(screen.queryByText("Waking your cloud igni…")).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText("Waking your cloud igni…")).toBeTruthy();
    rerender(<WakingOverlay backend={snap({ side: "cloud", state: "cloud_ready" })} />);
    expect(screen.queryByText("Waking your cloud igni…")).toBeNull();
  });

  it("never flashes for a VM that answers in time", () => {
    vi.useFakeTimers();
    const { rerender } = render(<WakingOverlay backend={snap({ side: "cloud", state: "dialing" })} />);
    act(() => vi.advanceTimersByTime(300));
    rerender(<WakingOverlay backend={snap({ side: "cloud", state: "cloud_ready" })} />);
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.queryByText("Waking your cloud igni…")).toBeNull();
  });

  it("is never shown on this computer", () => {
    vi.useFakeTimers();
    render(<WakingOverlay backend={snap({ side: "local", state: "dialing" })} />);
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.queryByText("Waking your cloud igni…")).toBeNull();
  });

  it("shows at once while the gateway holds the wake in line, with where and why", () => {
    vi.useFakeTimers();
    const queued = (queue: Record<string, unknown>) => snap({ side: "cloud", state: "waking", queue });
    const { rerender } = render(<WakingOverlay backend={queued({ reason: "org_limit", position: 4, eta_s: null })} />);
    // No 800 ms wait: the person is told at once.
    expect(screen.getByText("Waiting for room — position 4")).toBeTruthy();
    expect(screen.getByText("Your organisation's limit on workspaces running at once is reached.")).toBeTruthy();
    expect(screen.queryByText("Waking your cloud igni…")).toBeNull();
    expect(screen.getByRole("status").getAttribute("data-queued")).toBe("true");

    rerender(<WakingOverlay backend={queued({ reason: "app_limit", position: 2, eta_s: 120 })} />);
    expect(screen.getByText("Waiting for room — position 2, about 2 min")).toBeTruthy();
    expect(screen.getByText("A limit your organisation set is reached.")).toBeTruthy();

    rerender(<WakingOverlay backend={queued({ reason: "profile_limit", position: 2, eta_s: 61 })} />);
    expect(screen.getByText("Waiting for room — position 2, about 2 min")).toBeTruthy();
    expect(screen.getByText("A limit your organisation set is reached.")).toBeTruthy();

    rerender(<WakingOverlay backend={queued({ reason: "memory", position: 1, eta_s: 30 })} />);
    expect(screen.getByText("Waiting for room — position 1, less than a minute")).toBeTruthy();
    expect(screen.getByText("The servers are full right now.")).toBeTruthy();

    rerender(<WakingOverlay backend={queued({ reason: "tenant_limit", position: 3, eta_s: null })} />);
    expect(screen.getByText("Waiting for room — position 3")).toBeTruthy();
    expect(screen.getByText("Your cloud is waiting for room.")).toBeTruthy();

    // Welcomed: gone.
    rerender(<WakingOverlay backend={snap({ side: "cloud", state: "cloud_ready" })} />);
    expect(screen.queryByRole("status")).toBeNull();
    // Never on this computer.
    rerender(<WakingOverlay backend={snap({ side: "local", state: "waking", queue: { reason: "org_limit", position: 1 } })} />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("goes back to the plain wake when the line ends without a welcome yet", () => {
    vi.useFakeTimers();
    const { rerender } = render(<WakingOverlay backend={snap({ side: "cloud", state: "waking", queue: { reason: "memory", position: 1 } })} />);
    expect(screen.getByText("Waiting for room — position 1")).toBeTruthy();
    act(() => vi.advanceTimersByTime(WAKING_DELAY_MS));
    rerender(<WakingOverlay backend={snap({ side: "cloud", state: "waking" })} />);
    expect(screen.getByText("Waking your cloud igni…")).toBeTruthy();
    expect(screen.queryByText(/Waiting for room/)).toBeNull();
  });
});

