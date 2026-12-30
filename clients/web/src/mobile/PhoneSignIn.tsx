/**
 * igni mobile's sign-in screen (APP-4), in front of the app until there is
 * a session (`session.ts`). The app itself, and its connection, start only
 * once signed in.
 *
 * Phones are held from the bottom, so the field and Continue sit low, by
 * the thumb, and rise with the keyboard. Where the organization's MDM set
 * the server, Continue alone; otherwise one field takes a work email,
 * which finds the company's server, or the server's address. Continue
 * opens the system browser, where the person signs in with their company.
 */
import { useState, type ReactNode } from "react";

import { BrandMark } from "../components/BrandMark";
import { LockIcon } from "../components/Icons";
import { IosList, IosRow } from "./Ios";
import { PhoneApprovalsInbox } from "./PhoneApprovals";
import { useKeyboardInset } from "./keyboardInset";
import { useManaged } from "./managed";
import {
  findServer,
  isNative,
  managedServer,
  mobileWsUrl,
  offeredServer,
  signInRequired,
  signInTo,
  signOut,
  useSession,
  type SessionPhase,
} from "./session";
import { typedFormOf } from "./signIn";
import { LockCover } from "./PhoneLock";

/** A server's name as the screen shows it: its host. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** The app, once signed in; the sign-in screen until then. */
export function SignInGate({ children }: { children: ReactNode }): ReactNode {
  const phase = useSession();
  useManaged();
  if (!signInRequired()) return <>{children}</>;
  if (phase.kind === "loading") return null;
  if (phase.kind === "signedIn") {
    // In a browser the dev server's `?ws=` backend stands in for a gateway.
    // Locked, igni's cover sits over the app, which stays as it was under it.
    if (mobileWsUrl() || !isNative())
      return (
        <>
          {children}
          <LockCover />
        </>
      );
    return (
      <>
        <NoCloud who={phase.session.who} server={phase.session.server} reason={phase.session.noGateway} />
        <LockCover />
      </>
    );
  }
  return <SignInScreen phase={phase} />;
}

function SignInScreen({ phase }: { phase: Exclude<SessionPhase, { kind: "loading" | "signedIn" }> }) {
  const managed = managedServer();
  const offered = offeredServer();
  const [typed, setTyped] = useState(() => (managed || !offered ? "" : typedFormOf(offered)));
  const [finding, setFinding] = useState(false);
  const [problem, setProblem] = useState("");
  const busy = finding || phase.kind === "signingIn";
  // The field and Continue rise with the keyboard, as the composer does.
  useKeyboardInset(true);
  const shown = problem || (phase.kind === "signedOut" ? phase.problem : "");

  const go = async () => {
    if (busy) return;
    setProblem("");
    let server = managed;
    if (!server) {
      setFinding(true);
      const found = await findServer(typed);
      setFinding(false);
      if (!found.ok) {
        setProblem(found.why);
        return;
      }
      server = found.value;
    }
    (document.activeElement as HTMLElement | null)?.blur();
    await signInTo(server);
  };

  const alert = shown ? (
    <span className="phone-settings-problem" role="alert">
      {shown}
    </span>
  ) : null;

  return (
    <main className="phone-sign-in" aria-labelledby="phone-sign-in-title">
      <div className="phone-sign-in-top">
        <span className="phone-sign-in-mark" aria-hidden="true">
          <BrandMark mark={null} size={60} />
        </span>
        <h1 id="phone-sign-in-title" className="phone-sign-in-title">
          Sign in to igni
        </h1>
        <p className="phone-sign-in-lede">
          {managed
            ? "Your organization set up igni on this phone. Sign in with your work account."
            : "Enter your work email, and igni finds your company’s server."}
        </p>
      </div>
      <form
        className="phone-sign-in-form"
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        {managed ? (
          <IosList header="Server" footer={alert ?? "Set by your organization."}>
            <IosRow title={hostOf(managed)} trailing={<LockIcon size={13} />} />
          </IosList>
        ) : (
          <IosList footer={alert ?? "Or enter your igni server’s address."}>
            <label className="ios-row phone-settings-field">
              <input
                type="text"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                aria-label="Work email or server address"
                placeholder="you@company.com"
                value={typed}
                disabled={busy}
                aria-invalid={shown ? true : undefined}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setProblem("");
                }}
              />
            </label>
          </IosList>
        )}
        <button
          type="submit"
          className="phone-sign-in-continue"
          disabled={busy || (!managed && !typed.trim())}
          aria-busy={busy || undefined}
        >
          {busy && <span className="phone-approval-spinner" aria-hidden="true" />}
          {finding ? "Finding Your Server…" : busy ? "Signing In…" : "Continue"}
        </button>
        <p className="phone-sign-in-note">
          You sign in with your company in the browser. Your password goes only to its sign-in page.
        </p>
      </form>
    </main>
  );
}

/** What igni server's reasons mean to the person (`/v1/me/cloud`). */
const REASONS: Record<string, string> = {
  fleet_not_configured: "igni doesn’t run in the cloud on this server yet.",
  group_local_only: "Your group runs igni on computers only, not in the cloud.",
  inactive: "Your cloud igni is switched off.",
  not_licensed: "This server’s licence doesn’t include cloud igni.",
};

/** Signed in, but with nowhere to connect: a phone has no igni of its own. */
function NoCloud({ who, server, reason }: { who: string; server: string; reason: string }) {
  const [leaving, setLeaving] = useState(false);
  return (
    <main className="phone-sign-in" aria-labelledby="phone-sign-in-title">
      <div className="phone-sign-in-top">
        <span className="phone-sign-in-mark" aria-hidden="true">
          <BrandMark mark={null} size={60} />
        </span>
        <h1 id="phone-sign-in-title" className="phone-sign-in-title">
          No cloud igni yet
        </h1>
        <p className="phone-sign-in-lede">
          {REASONS[reason] ?? "igni server has no cloud igni for you."} The phone app works with your cloud igni, so
          ask your administrator to turn it on for you.
        </p>
      </div>
      <div className="phone-sign-in-form">
        {/* Approvals come from igni server and DocChain, not the cloud
            igni: what waits on the person can be decided here too (APP-7). */}
        <PhoneApprovalsInbox fullScreen />
        <IosList header="Signed In">
          <IosRow title={who || "Signed in"} subtitle={hostOf(server)} />
        </IosList>
        <button
          type="button"
          className="phone-sign-in-continue is-secondary"
          disabled={leaving}
          onClick={() => {
            setLeaving(true);
            void signOut();
          }}
        >
          Sign Out
        </button>
      </div>
    </main>
  );
}
