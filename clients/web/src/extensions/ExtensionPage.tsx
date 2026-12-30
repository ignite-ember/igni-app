/**
 * An extension's page, as the app shows it.
 *
 * `ExtensionFrame` is the security boundary — origin, window, nonce
 * and method checks. This is the thing above it that knows about the
 * *app*: which extension this page belongs to, what state it is in,
 * and what to show when that state is not `READY`.
 *
 * Split because the frame was built, tested and never mounted for
 * months, and the reason was that mounting it needs app knowledge the
 * frame deliberately does not have.
 */
import { useCallback, useContext, useMemo } from "react";

import { Banner, Button, Empty } from "@ignite-ember/ui-react";

import { BackendStateContext } from "../cloud/backendContext";
import { windowSide } from "../cloud/backendState";
import { ExtensionFrame, type ExtensionFrameProps } from "./ExtensionFrame";
import { OpenOnWeb } from "./OpenOnWeb";
import { phoneLinkLabel } from "../mobile";

/** One extension, as `list_extensions` describes it. */
export interface ExtensionSummary {
  id: string;
  name: string;
  version: string;
  state: string;
  reason: string;
  origin: string;
  allow: string[];
  /** `icon`: the page's picture as a `data:image/svg+xml` URL, or empty. */
  pages: { kind: string; label: string; sidebar: boolean; entry: string; icon?: string }[];
  menu: { label: string; command: string; desc: string }[];
  /** Status chips this extension puts in the host's own chrome. */
  indicators: {
    id: string;
    label: string;
    source: string;
    opens: string;
    intervalSeconds: number;
  }[];
  /** What it can be configured with, and what it is configured to. */
  settings: {
    key: string;
    type: string;
    label: string;
    default?: unknown;
    options: string[];
  }[];
  values: Record<string, unknown>;
  /**
   * Its home on the web — its service's URL, which is the service's
   * `client_uri` — when one is known. Shown as "Open on the web".
   */
  web_url?: string | null;
  /**
   * Its own service, as its page reaches it (`bridge.service.url`),
   * when it has one a page may reach.
   */
  service_url?: string | null;
  /**
   * The version of the host object model its page talks to, which the
   * page's `hello` carries as `schemaVersion`. Absent from a backend
   * that does not report it.
   */
  host_schema_version?: string;
  /**
   * What it does not get because it collides with an extension higher
   * in the super admin's priority order.
   */
  switched_off?: { claim: string; reason: string }[];
  /** Its prompt edits that land nowhere: another extension's override lacks the section. */
  dropped?: { claim: string; reason: string }[];
  /**
   * What is wrong with it that does not stop it working — a tool whose
   * server reports other hints than its manifest declares.
   */
  problems?: string[];
  /**
   * Why it is faulty — its calls timed out or crashed three times in a
   * row, so igni restarted it and does not wait on its hooks — or empty
   * while it answers.
   */
  faulty?: string;
  /**
   * The tools it gives the agent, and what each says it is (`read-only,
   * local, idempotent`) — what the permission modes decide on.
   */
  tools?: { name: string; hints: string }[];
}

export interface ExtensionPageProps {
  extension: ExtensionSummary;
  /** Which of its pages to show. */
  kind: string;
  /**
   * Makes the backend call, already bound to this extension.
   *
   * Built with `client.asExtension(id).rpc` by the caller, so every
   * call carries its caller and the backend can enforce the
   * manifest's `permissions.rpc` against it.
   */
  onCall: (method: string, args: Record<string, unknown>) => Promise<unknown>;
  theme?: string;
  /** The frame asked to leave. */
  onClose?: () => void;
  onNavigate?: (to: string) => void;
  /** Host-model signals the backend addressed to this extension. */
  signals?: { signal: string; value: unknown; n: number }[];
  /** Forwards a host-model request (`bridge.host…`) as this extension. */
  onHost?: ExtensionFrameProps["onHost"];
  /** Fetches this extension's service token (`bridge.service`), as it. */
  onServiceToken?: ExtensionFrameProps["onServiceToken"];
  /** Launch parameters — the host's URL state for this extension. */
  params?: Record<string, unknown>;
  onLocation?: (state: Record<string, string>) => void;
  /** Draw "Open on the web" over the frame. Off where the host puts it
   *  in the page's header row instead (`ExtensionPageHost`). */
  showWebLink?: boolean;
}

/**
 * Draw one extension page, or say why it cannot be drawn.
 *
 * Every non-`READY` state gets its own answer rather than a blank
 * frame. `PREPARING` is a wait, `FAILED` and `DISABLED` are a
 * sentence with the reason the backend gave — which the health
 * contract requires to name a fix.
 */
export function ExtensionPage({
  extension,
  kind,
  onCall,
  theme,
  onClose,
  onNavigate,
  signals,
  onHost,
  onServiceToken,
  params,
  onLocation,
  showWebLink = true,
}: ExtensionPageProps) {
  const page = useMemo(
    () => extension.pages.find((p) => p.kind === kind),
    [extension.pages, kind],
  );

  // Stable across renders so the frame's listener is not torn down
  // and rebuilt, which drops messages in flight.
  const call = useCallback(onCall, [onCall]);
  // On the desktop's cloud side the page is fetched from the VM: no frame
  // loads against a VM that cannot answer. The overlay or banner of the
  // switch says why meanwhile (design §15.5).
  const backend = useContext(BackendStateContext);
  const cloudNotReady = windowSide() === "cloud" && backend?.state !== "cloud_ready";

  if (page === undefined) {
    return (
      <Empty>
        {`'${extension.name}' does not contribute a page called '${kind}'.`}
      </Empty>
    );
  }

  if (extension.state === "PREPARING") {
    return <Banner tone="neutral">{`${extension.name} is starting…`}</Banner>;
  }

  if (extension.state !== "READY") {
    return (
      <Empty
        action={
          onClose ? (
            <Button size="sm" onClick={onClose}>
              Back
            </Button>
          ) : undefined
        }
      >
        {/* The reason, not just the state. "FAILED" on its own sends
            an administrator to the logs; the health contract requires
            a reason and a fix, and this is where they are read. */}
        {extension.reason
          ? `${extension.name} is ${extension.state}. ${extension.reason}`
          : `${extension.name} is ${extension.state}.`}
      </Empty>
    );
  }

  if (cloudNotReady) {
    return <Banner tone="neutral">{`${extension.name} opens once your cloud igni is ready.`}</Banner>;
  }

  if (!extension.origin) {
    // READY with pages and no origin should be impossible — the
    // installer marks that FAILED — so this is a guard against a
    // backend that disagrees with itself, not an expected state.
    return (
      <Empty>
        {`${extension.name} is READY but its UI is not being served.`}
      </Empty>
    );
  }

  const frame = (
    <ExtensionFrame
      extensionId={extension.id}
      origin={extension.origin}
      path={`/${page.entry}`}
      allow={extension.allow}
      onCall={call}
      onClose={onClose}
      onNavigate={onNavigate}
      onLocation={onLocation}
      signals={signals}
      onHost={onHost}
      onServiceToken={onServiceToken}
      serviceUrl={extension.service_url ?? null}
      schemaVersion={extension.host_schema_version}
      params={params}
      // What an administrator set it to, from `list_extensions`.
      // The backend has already filled defaults in and dropped keys
      // the manifest no longer declares, so this is exactly the
      // shape `contributes.settings` describes.
      settings={extension.values}
      theme={theme}
      // What the frame is called aloud: the phone's name for it on igni
      // mobile, as its tile and title say it (phoneLinkLabel).
      title={phoneLinkLabel(page)}
    />
  );
  if (!extension.web_url || !showWebLink) return frame;
  return (
    <div className="extension-page">
      <div className="extension-page-bar">
        <OpenOnWeb url={extension.web_url} name={extension.name} />
      </div>
      {frame}
    </div>
  );
}
