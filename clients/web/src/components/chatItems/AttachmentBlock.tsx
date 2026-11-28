/**
 * The files a sent message carries.
 *
 * Claude's way, and the app's: the images in their own row, cropped
 * into cards; the files in their own row, as compact chips; and the
 * bubble under them, holding the text alone.
 *
 * A file that cannot be shown as an image — too large, not an image, a
 * read that failed — is a file chip instead, so the block always says
 * what the message carried. The other two shapes (a strip of chips
 * inside the bubble, the files under it as rows) are for the demo.
 */

import { useCallback, useState } from "react";

import type { MessageAttachment } from "../../chat/messageAttachments";
import { thumbnailCache, type ThumbnailCache } from "../../chat/thumbnailCache";
import type { IgniClient } from "../../protocol/client";
import { AttachmentCard } from "./AttachmentCard";
import { AttachmentChip } from "./AttachmentChip";
import { AttachmentRow } from "./AttachmentRow";
import { AttachmentThumb } from "./AttachmentThumb";

/** How the files are drawn. */
export type AttachmentStyle = "claude" | "cards" | "strip" | "rows";

/** How many images are drawn as image cards; the rest are file chips. */
export const MAX_IMAGE_CARDS = 6;

export function AttachmentBlock({
  uploads,
  client,
  style = "claude",
  cache = thumbnailCache,
  inside = false,
  separated = false,
  full = false,
}: {
  uploads: MessageAttachment[];
  /** The client the bytes are read over; null where there is none. */
  client: IgniClient | null;
  style?: AttachmentStyle;
  cache?: ThumbnailCache;
  /** The files are inside the bubble, under the text. */
  inside?: boolean;
  /** A separator between the text and the files. */
  separated?: boolean;
  /** The files fill the bubble's width — a message that is only files. */
  full?: boolean;
}) {
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const onUnavailable = useCallback((path: string) => {
    setUnavailable((known) => (known.includes(path) ? known : [...known, path]));
  }, []);

  if (!uploads.length) return null;
  const classes = (extra: string) =>
    [
      "msg-attachments",
      extra,
      inside ? "msg-attachments--inside" : "",
      separated ? "msg-attachments--separated" : "",
      full ? "msg-attachments--full" : "",
    ]
      .filter(Boolean)
      .join(" ");

  if (style === "rows") {
    return (
      <div className={classes("msg-attachments-rows")}>
        {uploads.map((upload) => (
          <AttachmentRow key={upload.path} attachment={upload} />
        ))}
      </div>
    );
  }
  if (style === "cards") {
    // Every file as a card of its own, in one row.
    return (
      <div className={classes("msg-attachments-cards")}>
        {uploads.map((upload) => (
          <AttachmentCard key={upload.path} attachment={upload} />
        ))}
      </div>
    );
  }
  if (style === "strip") {
    return (
      <div className={classes("msg-attachments-strip")}>
        {uploads.map((upload) => (
          <AttachmentChip key={upload.path} attachment={upload} />
        ))}
      </div>
    );
  }

  // The images in their own row, the files in their own: an image that
  // cannot be shown, and any image past the cap, is a file chip.
  const images = uploads
    .filter((upload) => upload.image)
    .slice(0, MAX_IMAGE_CARDS)
    .filter((upload) => !unavailable.includes(upload.path));
  const files = uploads.filter((upload) => !images.includes(upload));
  return (
    <div className={classes("msg-attachments-claude")}>
      {images.length > 0 && (
        <div className="msg-attachments-row msg-attachments-images">
          {images.map((upload) => (
            <AttachmentThumb
              key={upload.path}
              attachment={upload}
              client={client}
              cache={cache}
              onUnavailable={onUnavailable}
            />
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div className="msg-attachments-row msg-attachments-files">
          {files.map((upload) => (
            <AttachmentChip key={upload.path} attachment={upload} />
          ))}
        </div>
      )}
    </div>
  );
}
