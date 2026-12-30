/**
 * igni locked (appLock.ts): a cover over the app with igni's mark, and
 * Unlock low by the thumb, as on the sign-in screen; and the switch for it
 * in Settings. Under the cover the app stays as it was, out of reach:
 * inert, so neither a tap nor VoiceOver or TalkBack gets to it. The cover
 * also hides igni while the lock finds out how the phone unlocks, and asks
 * for a passcode where the organization requires a lock the phone can't do.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BrandMark } from "../components/BrandMark";
import { LockIcon } from "../components/Icons";
import { IosList, IosRow, IosSwitch } from "./Ios";
import {
  chooseLock,
  lockRequired,
  recheckLock,
  unlockName,
  unlockNow,
  useLock,
  lockPresent,
  type Biometry,
} from "./appLock";
import { phonePlatform } from "./mobileApp";

const onIos = () => phonePlatform() === "ios";

/** How the phone's owner opens igni, in the words of the phone's own prompt. */
function howToOpen(biometry: Biometry): string {
  if (!onIos()) return "Use your fingerprint, face or screen lock to open igni.";
  if (biometry === "passcode") return "Use your passcode to open igni.";
  return `Use ${unlockName(biometry)} to open igni.`;
}

/** The cover, over everything while igni is locked. */
export function LockCover(): ReactNode {
  const { phase, biometry } = useLock();
  const covering = phase.kind === "checking" || phase.kind === "locked" || phase.kind === "noPasscode";
  const cover = useRef<HTMLElement>(null);

  // Everything else on the page is out of reach while covered.
  useLayoutEffect(() => {
    if (!covering) return;
    const others = [...document.body.children].filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && el !== cover.current && !el.inert && !["SCRIPT", "STYLE"].includes(el.tagName),
    );
    others.forEach((el) => (el.inert = true));
    return () => others.forEach((el) => (el.inert = false));
  }, [covering]);

  const ask = phase.kind === "locked" && phase.ask && !phase.asking;
  useEffect(() => {
    if (ask) void unlockNow();
  }, [ask]);

  if (!covering) return null;
  const ios = onIos();
  let body: ReactNode = null;
  if (phase.kind === "locked") {
    body = (
      <>
        <div className="phone-sign-in-top">
          <span className="phone-sign-in-mark" aria-hidden="true">
            <BrandMark mark={null} size={60} />
          </span>
          <h1 id="phone-lock-title" className="phone-sign-in-title">
            igni is locked
          </h1>
          <p className="phone-sign-in-lede">{howToOpen(biometry)}</p>
        </div>
        <div className="phone-sign-in-form">
          {phase.problem && (
            <span className="phone-settings-problem phone-lock-problem" role="alert">
              {phase.problem}
            </span>
          )}
          <button
            type="button"
            className="phone-sign-in-continue"
            disabled={phase.asking}
            onClick={() => void unlockNow()}
          >
            {ios ? `Unlock with ${unlockName(biometry)}` : "Unlock"}
          </button>
        </div>
      </>
    );
  } else if (phase.kind === "noPasscode") {
    body = (
      <>
        <div className="phone-sign-in-top">
          <span className="phone-sign-in-mark" aria-hidden="true">
            <BrandMark mark={null} size={60} />
          </span>
          <h1 id="phone-lock-title" className="phone-sign-in-title">
            {ios ? "Set a passcode" : "Set a screen lock"}
          </h1>
          <p className="phone-sign-in-lede">
            {ios
              ? "Your organization asks igni to lock on this phone. Set a passcode in Settings, then come back to igni."
              : "Your organization asks igni to lock on this phone. Set a screen lock in Settings, then come back to igni."}
          </p>
        </div>
        <div className="phone-sign-in-form">
          <button type="button" className="phone-sign-in-continue" onClick={() => void recheckLock()}>
            Try Again
          </button>
        </div>
      </>
    );
  }

  return createPortal(
    <section
      ref={cover}
      className="phone-sign-in phone-lock"
      role="dialog"
      aria-modal="true"
      aria-labelledby={body ? "phone-lock-title" : undefined}
      aria-label={body ? undefined : "igni is locked"}
      aria-busy={phase.kind === "checking" || undefined}
    >
      {body}
    </section>,
    document.body,
  );
}

/** Settings' switch for the lock: changing it asks the phone's owner first;
 *  the organization can keep it on. */
export function LockSettings(): ReactNode {
  const { phase, biometry } = useLock();
  const [busy, setBusy] = useState(false);
  if (!lockPresent()) return null;
  const ios = onIos();
  const title = ios ? `Require ${unlockName(biometry)}` : "Require Screen Lock";

  if (biometry === "none") {
    return (
      <IosList
        header="Privacy"
        footer={ios ? "Set a passcode in Settings to lock igni." : "Set a screen lock in Settings to lock igni."}
      >
        <IosRow title={title} detail="Off" />
      </IosList>
    );
  }

  const required = lockRequired();
  const asks = ios
    ? `igni asks for ${biometry === "passcode" ? "your passcode" : unlockName(biometry)}`
    : "igni asks for your fingerprint, face or screen lock";
  const footer = `${asks} when it opens, and when you come back after more than a few seconds away.${
    required ? " Your organization keeps this on." : ""
  }`;
  return (
    <IosList header="Privacy" footer={footer}>
      <IosRow
        title={title}
        trailing={
          required ? (
            <LockIcon size={13} />
          ) : (
            <IosSwitch
              checked={phase.kind !== "off"}
              label={title}
              onChange={async (next) => {
                if (busy) return;
                setBusy(true);
                await chooseLock(next);
                setBusy(false);
              }}
            />
          )
        }
      />
    </IosList>
  );
}
