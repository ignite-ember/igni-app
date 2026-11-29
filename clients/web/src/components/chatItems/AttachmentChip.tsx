/**
 * One file, as a compact chip: a little square badge carrying the
 * file's extension, and the file's name beside it. The path — and the
 * size, which the chip is too small for — are in the tooltip.
 *
 * Clicking opens the file in the read-only viewer.
 */

import type { MessageAttachment } from "../../chat/messageAttachments";
import { useFileViewer } from "../pages/files/viewerContext";

export function AttachmentChip({ attachment }: { attachment: MessageAttachment }) {
  const viewer = useFileViewer();
  const hint = attachment.sizeLabel ? `${attachment.path} · ${attachment.sizeLabel}` : attachment.path;
  return (
    <button
      type="button"
      className="msg-att-chip"
      title={hint}
      aria-label={attachment.name}
      onClick={() => viewer?.open(attachment.path)}
    >
      <span className="msg-att-chip-badge">{attachment.label}</span>
      <span className="msg-att-chip-name">{attachment.name}</span>
    </button>
  );
}
