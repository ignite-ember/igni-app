/**
 * The person's spaces, at the top of the Chats panel (APP-18).
 *
 * Each space is a machine of its own with its own chats; the Chats panel
 * shows the open one's. Shown once the person keeps two or more and the
 * phone reaches them through a gateway (the dev server's `?ws=` backend
 * is one machine). An iOS inset list: each space by name, its profile
 * under it, a check on the open one. Picking another keeps it
 * (`spaceChoice.ts`) and loads the page again, which connects to it, as a
 * change of gateway does: a page connects once.
 *
 * Read again whenever the app comes back to the front. A kept space that
 * is no longer the person's (deleted from the desktop, say) cannot be
 * opened, so the phone goes back to their own VM.
 */
import { useEffect, useState } from "react";

import { CheckIcon } from "../components/Icons";
import { IosList, IosRow } from "./Ios";
import { http, mobileWsUrl, useSession } from "./session";
import { keepSpace, keptSpace } from "./spaceChoice";
import { openSpace, spacesOf, type Space } from "./spaces";

/** Load the page again: it connects to the space now kept. */
function reopen(): void {
  window.location.reload();
}

export function PhoneSpaces({ reload = reopen }: { reload?: () => void }) {
  const phase = useSession();
  const session = phase.kind === "signedIn" ? phase.session : null;
  const [spaces, setSpaces] = useState<Space[] | null>(null);
  const [opening, setOpening] = useState("");

  useEffect(() => {
    if (!session) {
      setSpaces(null);
      return;
    }
    let live = true;
    const read = async () => {
      const listed = await spacesOf(http, session.server, session.token);
      // Not answered: the last list stands.
      if (!live || listed === null) return;
      if (openSpace(listed, keptSpace(session.server)).stale) {
        keepSpace(session.server, "");
        reload();
        return;
      }
      setSpaces(listed);
    };
    void read();
    const onVisible = () => {
      if (document.visibilityState === "visible") void read();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [session, reload]);

  if (!session || !spaces || spaces.length < 2 || !mobileWsUrl()) return null;
  const open = openSpace(spaces, keptSpace(session.server)).id;
  const choose = (space: Space) => {
    if (opening) return;
    setOpening(space.id);
    keepSpace(session.server, space.isDefault ? "" : space.id);
    reload();
  };
  return (
    <div className="phone-spaces">
      <IosList header="Spaces">
        {spaces.map((space) =>
          space.id === open ? (
            <IosRow
              key={space.id}
              title={space.name}
              subtitle={space.profile || undefined}
              selected
              trailing={
                <span className="phone-space-check" role="img" aria-label="Open">
                  <CheckIcon size={14} />
                </span>
              }
            />
          ) : (
            <IosRow
              key={space.id}
              title={space.name}
              subtitle={space.profile || undefined}
              onClick={() => choose(space)}
              label={`Open ${space.name}`}
            />
          ),
        )}
      </IosList>
    </div>
  );
}
