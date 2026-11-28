/**
 * The files a sent message carries.
 *
 * Three ways to draw them: cards (an image cropped into a card, a
 * document in a card of its own), a compact strip of chips, or the
 * rows under the message.
 *
 * A file that cannot be shown as an image — too large, not an image, a
 * read that failed — is drawn as a file card instead, so the block
 * always says what the message carried.
 */

import { useCallback, useState } from "react";

import type { MessageAttachment } from "../../chat/messageAttachments";
import { thumbnailCache, type ThumbnailCache } from "../../chat/thumbnailCache";
import type { IgniClient } from "../../protocol/client";
import { AttachmentCard } from "./AttachmentCard";
import { AttachmentRow } from "./AttachmentRow";
import { AttachmentStrip } from "./AttachmentStrip";
import { AttachmentThumb } from "./AttachmentThumb";

/** How the files are drawn. */
export type AttachmentStyle = "cards" | "strip" | "rows";

/** How many images are drawn as image cards; the rest are file cards. */
export const MAX_IMAGE_CARDS = 6;

export function AttachmentBlock({
  uploads,
  client,
  style = "cards",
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
  if (style === "strip") {
    return (
      <div className={classes("msg-attachments-strip")}>
        {uploads.map((upload) => (
          <AttachmentStrip key={upload.path} attachment={upload} />
        ))}
      </div>
    );
  }

  // The image cards: the first few images, and the rest as file cards.
  const imageCards = uploads
    .filter((upload) => upload.image)
    .slice(0, MAX_IMAGE_CARDS)
    .map((upload) => upload.path);
  const cards = uploads.map((upload) => ({
    upload,
    image: imageCards.includes(upload.path) && !unavailable.includes(upload.path),
  }));
  return (
    <div className={classes("msg-attachments-cards")}>
      {cards.map(({ upload, image }) =>
        image ? (
          <AttachmentThumb
            key={upload.path}
            attachment={upload}
            client={client}
            cache={cache}
            onUnavailable={onUnavailable}
          />
        ) : (
          <AttachmentCard key={upload.path} attachment={upload} />
        ),
      )}
    </div>
  );
}
