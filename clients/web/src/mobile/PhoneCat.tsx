/**
 * igni mobile's cat: the chat's own (`components/ChatCat.tsx`), with the
 * app's opening. As the app opens it waits in the middle of the screen,
 * pops in there, then glides to its place as the chat fades in, as its
 * three thinking dots for the first part of the way (`opening.ts`).
 */
import { useSyncExternalStore } from "react";

import type { AvatarLook } from "../chat/botAvatarLook";
import { ChatCat } from "../components/ChatCat";
import {
  GLIDE_IN_MS,
  catReady,
  holdsCat,
  openingDots,
  openingPhase,
  watchOpening,
  watchOpeningDots,
} from "./opening";

export function PhoneCat({ look }: { look: AvatarLook }) {
  const dots = useSyncExternalStore(watchOpeningDots, openingDots, () => false);
  return (
    <ChatCat
      look={look}
      className="phone-cat"
      drawnAtRest
      opening={{
        holdsCat,
        ready: catReady,
        onRelease: (release) =>
          watchOpening(() => {
            if (openingPhase() === "in") release();
          }),
        glideMs: GLIDE_IN_MS,
        dots,
      }}
    />
  );
}
