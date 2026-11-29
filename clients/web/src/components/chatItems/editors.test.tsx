// @vitest-environment jsdom
/**
 * The transcript's inline editor: editing a sent message around its
 * pasted snippets.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { UserItem } from "../../chat/chatItem";
import { ChatItemView } from "./ChatItemView";

afterEach(() => cleanup());

const textarea = () => document.querySelector("textarea") as HTMLTextAreaElement;

describe("Message editor", () => {
  const text =
    "look at\n[code-paste src/foo.py:9 lines=9-10]\ndef a():\n    pass\n[/code-paste]\nplease";
  const item: UserItem = { kind: "user", id: 3, text, runId: "run-1" };

  it("shows snippets as placeholders and puts them back on save", () => {
    const edit = vi.fn();
    render(<ChatItemView item={item} handlers={{ user: { edit } }} />);
    fireEvent.click(screen.getByLabelText("Edit message"));
    expect(textarea().value).toBe("look at\n«code:foo.py 9-10#1»\nplease");

    fireEvent.change(textarea(), { target: { value: "look hard at\n«code:foo.py 9-10#1»\nplease" } });
    fireEvent.click(screen.getByText("Save & resend"));
    expect(edit).toHaveBeenCalledWith(item, text.replace("look at", "look hard at"));
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("does not resend an unchanged message", () => {
    const edit = vi.fn();
    render(<ChatItemView item={item} handlers={{ user: { edit } }} />);
    fireEvent.click(screen.getByLabelText("Edit message"));
    fireEvent.keyDown(textarea(), { key: "Enter", ctrlKey: true });
    expect(edit).not.toHaveBeenCalled();
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("renders the snippet as a pill when not editing", () => {
    render(<ChatItemView item={item} />);
    expect(screen.getByText("foo.py 9-10")).toBeTruthy();
    expect(document.querySelector(".msg-user.mode-chat")).toBeTruthy();
  });
});
