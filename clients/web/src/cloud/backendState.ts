/**
 * The desktop shell's cloud switch, as a window sees it.
 *
 * The shell owns one app-wide side, *This computer* or *Cloud*, and
 * pushes its state to every window (`igni-backend-state`, answered by
 * the `backend_state` command). igni-core's
 * `docs/design/local-cloud-switch.md` §4.2 is the state machine; this
 * file only reads what the shell sends, at the boundary, so a field an
 * older shell leaves out reads as its safe fallback.
 *
 * A window also knows its side before anything is pushed: the shell
 * loads it with `side=` and `backend=` in its URL, and re-loads it on
 * every switch, so hidden features never flash.
 */

import { WirePayload } from "../protocol/wirePayload";

export type Side = "local" | "cloud";

export const BACKEND_STATES = [
  "local",
  "dialing",
  "waking",
  "cloud_ready",
  "cloud_needs_sign_in",
  "needs_desktop_sign_in",
  "cloud_unreachable",
  "refused",
] as const;
export type BackendStateName = (typeof BACKEND_STATES)[number];

export type GroupMode = "local" | "cloud" | "local_and_cloud";

export type NoticeKind = "moving_to_cloud" | "moved_to_cloud" | "moved_to_local" | "space_gone";

export interface BackendNotice {
  kind: NoticeKind;
  /** Approvals still waiting on this computer (moving_to_cloud). */
  approvals: number;
  /** The move went after the ten-minute wait, with a run still going. */
  afterWait: boolean;
  /** Approvals on this computer the move left behind. */
  approvalsDropped: number;
  /** The space that is no longer theirs (space_gone); "" when not known. */
  spaceName?: string;
}

/** The shell trying a sign-in again: the try about to be made, of how many. */
export interface SignInRetry {
  attempt: number;
  attempts: number;
  retryInMs: number;
}

/** Why a gateway holds a wake in line (Fleet's queue, contract §C4.2);
 *  a reason this app does not know reads as `other`. */
export const QUEUE_REASONS = ["org_limit", "profile_limit", "app_limit", "memory", "other"] as const;
export type QueueReason = (typeof QUEUE_REASONS)[number];

/** Where the wake is in line while the gateway queues it. */
export interface QueueState {
  reason: QueueReason;
  /** 1-based; null when the gateway did not say. */
  position: number | null;
  /** The gateway's estimate in seconds; null without enough history. */
  etaS: number | null;
}

/** One of the person's cloud machines, with chats of its own. */
export interface CloudSpace {
  id: string;
  name: string;
  /** The machine they always have: never deleted. */
  isDefault: boolean;
  /** The profile it runs on, by name; "" when igni server named none. */
  profile: string;
  /** Why it runs on another profile than the one picked; "" when it does not. */
  profileNote: string;
}

/** A profile a new space may run on. */
export interface SpaceProfile {
  id: string;
  name: string;
  memoryMib: number;
  vcpus: number;
  docker: boolean;
}

/** What igni server offers for a new space. */
export interface SpaceOffer {
  /** How many the person may keep, the default one included. */
  maxSpaces: number;
  profiles: SpaceProfile[];
}

export interface LocalActivity {
  runs: number;
  approvals: number;
}

/** One push from the shell. */
export class BackendSnapshot {
  constructor(
    readonly side: Side,
    readonly state: BackendStateName,
    /** An unreachable cause (`network`, `busy`, `could_not_start`,
     *  `certificate`, `gateway`) or a refusal's reason. */
    readonly reason: string,
    readonly detail: string,
    readonly credentialWarning: boolean,
    readonly mode: GroupMode,
    readonly cloud: "unknown" | "available" | "unavailable",
    readonly switchVisible: boolean,
    readonly chipVisible: boolean,
    readonly canUseLocal: boolean,
    readonly backendKey: string,
    readonly localActivity: LocalActivity,
    readonly notice: BackendNotice | null,
    readonly retryInMs: number | null,
    readonly groupName: string,
    /** Why the cloud is unavailable (the server's reason) or unknown
     *  (`no_session`, `no_server`, `unreachable`); empty when nobody
     *  said. */
    readonly cloudReason: string = "",
    /** The needs-sign-in banner's sign-in, while the shell tries it again. */
    readonly signInRetry: SignInRetry | null = null,
    /** igni in the VM took the session and keeps trying igni server itself. */
    readonly signInWaiting: boolean = false,
    /** Set while `waking` in the gateway's line; an older shell sends none. */
    readonly queue: QueueState | null = null,
    /** The person's cloud machines, the default first; an igni server or a
     *  shell older than spaces sends none. */
    readonly spaces: CloudSpace[] = [],
    /** The id of the one the cloud side opens; "" with none listed. */
    readonly space: string = "",
    /** `null` until igni server says. */
    readonly spaceOffer: SpaceOffer | null = null,
  ) {}

  static parse(raw: unknown): BackendSnapshot | null {
    if (!WirePayload.isRecord(raw)) return null;
    const p = new WirePayload(raw);
    const activity = new WirePayload(p.value("local_activity"));
    const noticeRaw = p.plainObject("notice");
    const notice = noticeRaw ? BackendSnapshot.noticeFrom(new WirePayload(noticeRaw)) : null;
    return new BackendSnapshot(
      p.oneOf<Side>("side", ["local", "cloud"], "local"),
      p.oneOf<BackendStateName>("state", BACKEND_STATES, "local"),
      p.string("reason"),
      p.string("detail"),
      p.flag("credential_warning"),
      p.oneOf<GroupMode>("mode", ["local", "cloud", "local_and_cloud"], "local_and_cloud"),
      p.oneOf("cloud", ["unknown", "available", "unavailable"] as const, "unknown"),
      p.flag("switch_visible"),
      p.flag("chip_visible"),
      p.flag("can_use_local"),
      p.string("backend_key", "local"),
      { runs: activity.optionalNumber("runs") ?? 0, approvals: activity.optionalNumber("approvals") ?? 0 },
      notice,
      p.optionalNumber("retry_in_ms") ?? null,
      p.string("group_name"),
      p.string("cloud_reason"),
      BackendSnapshot.signInRetryFrom(p.plainObject("sign_in_retry")),
      p.flag("sign_in_waiting"),
      BackendSnapshot.queueFrom(p.plainObject("queue")),
      BackendSnapshot.spacesFrom(p.value("spaces")),
      p.string("space"),
      BackendSnapshot.offerFrom(p.plainObject("space_offer")),
    );
  }

  private static spacesFrom(raw: unknown): CloudSpace[] {
    if (!Array.isArray(raw)) return [];
    return raw.filter(WirePayload.isRecord).flatMap((entry) => {
      const p = new WirePayload(entry);
      const space: CloudSpace = {
        id: p.string("id"),
        name: p.string("name"),
        isDefault: p.flag("is_default"),
        profile: p.string("profile"),
        profileNote: p.string("profile_note"),
      };
      return space.id && space.name ? [space] : [];
    });
  }

  private static offerFrom(raw: Record<string, unknown> | undefined): SpaceOffer | null {
    if (!raw) return null;
    const p = new WirePayload(raw);
    const profiles = p.value("profiles");
    return {
      maxSpaces: p.optionalNumber("max_spaces") ?? 0,
      profiles: (Array.isArray(profiles) ? profiles.filter(WirePayload.isRecord) : []).flatMap((entry) => {
        const profile = new WirePayload(entry);
        const id = profile.string("id");
        if (!id) return [];
        return [
          {
            id,
            name: profile.string("name") || id,
            memoryMib: profile.optionalNumber("memory_mib") ?? 0,
            vcpus: profile.optionalNumber("vcpus") ?? 0,
            docker: profile.flag("docker"),
          },
        ];
      }),
    };
  }

  private static queueFrom(raw: Record<string, unknown> | undefined): QueueState | null {
    if (!raw) return null;
    const p = new WirePayload(raw);
    const whole = (key: string, least: number) => {
      const n = p.optionalNumber(key);
      return n !== undefined && Number.isInteger(n) && n >= least ? n : null;
    };
    return {
      reason: p.oneOf<QueueReason>("reason", QUEUE_REASONS, "other"),
      position: whole("position", 1),
      etaS: whole("eta_s", 0),
    };
  }

  private static signInRetryFrom(raw: Record<string, unknown> | undefined): SignInRetry | null {
    if (!raw) return null;
    const p = new WirePayload(raw);
    const attempt = p.optionalNumber("attempt");
    const attempts = p.optionalNumber("attempts");
    if (attempt === undefined || attempts === undefined) return null;
    return { attempt, attempts, retryInMs: p.optionalNumber("retry_in_ms") ?? 0 };
  }

  private static noticeFrom(p: WirePayload): BackendNotice | null {
    const kind = p.oneOf<NoticeKind | "">("kind", ["moving_to_cloud", "moved_to_cloud", "moved_to_local", "space_gone", ""], "");
    if (!kind) return null;
    return {
      kind,
      approvals: p.optionalNumber("approvals") ?? 0,
      afterWait: p.flag("after_wait"),
      approvalsDropped: p.optionalNumber("approvals_dropped") ?? 0,
      ...(kind === "space_gone" ? { spaceName: p.string("name") } : {}),
    };
  }

  /** Whether the chat shows the waking overlay's states. */
  get connecting(): boolean {
    return this.state === "dialing" || this.state === "waking";
  }

  /** The further space that is open; `null` on the default one, or with
   *  this computer open. */
  get furtherSpace(): CloudSpace | null {
    if (this.side !== "cloud") return null;
    return this.spaces.find((s) => s.id === this.space && !s.isDefault) ?? null;
  }

  /** Whether igni server lets the person make one more space. */
  get canMakeSpace(): boolean {
    const offer = this.spaceOffer;
    return offer !== null && offer.profiles.length > 0 && this.spaces.length > 0 && this.spaces.length < offer.maxSpaces;
  }

  /** Whether there is a space to pick or to make: under Cloud, and for
   *  nobody whose one machine is all they may keep. */
  get spacesVisible(): boolean {
    return this.side === "cloud" && (this.spaces.length > 1 || this.canMakeSpace);
  }
}

/** The side this window was loaded on (`?side=`), `local` when the
 *  shell named none (a browser, or an older shell). */
export function windowSide(search: string = typeof window === "undefined" ? "" : window.location.search): Side {
  return new URLSearchParams(search).get("side") === "cloud" ? "cloud" : "local";
}

/** The storage key of this window's backend (`?backend=`, §4.4):
 *  `local`, or `cloud-<12 hex>` for one account on one gateway. */
export function windowBackendKey(search: string = typeof window === "undefined" ? "" : window.location.search): string {
  const key = new URLSearchParams(search).get("backend") ?? "";
  return /^(local|cloud(-[0-9a-f]{12})?)$/.test(key) ? key : "local";
}

/** Whether this window is on the cloud side. */
export function onCloud(): boolean {
  return windowSide() === "cloud";
}
