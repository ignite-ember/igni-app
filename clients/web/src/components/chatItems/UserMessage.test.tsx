// @vitest-environment jsdom
/**
 * A sent message and the files it names.
 *
 * Contracts worth pinning:
 *   • The bubble holds the text only; the files are its sibling, above
 *     it by default, and follow its right edge.
 *   • Every mention keeps its chip — an uploaded file is named in the
 *     sentence too — unless the message says otherwise.
 *   • A message that carries only images and says nothing: the images
 *     are the message.
 *   • The text the model sees is unchanged: the path stays in the
 *     message; only the drawing differs.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { UserMessage, type AttachmentLayout } from "./UserMessage";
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
const IMAGE = "/work/proj/.igni/attachments/s1/shot.png";

function renderMessage(
  text: string,
  layout: AttachmentLayout = "extended",
  mentionUploads = true,
) {
  const item: UserItem = { kind: "user", id: 1, text };
  return render(
    <AttachmentContext.Provider
      value={{ projectDir: PROJECT, client: { rpc: vi.fn() } as unknown as IgniClient }}
    >
      <UserMessage item={item} layout={layout} mentionUploads={mentionUploads} />
    </AttachmentContext.Provider>,
  );
}

describe("a message with an upload", () => {
  it("draws the file as a card inside the bubble", () => {
    renderMessage(`here it is @${UPLOAD}`);
    const bubble = document.querySelector(".msg-user") as HTMLElement;
    expect(bubble.querySelector(".msg-att-card-name")?.textContent).toBe("report.pdf");
    expect(bubble.querySelector(".msg-attachments--separated")).toBeTruthy();
  });

  it("separates the text from the files", () => {
    renderMessage(`here it is @${UPLOAD}`);
    const block = document.querySelector(".msg-attachments") as HTMLElement;
    expect(block.classList.contains("msg-attachments--separated")).toBe(true);
  });

  it("draws the upload's mention in the sentence as well", () => {
    renderMessage(`here it is @${UPLOAD}`);
    expect(document.querySelectorAll(".mention-chip")).toHaveLength(1);
    // The file is named twice on purpose: once in the sentence, once
    // in the card above it.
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
    expect(document.querySelector(".msg-att-card-meta")?.textContent).toBe("PDF · 4 KB");
  });

  it("leaves the mention out when the message says so", () => {
    renderMessage(`here it is @${UPLOAD}`, "above", false);
    expect(document.querySelectorAll(".mention-chip")).toHaveLength(0);
    expect(document.querySelector(".msg-att-card-name")?.textContent).toBe("report.pdf");
  });
});

describe("a message with a mentioned file", () => {
  it("keeps the file inline, as a chip in the sentence", () => {
    renderMessage("look at @src/main.py");
    expect(document.querySelector(".mention-chip")).toBeTruthy();
    expect(screen.getByText("main.py")).toBeTruthy();
  });

  it("draws no card above it", () => {
    renderMessage("look at @src/main.py");
    expect(document.querySelector(".msg-attachments")).toBeNull();
  });
});

describe("a message with both", () => {
  it("draws the upload as a card and the reference in the sentence", () => {
    renderMessage(`look at @src/main.py and here is @${UPLOAD}`);
    expect(document.querySelectorAll(".mention-chip")).toHaveLength(2);
    expect(screen.getByText("main.py")).toBeTruthy();
    expect(document.querySelectorAll(".msg-att-card")).toHaveLength(1);
  });
});

describe("the other shapes", () => {
  it("draws the cards above the bubble", () => {
    renderMessage(`here it is @${UPLOAD}`, "above");
    const group = document.querySelector(".msg-user-group") as HTMLElement;
    const block = group.querySelector(".msg-attachments") as HTMLElement;
    const bubble = group.querySelector(".msg-user") as HTMLElement;
    // The cards come first, the bubble under them.
    expect(block.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bubble.querySelector(".msg-attachments")).toBeNull();
  });

  it("draws a strip of chips inside the bubble, under the separator", () => {
    renderMessage(`here it is @${UPLOAD}`, "strip");
    const bubble = document.querySelector(".msg-user") as HTMLElement;
    expect(bubble.querySelector(".msg-att-strip-item")).toBeTruthy();
    expect(bubble.querySelector(".msg-att-card")).toBeNull();
    expect(bubble.querySelector(".msg-attachments--separated")).toBeTruthy();
  });

  it("draws the files below the bubble, as rows", () => {
    renderMessage(`here it is @${UPLOAD}`, "below");
    const group = document.querySelector(".msg-user-group") as HTMLElement;
    const bubble = group.querySelector(".msg-user") as HTMLElement;
    const block = group.querySelector(".msg-attachments") as HTMLElement;
    expect(block.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(document.querySelector(".msg-att-row")).toBeTruthy();
  });

  it("fills the bubble with the image, when the message says nothing", () => {
    renderMessage(`@${IMAGE}`);
    const bubble = document.querySelector(".msg-user") as HTMLElement;
    expect(bubble.querySelector(".msg-attachments--full")).toBeTruthy();
    // No separator: there is no text to separate from.
    expect(bubble.querySelector(".msg-attachments--separated")).toBeNull();
  });
});
