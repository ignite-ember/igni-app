// @vitest-environment jsdom
/**
 * A code fence's controls.
 *
 * Contracts worth pinning:
 *   • Copy and expand are the kit's bare icon buttons, each naming its
 *     concrete target — "Copy code", "Expand code", "Collapse code".
 *   • They sit together over the surface's top-right corner, and take
 *     no gutter of the code's own padding.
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
  it("copies as the kit's bare icon, named for what it copies", () => {
    const { container } = render(<CodeBlock>{"const a = 1;"}</CodeBlock>);
    const copy = screen.getByRole("button", { name: "Copy code" });
    expect(copy.className).toBe("button button--icon button--sm code-block-copy");
    expect(copy.closest(".code-block-tools")).toBeTruthy();
    expect(container.querySelector(".code-block-tools pre")).toBeNull();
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

  it("keeps the copy control next to the expand one", async () => {
    stubScrollHeight(400);
    const { container } = render(<CodeBlock>{"tall"}</CodeBlock>);
    const controls = await screen.findByRole("button", { name: "Copy code" });
    expect(controls.parentElement?.className).toBe("code-block-tools");
    expect(container.querySelectorAll(".code-block-tools button")).toHaveLength(2);
  });
});
