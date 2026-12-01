import type { Ref } from "react";
import { Monogram } from "@ignite-ember/ui-react";

import type { StatusUpdate } from "../protocol/messages";
import { ChevronIcon } from "./Icons";
import { Button } from "./page/Button";

/** The account chip: who is signed in, or the way to sign in.
 *
 *  Who is signed in is `cloud_email`, the address on disk, which is
 *  what the sign-in wall goes by too. `cloud_connected` says whether the
 *  igni server answered the last request: an air-gapped, on-prem
 *  install can be signed in and still have no server to talk to, so it
 *  never decides between the chip and the sign-in action. It is said on
 *  the chip itself — and said plainly, because "not connected" reads
 *  like "you are not signed in", which is a different thing. Nothing is
 *  shown until the first status arrives, rather than "Sign in to igni"
 *  flashing at somebody signed in.
 *
 *  ``pending`` is a status that cannot say who is signed in yet: on the
 *  desktop's cloud side the VM's igni names nobody, and this computer's
 *  account-only backend answers a few seconds after the switch. Until it
 *  has, the chip is a neutral, inert "Account" — never the sign-in
 *  action.
 *
 *  A chip states a fact, so the signed-in and the pending state are
 *  chips. Signing in is an action, so that is the button kit's own
 *  button, and it names its target. */
export function AccountChip({
  status,
  name,
  subtitle,
  onOpenAccount,
  onLogIn,
  buttonRef,
  pending = false,
}: {
  status: Pick<StatusUpdate, "cloud_email" | "cloud_connected"> | null;
  name: string;
  /** The second line under the name — the group this person's agents
   *  come from, or the address when they are in no group. Omitted when
   *  it would only repeat the name. */
  subtitle?: string;
  onOpenAccount: () => void;
  onLogIn: () => void;
  /** The account button, for the menu to hand focus back to. */
  buttonRef?: Ref<HTMLButtonElement>;
  /** Who is signed in is not known yet (see above). */
  pending?: boolean;
}) {
  if (status === null) return null;
  if (pending && !status.cloud_email) {
    // The same chip as every other state, inert and busy: nobody is
    // known to be signed in yet, and that is a fact, not an action.
    return (
      <button className="chip" title="Checking who is signed in" aria-busy="true" disabled>
        Account
      </button>
    );
  }
  if (status.cloud_email) {
    // Signed in, and the igni server answered the last request.
    const serverAnswers = status.cloud_connected;
    return (
      <button
        ref={buttonRef}
        className="chip"
        title={
          serverAnswers
            ? "Account"
            : "Account: signed in, but the igni server is not answering"
        }
        onClick={onOpenAccount}
      >
        {/* A monogram, not an avatar: nothing in the product stores an
            uploaded picture, and inventing a silhouette for everybody
            says less than two letters of their own name. The portal
            draws the same thing from the same source. */}
        <Monogram name={name} />{" "}
        {/* Name over the group (or the address when in no group), the
            way an account row reads in most apps. The second line is
            dropped when it would only repeat the name. */}
        <span className="chip-identity">
          <span className="chip-label">{name}</span>
          {subtitle && subtitle !== name && <span className="chip-sub">{subtitle}</span>}
          {/* The person is signed in; the server is the one that is away.
              The chip says so in words, not only on a hover. */}
          {!serverAnswers && <span className="chip-sub">Server not answering</span>}
        </span>{" "}
        {/* The marker is there so the chip reads at a glance; the words
            above and the title say it in full for the screen reader. */}
        {!serverAnswers && (
          <span
            className="dot not-answering"
            role="img"
            aria-label="The igni server is not answering"
          />
        )}
        {/* The menu rises out of the sidebar's foot, so the chevron
            points the way it opens. */}
        <ChevronIcon size={9} up />
      </button>
    );
  }
  // Signed out: signing in is an action, so it is the button kit's
  // button, and it names the target it opens.
  return (
    <Button variant="primary" size="sm" onClick={onLogIn}>
      Sign in to igni
    </Button>
  );
}
