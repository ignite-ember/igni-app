// @vitest-environment jsdom
/**
 * A code fence's controls.
 *
 * Contracts worth pinning:
 *   • Copy and expand are the v1.0.7 framed buttons, always visible,
 *     each naming its concrete target — "Copy code", "Expand code",
 *     "Collapse code".
 *   • Copy sits in the top-right corner, expand in the top-left, both
 *     straight in the block (no hover-only tools row).
 *   • A block that fits offers no expand control at all.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { CodeBlock } from "./CodeBlock";

afterEach(() => {
  cleanup();
  delete (HTMLElement.prototype as unknown as { scrollHeight?: number }).scrollHeight;
});

/** jsdom measures nothing; the block's height decides if it collapses. */
function stubScrollHeight(px: number) {
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => px });
}

function stubClipboard() {
  const writeText = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  return writeText;
}

describe("a code block", () => {
  it("copies from a button straight in the block, named for what it copies", () => {
    const { container } = render(<CodeBlock>{"const a = 1;"}</CodeBlock>);
    const copy = screen.getByRole("button", { name: "Copy code" });
    expect(copy.className).toBe("button button--icon button--sm code-block-copy");
    expect(copy.parentElement?.className).toBe("code-block-wrap");
    expect(container.querySelector(".code-block-tools")).toBeNull();
  });

  it("copies the code the block shows", async () => {
    const writeText = stubClipboard();
    render(<CodeBlock>{"const a = 1;"}</CodeBlock>);
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    expect(writeText).toHaveBeenCalled();
    expect(writeText.mock.calls[0][0]).toContain("const a = 1;");
  });

  it("offers no expand control on a block that fits", () => {
    render(<CodeBlock>{"short"}</CodeBlock>);
    expect(screen.queryByRole("button", { name: "Expand code" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Collapse code" })).toBeNull();
  });

  it("offers expand on a tall block, and collapses it again", async () => {
    stubScrollHeight(400);
    render(<CodeBlock>{"tall"}</CodeBlock>);
    const expand = await screen.findByRole("button", { name: "Expand code" });
    expect(expand.className).toBe("button button--icon button--sm code-block-toggle");
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    expect(expand.getAttribute("title")).toBe("Expand code");
    fireEvent.click(expand);
    const collapse = await screen.findByRole("button", { name: "Collapse code" });
    expect(collapse.getAttribute("aria-expanded")).toBe("true");
    expect(collapse.getAttribute("title")).toBe("Collapse code");
  });

  it("puts copy before the code and expand after it, both in the block", async () => {
    stubScrollHeight(400);
    const { container } = render(<CodeBlock>{"tall"}</CodeBlock>);
    await screen.findByRole("button", { name: "Expand code" });
    const kids = [...container.querySelector(".code-block-wrap")!.children].map((el) => el.tagName);
    expect(kids).toEqual(["BUTTON", "PRE", "BUTTON"]);
  });

  it("expands a collapsed block from its chevron", async () => {
    stubScrollHeight(400);
    const { container } = render(<CodeBlock>{"tall"}</CodeBlock>);
    expect(container.querySelector(".code-block-wrap--collapsed")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Expand code" }));
    expect(container.querySelector(".code-block-wrap--collapsed")).toBeNull();
  });
});
