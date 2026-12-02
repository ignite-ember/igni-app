import { FolderIcon } from "./Icons";

/** The folder this session is locked to; clicking it picks another.
 *  `cloud` on the desktop's cloud side: the folder is the VM's
 *  workspace, and the pick is the in-app picker over the VM's folders. */
export function ProjectChip({
  projectDir,
  onPick,
  cloud = false,
}: {
  projectDir: string;
  onPick: () => void;
  cloud?: boolean;
}) {
  return (
    <button
      className="chip"
      title={
        cloud
          ? `Your cloud igni's workspace${projectDir ? `: ${projectDir}` : ""} — click to lock a different folder`
          : projectDir
            ? `Session locked to ${projectDir} — click to lock a different project`
            : "Lock this session to a project folder"
      }
      onClick={onPick}
    >
      <FolderIcon />{" "}
      <span className="chip-label chip-label-path">
        {/* Isolated, so the right-to-left truncation does not reorder the path. */}
        {projectDir ? `⁨${projectDir}⁩` : "project"}
      </span>
    </button>
  );
}
