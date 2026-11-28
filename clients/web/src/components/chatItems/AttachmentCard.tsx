/**
 * One file, as a card above the message: the type's own icon, the
 * file's name, and its type and size under it — the way a mail
 * attachment reads. Clicking opens it in the read-only viewer.
 */

import type { MessageAttachment } from "../../chat/messageAttachments";
import { FileTypeIcon } from "../FileTypeIcon";
import { useFileViewer } from "../pages/files/viewerContext";

export function AttachmentCard({ attachment }: { attachment: MessageAttachment }) {
  const viewer = useFileViewer();
  const meta = [attachment.label, attachment.sizeLabel].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      className="msg-att-card msg-att-card-file"
      title={attachment.path}
      aria-label={attachment.name}
      onClick={() => viewer?.open(attachment.path)}
    >
      <span className="msg-att-card-icon">
        <FileTypeIcon name={attachment.name} size={30} />
      </span>
      <span className="msg-att-card-body">
        <span className="msg-att-card-name">{attachment.name}</span>
        {meta && <span className="msg-att-card-meta">{meta}</span>}
      </span>
    </button>
  );
}
