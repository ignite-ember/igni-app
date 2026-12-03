// @vitest-environment jsdom
/**
 * A file of the VM's, open in the viewer on the desktop's cloud side: the
 * files dock lists the VM's files and reads the one opened over the
 * window's socket, which is the VM's (`read_file` for text, code and
 * markdown, `read_file_bytes` for an image). Text shows its contents and
 * an image shows the picture, an SVG included; nothing opens on this
 * computer.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

import { FilePreview } from "../../FilePreview";
import { FilesDock } from "../../FilesDock";
import { host } from "../../../lib/host";

type Rpc = (method: string, args?: Record<string, unknown>) => Promise<unknown>;

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const SVG = btoa('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#EE6138"/></svg>');

const TEXT: Record<string, { contents: string; language: string }> = {
  "notes.txt": { contents: "plain words from the VM", language: "" },
  "src/app.py": { contents: "def hello():\n    return 'vm'\n", language: "python" },
  "README.md": { contents: "# From the VM\n\nA paragraph.", language: "markdown" },
};

const IMAGES: Record<string, { data: string; media_type: string }> = {
  "img/a.png": { data: PNG, media_type: "image/png" },
  "img/b.jpg": { data: PNG, media_type: "image/jpeg" },
  "img/c.gif": { data: PNG, media_type: "image/gif" },
  "img/d.webp": { data: PNG, media_type: "image/webp" },
  "img/e.svg": { data: SVG, media_type: "image/svg+xml" },
  // A backend that names no media type: the extension says it.
  "img/f.webp": { data: PNG, media_type: "" },
};

/** The VM's igni, behind the window's socket. */
function vm() {
  const rpc = vi.fn<Rpc>(async (method, args) => {
    const path = String(args?.path ?? "");
    if (method === "complete_files") return { matches: [...Object.keys(TEXT), ...Object.keys(IMAGES)], total: 9 };
    if (method === "read_file") {
      const t = TEXT[path];
      return t ? { path: `/home/igni/workspace/${path}`, contents: t.contents, size: t.contents.length, language: t.language } : { path, contents: "", size: 0, error: "not found" };
    }
    if (method === "read_file_bytes") {
      const i = IMAGES[path];
      return { path, data: i.data, size: i.data.length, media_type: i.media_type };
    }
    throw new Error(`unexpected rpc ${method}`);
  });
  return { rpc, onEvent: () => () => {} };
}

function dock(client: ReturnType<typeof vm>, activePath: string) {
  const session = {
    tabs: [activePath],
    activePath,
    query: "",
    setQuery: vi.fn(),
    setActive: vi.fn(),
    open: vi.fn(),
    close: vi.fn(),
    scrollMemory: new Map<string, number>(),
  };
  const prefs = {
    wordWrap: true,
    tabSize: 4,
    treeOpen: false,
    treeSide: "right" as const,
    dockWidth: 680,
    renderMarkdown: true,
    dockSplit: 0.6,
    set: vi.fn(),
  };
  return render(
    <FilesDock
      client={client as never}
      connected
      session={session as never}
      prefs={prefs as never}
      maximized={false}
      onToggleMaximize={vi.fn()}
      onClose={vi.fn()}
    />,
  );
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const onCloud = () => window.history.replaceState(null, "", "/?side=cloud&backend=cloud-0123456789ab");

describe("a VM file in the viewer on the cloud side", () => {
  it.each([
    ["notes.txt", "plain words from the VM"],
    ["src/app.py", "return 'vm'"],
    ["README.md", "From the VM"],
  ])("shows %s's contents, read from the VM", async (path, shown) => {
    onCloud();
    const client = vm();
    const { container } = dock(client, path);
    await waitFor(() => expect(container.textContent).toContain(shown));
    expect(client.rpc).toHaveBeenCalledWith("read_file", { path });
    expect(client.rpc).not.toHaveBeenCalledWith("read_file_bytes", expect.anything());
    expect(host.canOpenNatively).toBe(false);
  });

  it.each([
    ["img/a.png", "image/png"],
    ["img/b.jpg", "image/jpeg"],
    ["img/c.gif", "image/gif"],
    ["img/d.webp", "image/webp"],
    ["img/e.svg", "image/svg+xml"],
    ["img/f.webp", "image/webp"],
  ])("draws %s as the picture, from the VM's bytes", async (path, type) => {
    onCloud();
    const client = vm();
    dock(client, path);
    const img = (await screen.findByRole("img", { name: path })) as HTMLImageElement;
    expect(img.getAttribute("src")).toBe(`data:${type};base64,${IMAGES[path].data}`);
    expect(client.rpc).toHaveBeenCalledWith("read_file_bytes", { path });
    expect(client.rpc).not.toHaveBeenCalledWith("read_file", expect.anything());
  });

  it("the preview a cloud window falls back to draws an image too", async () => {
    onCloud();
    const client = vm();
    const { container } = render(<FilePreview client={client as never} path="img/e.svg" onClose={vi.fn()} />);
    await waitFor(() => expect(container.querySelector("img.file-preview-image")).not.toBeNull());
    expect(container.querySelector("img")!.getAttribute("src")).toBe(`data:image/svg+xml;base64,${SVG}`);
    expect(client.rpc).not.toHaveBeenCalledWith("read_file", expect.anything());
  });
});
