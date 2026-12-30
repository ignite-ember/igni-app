/**
 * What the switch's chip and banners say, per state (design §4.2, §8).
 * Person-facing text only; none of it reaches a model.
 */

import { countOf } from "../lib/plural";
import type { BackendNotice, BackendSnapshot, QueueReason, QueueState, SignInRetry, SpaceProfile } from "./backendState";

/** The chip in the status line: the active side, and the cloud's state. */
export function chipLabel(s: BackendSnapshot): string {
  if (s.side === "local") return "This computer";
  switch (s.state) {
    case "dialing":
    case "waking":
      return s.queue ? "Cloud · waiting…" : "Cloud · waking…";
    case "cloud_needs_sign_in":
    case "needs_desktop_sign_in":
      return "Cloud · sign in";
    case "cloud_unreachable":
      return "Cloud · offline";
    case "refused":
      return "Cloud · refused";
    default:
      return s.furtherSpace ? `Cloud · ${s.furtherSpace.name}` : "Cloud";
  }
}

export type ChipTone = "good" | "warn" | "bad" | "muted";

export function chipTone(s: BackendSnapshot): ChipTone {
  if (s.side === "local") return "muted";
  if (s.state === "cloud_ready") return s.credentialWarning ? "warn" : "good";
  if (s.state === "cloud_unreachable" || s.state === "refused") return "bad";
  return "warn";
}

export function chipTitle(s: BackendSnapshot): string {
  if (s.side === "local") {
    const why = switchHiddenText(s);
    return why ? `igni is running on this computer. ${why}` : "igni is running on this computer";
  }
  // A cloud that is refused, or could not start, says why in the chip's tooltip too.
  if (s.state === "refused") return refusalText(s.reason, s.detail);
  if (s.state === "cloud_unreachable" && s.reason === "could_not_start") return administratorText(s.detail);
  if (s.credentialWarning) {
    return "Your cloud igni can't reach igni server right now. Runs that need it will fail until it can.";
  }
  if (s.connecting && s.queue) return queueReasonText(s.queue.reason);
  if (s.furtherSpace) return `igni is running in your cloud space ${s.furtherSpace.name}`;
  if (s.mode === "cloud") return "Your organisation runs igni for you in the cloud";
  return "igni is running in your cloud";
}

/** Why there is no This computer / Cloud switch, in words, or "" when
 *  the switch shows (or the app is on the cloud, where the chip says
 *  more). */
export function switchHiddenText(s: BackendSnapshot): string {
  if (s.switchVisible || s.side === "cloud" || s.mode === "cloud") return "";
  if (s.mode === "local") return "Your group runs igni on this computer only.";
  if (s.cloud === "unavailable") {
    switch (s.cloudReason) {
      case "fleet_not_configured":
        return "Your server has no cloud workspaces set up.";
      case "not_licensed":
      case "licence":
        return "Cloud workspaces aren't in your licence.";
      case "inactive":
        return "Your account isn't active for cloud workspaces.";
      case "group_local_only":
        return "Your group runs igni on this computer only.";
      case "not_supported":
        return "Your server is too old for cloud workspaces.";
      case "gateway_refused":
        return "Your server named a cloud gateway this computer may not use.";
      default:
        return "Cloud workspaces aren't available to you.";
    }
  }
  if (s.cloud === "unknown") {
    switch (s.cloudReason) {
      case "no_session":
        return "Sign in to use cloud workspaces.";
      case "no_server":
        return "Connect to an igni server to use cloud workspaces.";
      case "unreachable":
        return "Your server can't be reached to check for cloud workspaces.";
      default:
        return "Checking your server for cloud workspaces…";
    }
  }
  return "";
}

/** Whose action a blocked workspace needs, in the person's words, with the gateway's own sentence
 *  after it when the gateway sent one. */
export function administratorText(detail?: string): string {
  const sentence = detail?.trim();
  return sentence
    ? `Your workspace needs an action by your administrator: ${sentence}`
    : "Your workspace needs an action by your administrator.";
}

/** Why a refusal happened, in words. */
export function refusalText(reason: string, detail?: string): string {
  switch (reason) {
    case "group_local_only":
      return "Your organisation runs igni on this computer.";
    case "inactive":
      return "Your account is not active in your organisation's cloud.";
    case "not_licensed":
    case "licence":
      return "Your organisation's licence does not cover a cloud igni for you.";
    case "gateway_refused":
      return "The cloud gateway igni server named is not one this computer may use.";
    case "not_supported":
      return "Your igni server does not offer a cloud igni yet.";
    case "fleet_not_configured":
      return "Your organisation has not set up a cloud igni.";
    case "layer_building":
      // The workspace's packages are being rebuilt; say when it started, so it is not a mystery.
      return detail
        ? `Your workspace's packages are being rebuilt (${detail}).`
        : "Your workspace's packages are being rebuilt.";
    case "layer_not_ready":
      // The node is still installing what the workspace needs: nobody has to act, so this must never
      // read as an administrator's action. The gateway's own sentence names the node and its reason.
      return "The software your workspace needs is still being installed on its server, so try again in a few minutes.";
    default:
      // A refusal this app has no words for is the organisation's server refusing: the person cannot
      // lift it, so say whose action it is and show the gateway's sentence.
      return administratorText(detail);
  }
}

/** Why the wake waits for room, in one sentence (plan §C5A). */
export function queueReasonText(reason: QueueReason): string {
  switch (reason) {
    case "org_limit":
      return "Your organisation's limit on workspaces running at once is reached.";
    case "app_limit":
    case "profile_limit":
      return "A limit your organisation set is reached.";
    case "memory":
      return "The servers are full right now.";
    default:
      return "Your cloud is waiting for room.";
  }
}

/** The overlay's first line: where the wake is in line, and the
 *  gateway's estimate only when it has one. */
export function queueLineText(q: QueueState): string {
  const where = q.position !== null ? `Waiting for room — position ${q.position}` : "Waiting for room";
  if (q.etaS === null) return where;
  return q.etaS < 60 ? `${where}, less than a minute` : `${where}, about ${Math.ceil(q.etaS / 60)} min`;
}

/** The unreachable banner's sentence, by cause. */
export function unreachableText(s: BackendSnapshot): string {
  const retry = s.retryInMs !== null && s.retryInMs > 0 ? ` Retrying in ${Math.ceil(s.retryInMs / 1000)} s…` : " Retrying…";
  const serverUnreachable = s.cloud === "unknown" && s.cloudReason === "unreachable";
  if (serverUnreachable && (s.reason === "network" || s.reason === "gateway")) {
    return `Your server can't be reached.${retry}`;
  }
  switch (s.reason) {
    case "busy":
      return `Your cloud is busy.${retry}`;
    case "queue_timeout": {
      const minutes = /^\d+$/.test(s.detail) ? Number(s.detail) : null;
      return minutes !== null
        ? `Your cloud had no room for ${countOf(minutes, "minute")}.${retry}`
        : `Your cloud had no room for the longest wait allowed.${retry}`;
    }
    case "could_not_start":
      // The workspace could not start: only whoever runs the servers can put that right.
      return administratorText(s.detail);
    case "certificate":
      return "Your cloud's certificate could not be verified, so igni will not connect to it. Ask whoever runs your igni server.";
    case "gateway":
      return s.detail ? `Can't reach your cloud igni: ${s.detail}` : "Can't reach your cloud igni.";
    default:
      return `Can't reach your cloud igni.${retry}`;
  }
}

/** A notice's sentence. */
export function noticeText(n: BackendNotice): string {
  const approvals = (count: number, tense: "will be" | "were") =>
    count > 0 ? ` ${countOf(count, "approval")} on this computer ${tense} dropped.` : "";
  switch (n.kind) {
    case "moving_to_cloud":
      return `Your organisation moved igni to the cloud. Switching when the current run ends.${approvals(n.approvals, "will be")}`;
    case "moved_to_cloud":
      return (
        "Your organisation moved igni to the cloud." +
        (n.afterWait ? " The run on this computer was still going after ten minutes." : "") +
        approvals(n.approvalsDropped, "were")
      );
    case "moved_to_local":
      return "Your organisation now runs igni on this computer.";
    case "space_gone":
      return n.spaceName
        ? `Your cloud space ${n.spaceName} is no longer available, so your default space is open instead.`
        : "The cloud space you had open is no longer available, so your default space is open instead.";
  }
}

/** A profile in the new-space form: its name, and the machine it gives. */
export function profileText(p: SpaceProfile): string {
  const machine = [
    p.vcpus > 0 ? countOf(p.vcpus, "CPU") : "",
    p.memoryMib > 0 ? `${Number((p.memoryMib / 1024).toFixed(1))} GB` : "",
    p.docker ? "Docker" : "",
  ].filter(Boolean);
  return machine.length > 0 ? `${p.name} (${machine.join(", ")})` : p.name;
}

/** The badge on the switch: what still waits on this computer. */
export function badgeText(s: BackendSnapshot): string {
  const waiting = s.localActivity.runs + s.localActivity.approvals;
  return waiting > 0 ? `${waiting} waiting on this computer` : "";
}

/** The banner while the shell tries a sign-in that did not go through again. */
export function signInRetryText(retry: SignInRetry): string {
  return `Signing in to your cloud igni didn't go through. Trying again (${retry.attempt} of ${retry.attempts})…`;
}

/** The banner while igni in the VM keeps trying a sign-in it was handed. */
export const SIGN_IN_WAITING_TEXT = "Your cloud igni is signing in. It keeps trying igni server on its own…";
