/**
 * The files a sent message carries, in each of their forms.
 *
 * Reachable at ``?demo=attachments`` (see ``main.tsx``). Every state is
 * canned — a fake client answers the byte reads, and the uploads are
 * registered with the names and sizes they would have had — so the
 * block under the message can be looked at without a backend.
 *
 * The two shapes are here side by side: the files under the bubble,
 * on the page's own surface, and the files inside it.
 */

import { AttachmentContext } from "../chat/attachmentContext";
import { UserMessage } from "../components/chatItems/UserMessage";
import type { UserItem } from "../chat/chatItem";
import { uploadRegistry } from "../chat/uploadRegistry";
import { FileViewerContext } from "../components/pages/files/viewerContext";
import type { IgniClient } from "../protocol/client";

const PROJECT = "/work/igni";

/** A picture, as the bytes of an SVG would arrive. */
function picture(label: string, from: string, to: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/>` +
    `</linearGradient></defs>` +
    `<rect width="320" height="320" fill="url(#g)"/>` +
    `<circle cx="238" cy="74" r="44" fill="rgba(255,255,255,0.5)"/>` +
    `<path d="M0 248 L92 168 L162 232 L232 176 L320 258 L320 320 L0 320 Z" fill="rgba(0,0,0,0.26)"/>` +
    `<text x="18" y="46" font-family="system-ui" font-size="24" fill="rgba(255,255,255,0.94)">${label}</text>` +
    `</svg>`;
  return btoa(svg);
}

const PICTURES: Record<string, string> = {
  "shot-dawn.png": picture("dawn", "#f0a05a", "#8c3f6b"),
  "shot-harbour.png": picture("harbour", "#5b8cc9", "#1d3557"),
  "shot-roof.png": picture("roof", "#8fb996", "#33603c"),
};

/** The client the demo's byte reads go over. */
const CLIENT = {
  rpc: async (method: string, args?: Record<string, unknown>) => {
    if (method !== "read_file_bytes") return {};
    const path = String(args?.path);
    const name = path.split("/").pop() ?? path;
    return {
      path,
      data: PICTURES[name] ?? PICTURES["shot-dawn.png"],
      size: 41_233,
      media_type: "image/svg+xml",
    };
  },
} as unknown as IgniClient;

/** Register an upload the way the composer would. */
function uploaded(name: string, size: number): string {
  const file = `${PROJECT}/.igni/attachments/sess-1/${name}`;
  uploadRegistry.remember(file, { name, size });
  return file;
}

const REPORT = uploaded("Q3-report.pdf", 482_310);
const BUDGET = uploaded("budget.xlsx", 92_144);
const NOTES = uploaded("notes.txt", 1_204);
const DAWN = uploaded("shot-dawn.png", 41_233);
const HARBOUR = uploaded("shot-harbour.png", 51_002);
const ROOF = uploaded("shot-roof.png", 38_771);

function message(id: number, text: string): UserItem {
  return { kind: "user", id, text };
}

const WITH_FILES = message(
  1,
  `Here is what you asked for: @${REPORT} @${BUDGET} @${NOTES}`,
);
const WITH_PHOTOS = message(2, `And the photos from the site visit: @${DAWN} @${HARBOUR} @${ROOF}`);
const ONLY_MENTION = message(3, "Have a look at @src/main.py before you change anything");
const BOTH = message(4, `The log is in @src/main.py and the capture in @${DAWN}`);

/** One variant of the demo: a title, what it shows, and the message. */
interface Variant {
  title: string;
  subtitle: string;
  item: UserItem;
  /** The shape of the files: under the bubble, or inside it. */
  layout: "below" | "inside";
}

const VARIANTS: Variant[] = [
  {
    title: "The files below the bubble",
    subtitle:
      "The bubble wraps the text only; the files follow it, right-aligned, on the page's own surface.",
    item: BOTH,
    layout: "below",
  },
  {
    title: "The files inside the bubble",
    subtitle: "The alternative: the bubble's grey background runs around the files as well.",
    item: BOTH,
    layout: "inside",
  },
  {
    title: "Rows",
    subtitle: "Documents are rows: the glyph, the extension, the name, the size.",
    item: WITH_FILES,
    layout: "below",
  },
  {
    title: "Thumbnails",
    subtitle: "Images are miniatures, read only when they come into view.",
    item: WITH_PHOTOS,
    layout: "below",
  },
  {
    title: "A file only mentioned",
    subtitle: "A file named in the sentence keeps its chip — the sentence names it.",
    item: ONLY_MENTION,
    layout: "below",
  },
];

export function AttachmentsDemo() {
  return (
    <main className="demo-page">
      <header className="demo-page-header">
        <h1>The files a sent message carries</h1>
        <p className="demo-page-lede">
          An upload is drawn as a block under the bubble — documents as rows, images as
          miniatures. A file the person only names keeps its chip in the sentence.
        </p>
      </header>
      <div className="demo-page-grid">
        {VARIANTS.map((variant, index) => (
          <section className="demo-page-panel" key={`${variant.title}-${index}`}>
            <h2 className="demo-page-panel-title">{variant.title}</h2>
            <p className="demo-page-panel-subtitle">{variant.subtitle}</p>
            <div className="demo-page-panel-body">
              <div className="demo-msg-row">
                <FileViewerContext.Provider value={{ open: () => {} }}>
                  <AttachmentContext.Provider value={{ projectDir: PROJECT, client: CLIENT }}>
                    <UserMessage item={variant.item} layout={variant.layout} />
                  </AttachmentContext.Provider>
                </FileViewerContext.Provider>
              </div>
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
