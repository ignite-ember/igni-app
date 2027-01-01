import { useEffect, useRef, useState } from "react";

import { LockIcon } from "../components/Icons";
import { IosList, IosRow, IosScreen, NavButton } from "./Ios";
import { closeSettingsSheet, openSettingsSheet, READ_OPTIONS, setOwnGateway, useManaged } from "./managed";
import { ownGateway, type ManagedKey, type ManagedSettings } from "./managedConfig";
import { isIosApp } from "./mobileApp";
import { signOut, useSession } from "./session";
import { isOwnBuild } from "./signIn";
import { LockSettings } from "./PhoneLock";
import { DeviceSettings } from "./PhoneDevice";
import { useSheetDrag } from "./useSheetDrag";

const SHEET_MS = 320;

/** A gateway's name as a row shows it: its host. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Not connected, so nobody to show as signed in: the sidebar's foot says
 *  so, and where igni is trying, and opens the Server sheet, where a wrong
 *  gateway is put right or the organization's help is found. */
export function PhoneServerChip() {
  const { state, gateway } = useManaged();
  return (
    <button type="button" className="chip phone-server-chip" onClick={openSettingsSheet}>
      <span className="chip-identity">
        <span className="chip-label">Not connected</span>
        <span className="chip-sub">
          {gateway ? hostOf(gateway) : "igni cloud"}
          {state.managed.has("gatewayUrl") && <LockIcon size={10} />}
        </span>
      </span>
    </button>
  );
}

/** The account menu's Server row: where igni connects, and a lock when the
 *  organization set it. */
export function PhoneServerRow({ onOpen }: { onOpen: () => void }) {
  const { state, gateway } = useManaged();
  const locked = state.managed.has("gatewayUrl");
  return (
    <button
      type="button"
      className="popup-item account-menu-theme phone-server-row"
      onClick={() => {
        onOpen();
        openSettingsSheet();
      }}
    >
      <span className="cmd">Server</span>
      <span className="phone-server-row-detail">
        {gateway ? hostOf(gateway) : "igni cloud"}
        {locked && <LockIcon size={12} />}
      </span>
    </button>
  );
}

/** How a managed setting reads: its name, and its value in words. */
const LABELS: { [K in ManagedKey]?: (s: ManagedSettings) => { title: string; value: string; long?: boolean } } = {
  tenantId: (s) => ({ title: "Tenant", value: s.tenantId, long: true }),
  oidcIssuer: (s) => ({ title: "Sign-in issuer", value: s.oidcIssuer, long: true }),
  oidcClientId: (s) => ({ title: "Sign-in client", value: s.oidcClientId, long: true }),
  allowUserGatewayChange: (s) => ({ title: "Choose Another Gateway", value: s.allowUserGatewayChange ? "Allowed" : "Not allowed" }),
  pushMode: (s) => ({ title: "Notifications", value: s.pushMode === "relay" && isOwnBuild() ? "For each ask" : "Only while open" }),
  allowNotificationApprovals: (s) => ({ title: "Approve from Notifications", value: s.allowNotificationApprovals ? "On" : "Off" }),
  // Both igni's lock (appLock.ts) and the approvals that need the strong key.
  requireBiometrics: (s) => ({
    title: isIosApp() ? "Face ID" : "Biometrics",
    value: s.requireBiometrics ? "Required" : "Not required",
  }),
  blockScreenshots: (s) => ({ title: "Hide in Screenshots", value: s.blockScreenshots ? "On" : "Off" }),
  allowCopyOut: (s) => ({ title: "Copy out of igni", value: s.allowCopyOut ? "Allowed" : "Off" }),
  offlineCacheMB: (s) => ({ title: "Offline Cache", value: s.offlineCacheMB ? `${s.offlineCacheMB} MB` : "Off" }),
  clientIdentity: (s) => ({ title: "Client Certificate", value: s.clientIdentity === "managed" ? "From your organization" : "None" }),
  configVersion: (s) => ({ title: "Configuration", value: `Version ${s.configVersion}` }),
};

/**
 * The Server sheet: who is signed in, and Sign Out (APP-4); the gateway
 * igni connects to, and what the organization's MDM set on this phone. A gateway the MDM set is shown
 * locked; otherwise, where the organization allows it, the person can
 * type their own. Every other setting the MDM sent is listed, locked, with
 * its support link and anything it sent that igni could not use.
 */
export function PhoneSettingsSheet() {
  const { sheet } = useManaged();
  if (!sheet) return null;
  return <SettingsSheet />;
}

function SettingsSheet() {
  const { state, own, gateway } = useManaged();
  const { settings, managed, ignored, present } = state;
  const session = useSession();
  const signedIn = session.kind === "signedIn" ? session.session : null;
  const [closing, setClosing] = useState(false);
  const [typed, setTyped] = useState(own);
  const [problem, setProblem] = useState("");
  useEffect(() => setTyped(own), [own]);

  const close = () => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(closeSettingsSheet, SHEET_MS);
  };
  const sheet = useRef<HTMLDivElement>(null);
  useSheetDrag(sheet, close);
  /** Keep the typed gateway; false where it cannot be one. A new one
   *  reconnects the app, so it is kept on Done, not on every letter. */
  const save = (): boolean => {
    const read = ownGateway(typed, READ_OPTIONS);
    if (!read.ok) {
      setProblem(read.why);
      return false;
    }
    setProblem("");
    setTyped(read.value);
    if (read.value !== own) setOwnGateway(read.value);
    return true;
  };
  const changeable = !managed.has("gatewayUrl") && settings.allowUserGatewayChange;

  const gatewayLocked = managed.has("gatewayUrl");
  const listed = (Object.keys(LABELS) as ManagedKey[]).filter(
    (k) => managed.has(k) && !(k === "allowUserGatewayChange" && gatewayLocked),
  );
  const hidesShots = settings.blockScreenshots && managed.has("blockScreenshots");

  return (
    <div className={`ios-sheet-overlay${closing ? " is-closing" : ""}`} onClick={close}>
      <div ref={sheet} className="ios-sheet phone-settings" role="dialog" aria-modal="true" aria-label="Server" onClick={(e) => e.stopPropagation()}>
        <div className="ios-sheet-grabber" aria-hidden="true" />
        <div className="ios-sheet-body">
          <IosScreen
            title="Server"
            trailing={<NavButton onClick={() => (!changeable || save()) && close()}>Done</NavButton>}
          >
            {signedIn && (
              <IosList
                header="Account"
                footer={`Signed in to ${hostOf(signedIn.server)} until ${new Date(signedIn.expiresAt).toLocaleDateString(undefined, { day: "numeric", month: "long" })}.`}
              >
                <IosRow title={signedIn.who || "Signed in"} subtitle={signedIn.org || hostOf(signedIn.server)} />
              </IosList>
            )}
            {signedIn && <LockSettings />}
            {signedIn && <DeviceSettings />}

            {gatewayLocked ? (
              <IosList
                header="Gateway"
                footer="Set by your organization. igni connects here, and it can’t be changed on this phone."
              >
                <IosRow
                  title={hostOf(settings.gatewayUrl)}
                  subtitle={settings.gatewayUrl}
                  trailing={<LockIcon size={13} />}
                />
              </IosList>
            ) : settings.allowUserGatewayChange ? (
              <IosList
                header="Gateway"
                footer={
                  problem ? (
                    <span className="phone-settings-problem" role="alert">
                      {problem}
                    </span>
                  ) : (
                    "Your organization’s Fleet gateway, as igni’s desktop app has it. igni connects there when you tap Done; leave it empty for igni cloud."
                  )
                }
              >
                <form
                  className="ios-row phone-settings-field"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (save()) (document.activeElement as HTMLElement | null)?.blur();
                  }}
                >
                  <input
                    type="url"
                    inputMode="url"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="done"
                    aria-label="Gateway address"
                    placeholder="igni cloud"
                    value={typed}
                    aria-invalid={problem ? true : undefined}
                    onChange={(e) => {
                      setTyped(e.target.value);
                      setProblem("");
                    }}
                  />
                </form>
              </IosList>
            ) : (
              <IosList header="Gateway" footer="Your organization keeps igni on igni cloud.">
                <IosRow title="igni cloud" trailing={<LockIcon size={13} />} />
              </IosList>
            )}

            {present && (listed.length > 0 || settings.supportUrl) && (
              <IosList
                header="Set by Your Organization"
                footer={
                  hidesShots && isIosApp()
                    ? "Your organization manages igni on this phone. On iOS, igni is hidden in the app switcher and in screen recordings; iOS lets no app stop a screenshot."
                    : "Your organization manages igni on this phone. These can’t be changed here."
                }
              >
                {listed.map((k) => {
                  const { title, value, long } = LABELS[k]!(settings);
                  return long ? (
                    <IosRow key={k} title={title} subtitle={value} trailing={<LockIcon size={13} />} />
                  ) : (
                    <IosRow key={k} title={title} detail={value} trailing={<LockIcon size={13} />} />
                  );
                })}
                {settings.supportUrl && (
                  <a className="ios-row phone-settings-link" href={settings.supportUrl} target="_blank" rel="noreferrer">
                    <span className="ios-row-text">
                      <span className="ios-row-title">Get Help</span>
                      <span className="ios-row-subtitle">{hostOf(settings.supportUrl) || settings.supportUrl}</span>
                    </span>
                  </a>
                )}
              </IosList>
            )}

            {ignored.length > 0 && (
              <IosList
                header="Not Applied"
                footer="igni couldn’t use these values, keeps its own for them, and has told your organization’s MDM."
              >
                {ignored.map((i) => (
                  <IosRow key={i.key} title={i.key} subtitle={`The value ${i.why}.`} />
                ))}
              </IosList>
            )}

            {signedIn && (
              <IosList>
                <button type="button" className="ios-row phone-sign-out" onClick={() => void signOut()}>
                  Sign Out
                </button>
              </IosList>
            )}

            {!present && !gateway && (
              <p className="phone-settings-note">No organization manages igni on this phone.</p>
            )}
          </IosScreen>
        </div>
      </div>
    </div>
  );
}
