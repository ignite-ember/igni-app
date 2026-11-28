/**
 * One file, as a chip in the strip above the message: its type's icon
 * and its name, and nothing else. Clicking opens it in the read-only
 * viewer.
 */

import type { MessageAttachment } from "../../chat/messageAttachments";
import { FileTypeIcon } from "../FileTypeIcon";
import { useFileViewer } from "../pages/files/viewerContext";

export function AttachmentStrip({ attachment }: { attachment: MessageAttachment }) {
  const viewer = useFileViewer();
  return (
    <button
      type="button"
      className="msg-att-strip-item"
      title={attachment.path}
      aria-label={attachment.name}
      onClick={() => viewer?.open(attachment.path)}
    >
      <span className="msg-att-strip-icon">
        <FileTypeIcon name={attachment.name} size={13} />
      </span>
      <span className="msg-att-strip-name">{attachment.name}</span>
    </button>
  );
}
