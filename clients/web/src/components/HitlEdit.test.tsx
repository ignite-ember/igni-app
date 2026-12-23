// @vitest-environment jsdom
/**
 * Editing a paused call's arguments before allowing it.
 *
 * Pinned: Edit shows only on an ``editable`` request; the fields take the
 * agent's arguments, typed by value; "Allow with changes" sends one
 * ``confirm`` + ``once`` decision carrying ``edited_args``, and nothing
 * while a field cannot be sent; Cancel and Escape leave the edit without
 * answering (Escape does not reach the window's reject-all); a request the
 * backend refused says why and edits on from the refused arguments.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { HITLRequest } from "../protocol/messages";
import { argsOf, fieldsOf, parseField } from "./HitlArgsEditor";
import { HitlDialog } from "./HitlDialog";

afterEach(cleanup);

function req(overrides: Partial<HITLRequest> = {}): HITLRequest {
  return {
    type: "hitl_request",
    requirement_id: "req-1",
    tool_name: "docchain_update",
    friendly_name: "Update document",
    tool_args: { slug: "a-8-2", owner: "maria@isora.example", priority: 2, urgent: false, tags: ["iso"] },
    details: "",
    agent_path: [],
    editable: true,
    ...overrides,
  };
}

const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement | HTMLTextAreaElement;

describe("the fields an edit starts from", () => {
  it("are typed by the agent's values", () => {
    expect(fieldsOf({ a: "x", b: 3, c: true, d: [1], e: { k: 1 }, f: null, g: "y".repeat(61), h: "a\nb" })).toEqual([
      { key: "a", kind: "text", draft: "x" },
      { key: "b", kind: "number", draft: "3" },
      { key: "c", kind: "boolean", draft: "true" },
      { key: "d", kind: "json", draft: "[\n  1\n]" },
      { key: "e", kind: "json", draft: '{\n  "k": 1\n}' },
      { key: "f", kind: "json", draft: "null" },
      { key: "g", kind: "long", draft: "y".repeat(61) },
      { key: "h", kind: "long", draft: "a\nb" },
    ]);
  });

  it("send what parses and refuse what cannot be sent", () => {
    expect(parseField({ key: "n", kind: "number", draft: " 4.5 " })).toEqual({ value: 4.5 });
    expect(parseField({ key: "n", kind: "number", draft: "" })).toEqual({ error: "Not a number" });
    expect(parseField({ key: "n", kind: "number", draft: "four" })).toEqual({ error: "Not a number" });
    expect(parseField({ key: "b", kind: "boolean", draft: "false" })).toEqual({ value: false });
    expect(parseField({ key: "j", kind: "json", draft: "{" })).toEqual({ error: "Not valid JSON" });
    expect(parseField({ key: "t", kind: "text", draft: " kept as is " })).toEqual({ value: " kept as is " });
    expect(argsOf([{ key: "a", kind: "text", draft: "x" }, { key: "j", kind: "json", draft: "{" }])).toBeNull();
    expect(argsOf([{ key: "a", kind: "text", draft: "x" }, { key: "n", kind: "number", draft: "1" }])).toEqual({ a: "x", n: 1 });
  });
});

describe("HitlDialog — editing a call before allowing it", () => {
  it("offers Edit only on a request the backend says is editable", () => {
    render(<HitlDialog requirements={[req({ editable: false })]} onResolve={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    cleanup();
    render(<HitlDialog requirements={[req({ editable: undefined })]} onResolve={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    cleanup();
    render(<HitlDialog requirements={[req()]} onResolve={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("sends one confirm-once decision with the arguments as edited", () => {
    const onResolve = vi.fn();
    render(<HitlDialog requirements={[req()]} onResolve={onResolve} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(field("owner").value).toBe("maria@isora.example");
    fireEvent.change(field("owner"), { target: { value: "lena@isora.example" } });
    fireEvent.change(field("priority"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("radio", { name: "Yes" }));
    fireEvent.change(field("tags"), { target: { value: '["iso", "a8"]' } });
    fireEvent.click(screen.getByRole("button", { name: "Allow with changes" }));
    expect(onResolve).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledWith([
      {
        requirement_id: "req-1",
        action: "confirm",
        choice: "once",
        edited_args: { slug: "a-8-2", owner: "lena@isora.example", priority: 5, urgent: true, tags: ["iso", "a8"] },
      },
    ]);
  });

  it("cannot allow while a field cannot be sent, and says which", () => {
    const onResolve = vi.fn();
    render(<HitlDialog requirements={[req()]} onResolve={onResolve} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(field("tags"), { target: { value: "[iso" } });
    const allow = screen.getByRole("button", { name: "Allow with changes" }) as HTMLButtonElement;
    expect(allow.disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toBe("Not valid JSON");
    expect(field("tags").getAttribute("aria-invalid")).toBe("true");
    fireEvent.click(allow);
    expect(onResolve).not.toHaveBeenCalled();
  });

  it("Cancel and Escape leave the edit without answering, and Escape stops there", () => {
    const onResolve = vi.fn();
    const windowEsc = vi.fn();
    window.addEventListener("keydown", windowEsc);
    try {
      render(<HitlDialog requirements={[req()]} onResolve={onResolve} />);
      fireEvent.click(screen.getByRole("button", { name: "Edit" }));
      expect(screen.getByText("Esc leaves the edit")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("button", { name: "Allow with changes" })).toBeNull();
      expect(screen.getByText("Esc rejects all and stops")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Edit" }));
      fireEvent.keyDown(field("owner"), { key: "Escape" });
      expect(screen.queryByRole("button", { name: "Allow with changes" })).toBeNull();
      expect(windowEsc).not.toHaveBeenCalled();
      expect(onResolve).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", windowEsc);
    }
  });

  it("a refused edit says why, and Edit starts from the arguments refused", () => {
    const onResolve = vi.fn();
    render(
      <HitlDialog
        requirements={[
          req({
            edit_refused: "owner: not an email",
            edit_draft: { slug: "a-8-2", owner: "lena", priority: 2, urgent: false, tags: ["iso"] },
          }),
        ]}
        onResolve={onResolve}
      />,
    );
    expect(screen.getByRole("alert").textContent).toBe("Not allowed with your changes: owner: not an email");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(field("owner").value).toBe("lena");
    // Allowed again untouched: the refused arguments are what is sent.
    fireEvent.click(screen.getByRole("button", { name: "Allow with changes" }));
    expect(onResolve).toHaveBeenCalledWith([
      expect.objectContaining({ edited_args: { slug: "a-8-2", owner: "lena", priority: 2, urgent: false, tags: ["iso"] } }),
    ]);
  });

  it("an edited answer in a batch keeps stepping to the next request", () => {
    const onResolve = vi.fn();
    render(
      <HitlDialog
        requirements={[req(), req({ requirement_id: "req-2", editable: false, tool_args: { command: "ls" } })]}
        onResolve={onResolve}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(field("owner"), { target: { value: "x@y.z" } });
    fireEvent.click(screen.getByRole("button", { name: "Allow with changes" }));
    expect(onResolve).not.toHaveBeenCalled();
    // The second is not editable and opens read-only.
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(onResolve).toHaveBeenCalledWith([
      expect.objectContaining({ requirement_id: "req-1", action: "confirm", choice: "once", edited_args: expect.objectContaining({ owner: "x@y.z" }) }),
      { requirement_id: "req-2", action: "reject", choice: "" },
    ]);
  });

  it("a plain answer carries no edited arguments", () => {
    const onResolve = vi.fn();
    render(<HitlDialog requirements={[req()]} onResolve={onResolve} />);
    fireEvent.click(screen.getByRole("button", { name: "Allow once" }));
    expect(onResolve).toHaveBeenCalledWith([{ requirement_id: "req-1", action: "confirm", choice: "once" }]);
  });
});
