import type { UpdateInfo } from "../update/updateInfo";
import { Button } from "./page/Button";

/**
 * The footer under the composer, for what is secondary: the update
 * waiting. The status chips (the watcher, extensions') sit in the
 * header; the session and its context in the composer dock, and the
 * group at the foot of the sidebar. It collapses to nothing (``:empty``)
 * when there is nothing to say.
 *
 * The update is the shared button kit's quiet secondary, and it names
 * its target — "Update igni to v1.0.9". The accent hue is a brand
 * colour, not a state: it says nothing about an update waiting, so
 * the old orange pill is gone. The toast of the same update (the
 * "update" notification category) carries the hue it wants; this one
 * is the same action in the app's own voice.
 */
export function StatusLine({
  pendingUpdate,
  onShowUpdate,
}: {
  pendingUpdate: UpdateInfo | null;
  onShowUpdate: (info: UpdateInfo) => void;
}) {
  return (
    <div className="statusline" style={{ marginTop: 0, paddingBottom: 8 }}>
      {pendingUpdate && (
        <Button variant="secondary" size="sm" onClick={() => onShowUpdate(pendingUpdate)}>
          Update igni to v{pendingUpdate.latestVersion}
        </Button>
      )}
    </div>
  );
}
