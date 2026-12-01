/**
 * The files a sent message carries, in each of the shapes they can take.
 *
 * Reachable at ``?demo=attachments`` (see ``main.tsx``). Every state is
 * canned — a fake client answers the byte reads, and the uploads are
 * registered with the names and sizes they would have had — so the
 * cards above a message can be looked at without a backend.
 *
 * The shapes are here side by side, each with the same three messages
 * — a document, an image, a file only mentioned — so they can be
 * compared at a glance.
 */

import { AttachmentContext } from "../chat/attachmentContext";
import { UserMessage, type AttachmentLayout } from "../components/chatItems/UserMessage";
import type { UserItem } from "../chat/chatItem";
import { uploadRegistry } from "../chat/uploadRegistry";
import { FileViewerContext } from "../components/pages/files/viewerContext";
import type { IgniClient } from "../protocol/client";

export const PROJECT = "/work/igni";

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
    `<text x="18" y="110" font-family="system-ui" font-size="24" fill="rgba(255,255,255,0.94)">${label}</text>` +
    `</svg>`;
  return btoa(svg);
}

export const PICTURES: Record<string, string> = {
  "shot-dawn.png": picture("dawn", "#f0a05a", "#8c3f6b"),
  "shot-harbour.png": picture("harbour", "#5b8cc9", "#1d3557"),
  "shot-roof.png": picture("roof", "#8fb996", "#33603c"),
};

/** The client the demo's byte reads go over. */
export const CLIENT = {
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
const DAWN = uploaded("shot-dawn.png", 41_233);
const HARBOUR = uploaded("shot-harbour.png", 51_002);
const ROOF = uploaded("shot-roof.png", 38_771);

function message(id: number, text: string): UserItem {
  return { kind: "user", id, text };
}

/** The same three messages in every shape: a document, an image, and a
 *  file the person only mentions. */
export const DOCUMENT = message(1, `Here is the report you asked for: @${REPORT}`);
export const IMAGES = message(2, `The photos from the site visit: @${DAWN} @${HARBOUR} @${ROOF}`);
export const REFERENCE = message(3, "Have a look at @src/main.py before you change anything");
/** The same photos, with no caption: the message is only the photos. */
export const IMAGES_ONLY = message(4, `@${DAWN} @${HARBOUR} @${ROOF}`);
/** A photo, a file and a sentence: the three rows at once. */
export const ALL_THREE = message(5, `Look into these: @${DAWN} and @${REPORT}`);

/** One shape, with the messages it draws. */
interface Variant {
  title: string;
  subtitle: string;
  layout: AttachmentLayout;
  /** The uploaded file keeps its chip in the sentence. */
  mentionUploads?: boolean;
  /** The photos with no caption, for the shape where the image is the
   *  message. */
  imagesOnly?: boolean;
  /** A photo, a file and a sentence: the three rows at once. */
  all?: boolean;
}

const VARIANTS: Variant[] = [
  {
    title: "A. The Claude style — the one the app uses",
    subtitle:
      "The images in their own row of cards, the files in their own row of chips, and the bubble under them holding the text alone.",
    layout: "above",
    imagesOnly: true,
    all: true,
  },
  {
    title: "B. The bubble runs on",
    subtitle:
      "The bubble's grey background wraps the text and the files, with a separator between them.",
    layout: "extended",
  },
  {
    title: "C. A strip of chips under the separator",
    subtitle: "Apple Mail's way: a compact chip per file — the icon and the name.",
    layout: "strip",
  },
  {
    title: "D. The files below the bubble",
    subtitle: "What the preview had: the files under the bubble, as rows.",
    layout: "below",
  },
  {
    title: "E. The cards above, without the mention",
    subtitle:
      "Claude shows no chip for an attachment: the sentence names the file only by the card.",
    layout: "above",
    mentionUploads: false,
  },
];

export function AttachmentsDemo() {
  return (
    <main className="demo-page">
      <header className="demo-page-header">
        <h1>The files a sent message carries</h1>
        <p className="demo-page-lede">
          Each shape draws the same three messages: a document, some images, and a file the
          person only mentions — and, in the first, a message that is only photos.
        </p>
      </header>
      {VARIANTS.map((variant) => {
        const messages = variant.all
          ? [ALL_THREE, DOCUMENT, IMAGES, REFERENCE, IMAGES_ONLY]
          : variant.imagesOnly
            ? [DOCUMENT, IMAGES, REFERENCE, IMAGES_ONLY]
            : [DOCUMENT, IMAGES, REFERENCE];
        return (
          <section className="demo-page-panel" key={variant.title}>
            <h2 className="demo-page-panel-title">{variant.title}</h2>
            <p className="demo-page-panel-subtitle">{variant.subtitle}</p>
            <div className="demo-page-panel-body">
              {messages.map((item) => (
                <div className="demo-msg-row" key={item.id}>
                  <FileViewerContext.Provider value={{ open: () => {} }}>
                    <AttachmentContext.Provider value={{ projectDir: PROJECT, client: CLIENT }}>
                      <UserMessage
                        item={item}
                        layout={variant.layout}
                        mentionUploads={variant.mentionUploads ?? true}
                      />
                    </AttachmentContext.Provider>
                  </FileViewerContext.Provider>
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </main>
  );
}
