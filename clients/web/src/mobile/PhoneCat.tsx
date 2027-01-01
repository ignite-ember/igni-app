/**
 * igni mobile's cat: the chat's own (`components/ChatCat.tsx`), with the
 * app's opening. As the app opens it waits in the middle of the screen,
 * pops in there and goes again, then comes in at its place once the chat
 * has (`opening.ts`).
 */
import type { AvatarLook } from "../chat/botAvatarLook";
import { ChatCat } from "../components/ChatCat";
import { CAT_IN_MS, catReady, holdsCat, openingPhase, watchOpening } from "./opening";

export function PhoneCat({ look }: { look: AvatarLook }) {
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
        comesInMs: CAT_IN_MS,
      }}
    />
  );
}
