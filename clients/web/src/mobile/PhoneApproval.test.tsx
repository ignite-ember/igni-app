// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { HITLRequest } from "../protocol/messages";
import { signingWords } from "./approval";
import { PhoneApproval } from "./PhoneApproval";

const signing = vi.hoisted(() => ({
  result: true,
  calls: [] as Array<{ id: string; stamp: unknown; decision: unknown }>,
  state: { busy: null as string | null, error: null as { slug: string; text: string } | null },
}));

vi.mock("./approvals", () => ({
  useApprovals: () => signing.state,
  signRequest: async (id: string, stamp: unknown, decision: unknown) => {
    signing.calls.push({ id, stamp, decision });
    return signing.result;
  },
}));
vi.mock("./mobileApp", async (original) => ({ ...(await original<object>()), phonePlatform: () => "ios" }));

afterEach(() => {
  cleanup();
  signing.result = true;
  signing.calls = [];
  signing.state = { busy: null, error: null };
});

function ask(overrides: Partial<HITLRequest> = {}): HITLRequest {
  return {
    type: "hitl_request",
    requirement_id: "r1",
    tool_name: "Bash",
    friendly_name: "Bash",
    tool_args: { command: "ls -la" },
    details: "",
    agent_path: [],
    ...overrides,
  };
}

const button = (name: string) => screen.getByRole("button", { name });

describe("PhoneApproval", () => {
  it("asks about the tool, shows the command and allows it once", () => {
    const onResolve = vi.fn();
    render(<PhoneApproval requirements={[ask()]} onResolve={onResolve} projectDir="/work/app" />);
    expect(screen.getByRole("heading", { name: "Allow Bash?" })).toBeTruthy();
    expect(screen.getByText("ls -la")).toBeTruthy();
    expect(screen.getByText("/work/app")).toBeTruthy();
    fireEvent.click(button("Allow once"));
    expect(onResolve).toHaveBeenCalledWith([{ requirement_id: "r1", action: "confirm", choice: "once" }]);
  });

  it("rejects", () => {
    const onResolve = vi.fn();
    render(<PhoneApproval requirements={[ask()]} onResolve={onResolve} />);
    fireEvent.click(button("Reject"));
    expect(onResolve).toHaveBeenCalledWith([{ requirement_id: "r1", action: "reject", choice: "" }]);
  });

  it("steps through a batch and sends every answer together", () => {
    const onResolve = vi.fn();
    render(
      <PhoneApproval
        requirements={[ask(), ask({ requirement_id: "r2", tool_args: { command: "pwd" } })]}
        onResolve={onResolve}
      />,
    );
    expect(screen.getByText("1 of 2")).toBeTruthy();
    fireEvent.click(button("Allow once"));
    expect(onResolve).not.toHaveBeenCalled();
    expect(screen.getByText("2 of 2")).toBeTruthy();
    expect(screen.getByText("pwd")).toBeTruthy();
    fireEvent.click(button("Reject"));
    expect(onResolve).toHaveBeenCalledWith([
      { requirement_id: "r1", action: "confirm", choice: "once" },
      { requirement_id: "r2", action: "reject", choice: "" },
    ]);
  });

  it("keeps the other answers behind Other answers, in place of the two buttons", () => {
    const onResolve = vi.fn();
    render(<PhoneApproval requirements={[ask()]} onResolve={onResolve} />);
    fireEvent.click(button("Other answers"));
    expect(screen.queryByRole("button", { name: "Allow once" })).toBeNull();
    fireEvent.click(button("Always allow"));
    expect(onResolve).toHaveBeenCalledWith([{ requirement_id: "r1", action: "confirm", choice: "always" }]);
  });

  it("rejects all and stops from the other answers", () => {
    const onStop = vi.fn();
    render(<PhoneApproval requirements={[ask()]} onResolve={vi.fn()} onStop={onStop} />);
    fireEvent.click(button("Other answers"));
    fireEvent.click(button("Reject all and stop"));
    expect(onStop).toHaveBeenCalledOnce();
  });

  it("offers every edit in this task for an edit in the default mode", () => {
    const onResolve = vi.fn();
    const onAccept = vi.fn();
    render(
      <PhoneApproval
        requirements={[ask({ tool_name: "Edit", friendly_name: "Edit", tool_args: { file_path: "/a/b.py" } })]}
        onResolve={onResolve}
        currentMode="default"
        onAcceptEditsThisRun={onAccept}
      />,
    );
    fireEvent.click(button("Other answers"));
    fireEvent.click(button("Allow all edits in this task"));
    expect(onAccept).toHaveBeenCalledOnce();
    expect(onResolve).toHaveBeenCalledWith([
      { requirement_id: "r1", action: "confirm", choice: "once", set_permission_mode: "acceptEdits" },
    ]);
  });

  it("folds a long value until Show all is tapped", () => {
    const content = Array.from({ length: 200 }, (_, i) => `row ${i + 1}`).join("\n");
    render(<PhoneApproval requirements={[ask({ tool_args: { content } })]} onResolve={vi.fn()} />);
    expect(screen.queryByText(/row 200/)).toBeNull();
    fireEvent.click(button("Show all 200 lines"));
    expect(screen.getByText(/row 200/)).toBeTruthy();
    expect(button("Show less")).toBeTruthy();
  });

  it("reads an edit as lines out and in, folding the unchanged runs", () => {
    const before = Array.from({ length: 200 }, (_, i) => `line ${i + 1}`).join("\n");
    const after = before.replace("line 100\n", "line one hundred\n");
    const { container } = render(
      <PhoneApproval
        requirements={[
          ask({ tool_name: "Edit", friendly_name: "Edit", tool_args: { file_path: "/a/b.txt", old_string: before, new_string: after } }),
        ]}
        onResolve={vi.fn()}
      />,
    );
    expect(screen.getByText("1 line out, 1 in")).toBeTruthy();
    expect(container.querySelector(".phone-diff-line.is-del")?.textContent).toContain("line 100");
    expect(container.querySelector(".phone-diff-line.is-add")?.textContent).toContain("line one hundred");
    fireEvent.click(button("96 unchanged lines"));
    expect(screen.getByText("line 1")).toBeTruthy();
  });

  it("changes the call, then allows it with the changes", () => {
    const onResolve = vi.fn();
    render(<PhoneApproval requirements={[ask({ editable: true })]} onResolve={onResolve} />);
    fireEvent.click(button("Other answers"));
    fireEvent.click(button("Change it, then allow"));
    fireEvent.click(button("Allow with changes"));
    expect(onResolve).toHaveBeenCalledWith([
      { requirement_id: "r1", action: "confirm", choice: "once", edited_args: { command: "ls -la" } },
    ]);
  });
});

describe("PhoneApproval at the signing tier (CORE-6)", () => {
  const signed = (overrides: Partial<HITLRequest> = {}) =>
    ask({ tier: 3, signed_from_tier: 2, nonce: "nonce_r1", action_digest: "digest_r1", ...overrides });

  it("signs Allow once on this phone, sends the chat nothing, and says igni goes on once it reads it", async () => {
    const onResolve = vi.fn();
    render(<PhoneApproval requirements={[signed()]} onResolve={onResolve} />);
    expect(screen.getByText("Your organisation wants this call signed on your phone. Allowing it needs Face ID.")).toBeTruthy();
    fireEvent.click(button("Allow once"));
    expect(await screen.findByText("Signed on this phone. The agent goes on once igni reads your decision.")).toBeTruthy();
    expect(signing.calls).toEqual([
      { id: "r1", stamp: expect.objectContaining({ nonce: "nonce_r1", action_digest: "digest_r1" }), decision: "approve" },
    ]);
    expect(onResolve).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Allow once" })).toBeNull();
  });

  it("stays on the ask when it wasn't signed, with DocChain's or igni's reason", async () => {
    signing.result = false;
    signing.state = { busy: null, error: { slug: "r1", text: "This ask hasn’t reached your Inbox yet. Try again in a moment." } };
    render(<PhoneApproval requirements={[signed()]} onResolve={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toBe("This ask hasn’t reached your Inbox yet. Try again in a moment.");
    fireEvent.click(button("Allow once"));
    await Promise.resolve();
    expect(button("Allow once")).toBeTruthy();
  });

  it("still rejects from the chat", () => {
    const onResolve = vi.fn();
    render(<PhoneApproval requirements={[signed()]} onResolve={onResolve} />);
    fireEvent.click(button("Reject"));
    expect(onResolve).toHaveBeenCalledWith([{ requirement_id: "r1", action: "reject", choice: "" }]);
    expect(signing.calls).toEqual([]);
  });

  it("offers no other way to allow it, only rejecting all and stopping", () => {
    render(<PhoneApproval requirements={[signed({ editable: true, tool_name: "Edit" })]} onResolve={vi.fn()} onStop={vi.fn()} onAcceptEditsThisRun={vi.fn()} />);
    fireEvent.click(button("Other answers"));
    const choices = screen.getByRole("group", { name: "Other answers" });
    expect(Array.from(choices.querySelectorAll("button")).map((b) => b.textContent)).toEqual(["Reject all and stop"]);
  });

  it("has no Other answers without a way to stop", () => {
    render(<PhoneApproval requirements={[signed()]} onResolve={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Other answers" })).toBeNull();
  });

  it("waits while a decision is being signed", () => {
    signing.state = { busy: "dc_1", error: null };
    render(<PhoneApproval requirements={[signed()]} onResolve={vi.fn()} />);
    expect((button("Allow once") as HTMLButtonElement).disabled).toBe(true);
    expect((button("Reject") as HTMLButtonElement).disabled).toBe(true);
  });

  it("answers below the signing tier as before", () => {
    const onResolve = vi.fn();
    render(<PhoneApproval requirements={[signed({ tier: 1 })]} onResolve={onResolve} />);
    fireEvent.click(button("Allow once"));
    expect(onResolve).toHaveBeenCalledWith([{ requirement_id: "r1", action: "confirm", choice: "once" }]);
    expect(signing.calls).toEqual([]);
  });

  it("says, in a batch, that the other asks don't wait for it, and on Android asks for the fingerprint", () => {
    expect(signingWords({ tier: 2 }, 3, false)).toBe(
      "Your organisation wants this call signed on your phone. Allowing it needs your fingerprint. The other asks here are declined when it’s signed, and the agent can ask them again.",
    );
    expect(signingWords({ tier: 1 }, 1, true)).toBe("Your organisation wants this call signed on your phone.");
  });
});
