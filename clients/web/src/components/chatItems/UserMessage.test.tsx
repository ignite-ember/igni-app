// @vitest-environment jsdom
/**
 * A sent message and the files it names.
 *
 * Contracts worth pinning:
 *   • An upload is drawn as a block under the bubble: the bubble's own
 *     background and padding stop at the text, and the files are the
 *     bubble's sibling, not its content.
 *   • Every mention keeps its chip — an uploaded file is named in the
 *     sentence too, and the block shows it again as a row or a
 *     miniature.
 *   • The text the model sees is unchanged: the path stays in the
 *     message; only the drawing differs.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { UserMessage } from "./UserMessage";
import { AttachmentContext } from "../../chat/attachmentContext";
import type { UserItem } from "../../chat/chatItem";
import { uploadRegistry } from "../../chat/uploadRegistry";
import type { IgniClient } from "../../protocol/client";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const PROJECT = "/work/proj";
const UPLOAD = "/work/proj/.igni/attachments/s1/report.pdf";

function renderMessage(text: string, layout: "below" | "inside" = "below") {
  const item: UserItem = { kind: "user", id: 1, text };
  return render(
    <AttachmentContext.Provider
      value={{ projectDir: PROJECT, client: { rpc: vi.fn() } as unknown as IgniClient }}
    >
      <UserMessage item={item} layout={layout} />
    </AttachmentContext.Provider>,
  );
}

describe("a message with an upload", () => {
  it("draws the file in the block under the bubble", () => {
    renderMessage(`here it is @${UPLOAD}`);
    expect(document.querySelector(".msg-attachments")).toBeTruthy();
    expect(document.querySelector(".msg-att-name")?.textContent).toBe("report.pdf");
  });

  it("keeps the block out of the bubble, so the bubble wraps the text only", () => {
    renderMessage(`here it is @${UPLOAD}`);
    const bubble = document.querySelector(".msg-user") as HTMLElement;
    expect(bubble.querySelector(".msg-attachments")).toBeNull();
    expect(bubble.parentElement?.classList.contains("msg-user-group")).toBe(true);
  });

  it("draws the upload's mention in the sentence as well", () => {
    renderMessage(`here it is @${UPLOAD}`);
    expect(document.querySelectorAll(".mention-chip")).toHaveLength(1);
    // The file is named twice on purpose: once in the sentence, once
    // in the block.
    expect(screen.getAllByText("report.pdf")).toHaveLength(2);
  });

  it("leaves the path in the message, which is what the model sees", () => {
    const item: UserItem = { kind: "user", id: 1, text: `here it is @${UPLOAD}` };
    render(
      <AttachmentContext.Provider
        value={{ projectDir: PROJECT, client: { rpc: vi.fn() } as unknown as IgniClient }}
      >
        <UserMessage item={item} />
      </AttachmentContext.Provider>,
    );
    expect(item.text).toContain(UPLOAD);
  });

  it("says the size the upload answered with", () => {
    uploadRegistry.remember(UPLOAD, { name: "report.pdf", size: 4096 });
    renderMessage(`here it is @${UPLOAD}`);
    expect(document.querySelector(".msg-att-size")?.textContent).toBe("4 KB");
  });
});

describe("a message with a mentioned file", () => {
  it("keeps the file inline, as a chip in the sentence", () => {
    renderMessage("look at @src/main.py");
    expect(document.querySelector(".mention-chip")).toBeTruthy();
    expect(screen.getByText("main.py")).toBeTruthy();
  });

  it("draws no block under it", () => {
    renderMessage("look at @src/main.py");
    expect(document.querySelector(".msg-attachments")).toBeNull();
  });
});

describe("a message with both", () => {
  it("draws the upload in the block and the reference in the sentence", () => {
    renderMessage(`look at @src/main.py and here is @${UPLOAD}`);
    expect(document.querySelectorAll(".mention-chip")).toHaveLength(2);
    expect(screen.getByText("main.py")).toBeTruthy();
    expect(document.querySelectorAll(".msg-att-row")).toHaveLength(1);
  });
});

describe("the files inside the bubble", () => {
  it("are the bubble's own content, in that shape", () => {
    renderMessage(`here it is @${UPLOAD}`, "inside");
    const bubble = document.querySelector(".msg-user") as HTMLElement;
    expect(bubble.querySelector(".msg-attachments")).toBeTruthy();
    // One block, and it is the bubble's own: not a second one under it.
    expect(document.querySelectorAll(".msg-attachments")).toHaveLength(1);
    expect(bubble.parentElement?.classList.contains("msg-user-group")).toBe(false);
  });
});
