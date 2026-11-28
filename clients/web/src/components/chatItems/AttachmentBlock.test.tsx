// @vitest-environment jsdom
/**
 * The files a sent message carries.
 *
 * Contracts worth pinning:
 *   • A document is a card: the type's icon, the file's name, and its
 *     type and size under it. Clicking a card opens the file in the
 *     read-only viewer.
 *   • An image is a card too, read only once the message is near the
 *     viewport, and read once: the cache keeps what it read.
 *   • A file that cannot be shown as an image — too large, not an
 *     image, a read that failed — falls back to a file card.
 *   • Only a few images are drawn as image cards; the rest are file
 *     cards.
 *   • The strip draws a chip per file, and the rows draw a line per
 *     file — the other two shapes.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

import { AttachmentBlock, MAX_IMAGE_CARDS } from "./AttachmentBlock";
import { MessageAttachment } from "../../chat/messageAttachments";
import { ThumbnailCache } from "../../chat/thumbnailCache";
import type { IgniClient } from "../../protocol/client";
import { FileViewerContext } from "../pages/files/viewerContext";

/** The bytes of a one-pixel PNG, base64 — enough for an <img>. */
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function fakeClient(rpc: (method: string, args?: Record<string, unknown>) => Promise<unknown>): IgniClient {
  return { rpc } as unknown as IgniClient;
}

function imageClient(): { client: IgniClient; calls: string[] } {
  const calls: string[] = [];
  const client = fakeClient(async (method, args) => {
    calls.push(`${method}:${String(args?.path)}`);
    return { path: String(args?.path), data: PIXEL, size: 120, media_type: "image/png" };
  });
  return { client, calls };
}

function upload(path: string, name = path.split("/").pop() || path, size?: number): MessageAttachment {
  return new MessageAttachment(path, name, true, size);
}

/** The observer the viewport hook talks to, and the way to say an
 *  element has come into view. */
class FakeObserver {
  static instances: FakeObserver[] = [];
  readonly elements: Element[] = [];

  constructor(private readonly callback: IntersectionObserverCallback) {
    FakeObserver.instances.push(this);
  }

  observe(element: Element): void {
    this.elements.push(element);
  }

  unobserve(): void {}

  disconnect(): void {}

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  /** The element has come into view. */
  enter(): void {
    this.callback(
      this.elements.map((target) => ({ isIntersecting: true, target }) as IntersectionObserverEntry),
      this as unknown as IntersectionObserver,
    );
  }
}

beforeEach(() => {
  FakeObserver.instances = [];
  (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = FakeObserver;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (globalThis as unknown as { IntersectionObserver?: unknown }).IntersectionObserver;
});

describe("the block's cards", () => {
  it("draws a document as a card: the icon, the name, the type and the size", () => {
    render(
      <AttachmentBlock
        uploads={[upload("/p/.igni/attachments/s/report.pdf", "report.pdf", 2048)]}
        client={null}
      />,
    );
    const card = document.querySelector(".msg-att-card-file") as HTMLElement;
    expect(card.querySelector(".msg-att-card-icon svg")).toBeTruthy();
    expect(card.querySelector(".msg-att-card-name")?.textContent).toBe("report.pdf");
    expect(card.querySelector(".msg-att-card-meta")?.textContent).toBe("PDF · 2 KB");
  });

  it("says no size rather than guessing one", () => {
    render(
      <AttachmentBlock uploads={[upload("/p/.igni/attachments/s/report.pdf")]} client={null} />,
    );
    expect(document.querySelector(".msg-att-card-meta")?.textContent).toBe("PDF");
  });

  it("opens the file in the read-only viewer when clicked", () => {
    const open = vi.fn();
    render(
      <FileViewerContext.Provider value={{ open }}>
        <AttachmentBlock
          uploads={[upload("/p/.igni/attachments/s/report.pdf", "report.pdf")]}
          client={null}
        />
      </FileViewerContext.Provider>,
    );
    fireEvent.click(document.querySelector(".msg-att-card") as HTMLElement);
    expect(open).toHaveBeenCalledWith("/p/.igni/attachments/s/report.pdf");
  });

  it("reads nothing until the message is near the viewport", () => {
    const { client, calls } = imageClient();
    render(
      <AttachmentBlock uploads={[upload("/p/.igni/attachments/s/shot.png", "shot.png")]} client={client} />,
    );
    expect(calls).toEqual([]);
    expect(document.querySelector(".msg-att-card-image")).toBeTruthy();
  });

  it("reads the bytes once the message comes near the viewport", async () => {
    const { client, calls } = imageClient();
    render(
      <AttachmentBlock uploads={[upload("/p/.igni/attachments/s/shot.png", "shot.png")]} client={client} />,
    );
    FakeObserver.instances[0].enter();
    await waitFor(() => expect(document.querySelector(".msg-att-card-img")).toBeTruthy());
    expect(calls).toEqual(["read_file_bytes:/p/.igni/attachments/s/shot.png"]);
  });

  it("reads the file once, however often the message is drawn", async () => {
    const { client, calls } = imageClient();
    const cache = new ThumbnailCache();
    const uploads = [upload("/p/.igni/attachments/s/shot.png", "shot.png")];
    const first = render(<AttachmentBlock uploads={uploads} client={client} cache={cache} />);
    FakeObserver.instances[0].enter();
    await waitFor(() => expect(document.querySelector(".msg-att-card-img")).toBeTruthy());
    first.unmount();
    cleanup();
    render(<AttachmentBlock uploads={uploads} client={client} cache={cache} />);
    FakeObserver.instances[1].enter();
    await waitFor(() => expect(document.querySelector(".msg-att-card-img")).toBeTruthy());
    expect(calls).toHaveLength(1);
  });

  it("falls back to a file card when the read failed", async () => {
    const client = fakeClient(async () => ({ path: "x", data: "", size: 0, error: "read failed" }));
    render(
      <AttachmentBlock
        uploads={[upload("/p/.igni/attachments/s/shot.png", "shot.png")]}
        client={client}
        cache={new ThumbnailCache()}
      />,
    );
    FakeObserver.instances[0].enter();
    await waitFor(() => expect(document.querySelector(".msg-att-card-file")).toBeTruthy());
    expect(document.querySelector(".msg-att-card-img")).toBeNull();
  });

  it("falls back to a file card when the file is too large to be a card", async () => {
    const client = fakeClient(async () => ({
      path: "x",
      data: PIXEL,
      size: 9 * 1024 * 1024,
      media_type: "image/png",
    }));
    render(
      <AttachmentBlock
        uploads={[upload("/p/.igni/attachments/s/shot.png", "shot.png")]}
        client={client}
        cache={new ThumbnailCache()}
      />,
    );
    FakeObserver.instances[0].enter();
    await waitFor(() => expect(document.querySelector(".msg-att-card-file")).toBeTruthy());
  });

  it("falls back to a file card when the file is not an image at all", async () => {
    const client = fakeClient(async () => ({
      path: "x",
      data: PIXEL,
      size: 120,
      media_type: "application/pdf",
    }));
    render(
      <AttachmentBlock
        uploads={[upload("/p/.igni/attachments/s/shot.png", "shot.png")]}
        client={client}
        cache={new ThumbnailCache()}
      />,
    );
    FakeObserver.instances[0].enter();
    await waitFor(() => expect(document.querySelector(".msg-att-card-file")).toBeTruthy());
  });
});

describe("the block's cap", () => {
  it("draws only a few images as image cards, and the rest as file cards", () => {
    const uploads = Array.from({ length: MAX_IMAGE_CARDS + 2 }, (_, i) =>
      upload(`/p/.igni/attachments/s/shot-${i}.png`, `shot-${i}.png`),
    );
    render(<AttachmentBlock uploads={uploads} client={null} />);
    expect(document.querySelectorAll(".msg-att-card-image")).toHaveLength(MAX_IMAGE_CARDS);
    expect(document.querySelectorAll(".msg-att-card-file")).toHaveLength(2);
  });
});

describe("the block's other shapes", () => {
  it("draws a strip of chips", () => {
    render(
      <AttachmentBlock
        uploads={[upload("/p/.igni/attachments/s/report.pdf", "report.pdf", 2048)]}
        client={null}
        style="strip"
      />,
    );
    const chip = document.querySelector(".msg-att-strip-item") as HTMLElement;
    expect(chip.querySelector(".msg-att-strip-name")?.textContent).toBe("report.pdf");
  });

  it("draws rows, for the shape that has them under the bubble", () => {
    render(
      <AttachmentBlock
        uploads={[upload("/p/.igni/attachments/s/report.pdf", "report.pdf", 2048)]}
        client={null}
        style="rows"
      />,
    );
    const row = document.querySelector(".msg-att-row") as HTMLElement;
    expect(row.querySelector(".msg-att-label")?.textContent).toBe("PDF");
    expect(row.querySelector(".msg-att-name")?.textContent).toBe("report.pdf");
    expect(row.querySelector(".msg-att-size")?.textContent).toBe("2 KB");
  });
});
