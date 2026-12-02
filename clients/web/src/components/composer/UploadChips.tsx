import type { PendingUpload } from "./useAttachments";

/** Uploads in flight show as chips until the backend returns a path,
 *  which then joins the draft as a pill. On the cloud side the chip says
 *  where the file is going. */
export function UploadChips({ uploads, cloud = false }: { uploads: PendingUpload[]; cloud?: boolean }) {
  if (!uploads.length) return null;
  const going = cloud ? "uploading to your cloud workspace…" : "uploading…";
  return (
    <div className="composer-attachments">
      {uploads.map((u) => (
        <span key={u.key} className="composer-chip-attach uploading" title={`${u.name} (${going})`}>
          <span className="composer-chip-name">{u.name}</span>
        </span>
      ))}
    </div>
  );
}
