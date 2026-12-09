import { describe, expect, it } from "vitest";

import { BackendSnapshot, windowBackendKey, windowSide } from "./backendState";
import {
  badgeText,
  chipLabel,
  chipTitle,
  chipTone,
  noticeText,
  queueLineText,
  queueReasonText,
  refusalText,
  switchHiddenText,
  unreachableText,
} from "./backendTexts";
import { shellSnapshot } from "./testing";

const parse = (o: Record<string, unknown> = {}) => BackendSnapshot.parse(shellSnapshot(o))!;

describe("BackendSnapshot.parse", () => {
  it("reads every field the shell sends", () => {
    const s = parse({
      side: "cloud",
      state: "cloud_unreachable",
      reason: "busy",
      detail: "x",
      retry_in_ms: 4000,
      backend_key: "cloud-0123456789ab",
      local_activity: { runs: 1, approvals: 2 },
      notice: { kind: "moving_to_cloud", approvals: 2 },
    });
    expect(s.side).toBe("cloud");
    expect(s.state).toBe("cloud_unreachable");
    expect(s.reason).toBe("busy");
    expect(s.retryInMs).toBe(4000);
    expect(s.backendKey).toBe("cloud-0123456789ab");
    expect(s.localActivity).toEqual({ runs: 1, approvals: 2 });
    expect(s.notice).toEqual({ kind: "moving_to_cloud", approvals: 2, afterWait: false, approvalsDropped: 0 });
    expect(s.groupName).toBe("Engineering");
  });

  it("reads a sign-in being tried again, and none when the shell sent none or half of one", () => {
    expect(parse({ sign_in_retry: { attempt: 3, attempts: 4, retry_in_ms: 3000 } }).signInRetry).toEqual({
      attempt: 3,
      attempts: 4,
      retryInMs: 3000,
    });
    expect(parse().signInRetry).toBeNull();
    expect(parse({ sign_in_retry: null }).signInRetry).toBeNull();
    expect(parse({ sign_in_retry: { attempt: 2 } }).signInRetry).toBeNull();
    expect(parse({ sign_in_retry: "soon" }).signInRetry).toBeNull();
  });

  it("reads what an older or odd shell sends as the safe fallback", () => {
    const s = BackendSnapshot.parse({ state: "melting", side: "elsewhere", notice: { kind: "unknown" } })!;
    expect(s.side).toBe("local");
    expect(s.state).toBe("local");
    expect(s.switchVisible).toBe(false);
    expect(s.chipVisible).toBe(false);
    expect(s.notice).toBeNull();
    expect(s.retryInMs).toBeNull();
    expect(BackendSnapshot.parse(null)).toBeNull();
    expect(BackendSnapshot.parse("x")).toBeNull();
  });

  it("reads where a queued wake is in line, and null from an older shell or an odd one", () => {
    expect(parse({ side: "cloud", state: "waking", queue: { reason: "org_limit", position: 4, eta_s: null } }).queue).toEqual({
      reason: "org_limit",
      position: 4,
      etaS: null,
    });
    expect(parse({ side: "cloud", state: "waking", queue: { reason: "memory", position: 1, eta_s: 30, shiny: true } }).queue).toEqual({
      reason: "memory",
      position: 1,
      etaS: 30,
    });
    // A reason this app does not know is `other`; odd numbers are absent.
    expect(parse({ side: "cloud", state: "waking", queue: { reason: "tenant_limit", position: 0, eta_s: -5 } }).queue).toEqual({
      reason: "other",
      position: null,
      etaS: null,
    });
    expect(parse({ side: "cloud", state: "waking", queue: { position: "2", eta_s: 1.5 } }).queue).toEqual({
      reason: "other",
      position: null,
      etaS: null,
    });
    expect(parse({ side: "cloud", state: "waking" }).queue).toBeNull();
    expect(parse({ side: "cloud", state: "waking", queue: null }).queue).toBeNull();
    expect(parse({ side: "cloud", state: "waking", queue: "soon" }).queue).toBeNull();
    expect(parse({ side: "cloud", state: "waking", queue: [1] }).queue).toBeNull();
  });

  it("knows which states are the waking overlay's", () => {
    expect(parse({ side: "cloud", state: "dialing" }).connecting).toBe(true);
    expect(parse({ side: "cloud", state: "waking" }).connecting).toBe(true);
    expect(parse({ side: "cloud", state: "cloud_ready" }).connecting).toBe(false);
  });
});

describe("the window's side and backend key from its URL", () => {
  it("reads side=cloud and a well-formed key, and falls back to local", () => {
    expect(windowSide("?side=cloud&backend=cloud-0123456789ab")).toBe("cloud");
    expect(windowSide("?side=local")).toBe("local");
    expect(windowSide("")).toBe("local");
    expect(windowBackendKey("?backend=cloud-0123456789ab")).toBe("cloud-0123456789ab");
    expect(windowBackendKey("?backend=cloud")).toBe("cloud");
    expect(windowBackendKey("?backend=local")).toBe("local");
    expect(windowBackendKey("?backend=../../x")).toBe("local");
    expect(windowBackendKey("?backend=cloud-XYZ")).toBe("local");
    expect(windowBackendKey("")).toBe("local");
  });
});

describe("what the chip and banners say", () => {
  it("labels the chip per state", () => {
    expect(chipLabel(parse())).toBe("This computer");
    expect(chipLabel(parse({ side: "cloud", state: "cloud_ready" }))).toBe("Cloud");
    expect(chipLabel(parse({ side: "cloud", state: "waking" }))).toBe("Cloud · waking…");
    expect(chipLabel(parse({ side: "cloud", state: "dialing" }))).toBe("Cloud · waking…");
    expect(chipLabel(parse({ side: "cloud", state: "waking", queue: { reason: "org_limit", position: 4 } }))).toBe("Cloud · waiting…");
    expect(chipTone(parse({ side: "cloud", state: "waking", queue: { reason: "org_limit", position: 4 } }))).toBe("warn");
    expect(chipLabel(parse({ side: "cloud", state: "cloud_needs_sign_in" }))).toBe("Cloud · sign in");
    expect(chipLabel(parse({ side: "cloud", state: "needs_desktop_sign_in" }))).toBe("Cloud · sign in");
    expect(chipLabel(parse({ side: "cloud", state: "cloud_unreachable" }))).toBe("Cloud · offline");
    expect(chipLabel(parse({ side: "cloud", state: "refused" }))).toBe("Cloud · refused");
    expect(chipTone(parse({ side: "cloud", state: "cloud_ready", credential_warning: true }))).toBe("warn");
    expect(chipTone(parse({ side: "cloud", state: "cloud_ready" }))).toBe("good");
    expect(chipTone(parse({ side: "cloud", state: "cloud_unreachable" }))).toBe("bad");
    expect(chipTone(parse())).toBe("muted");
  });

  it("names each unreachable cause", () => {
    const u = (o: Record<string, unknown>) => unreachableText(parse({ side: "cloud", state: "cloud_unreachable", ...o }));
    expect(u({ reason: "network", retry_in_ms: 3500 })).toBe("Can't reach your cloud igni. Retrying in 4 s…");
    expect(u({ reason: "network" })).toBe("Can't reach your cloud igni. Retrying…");
    expect(u({ reason: "busy" })).toBe("Your cloud is busy. Retrying…");
    expect(u({ reason: "queue_timeout", detail: "15", retry_in_ms: 1000 })).toBe("Your cloud had no room for 15 minutes. Retrying in 1 s…");
    expect(u({ reason: "queue_timeout", detail: "1" })).toBe("Your cloud had no room for 1 minute. Retrying…");
    expect(u({ reason: "queue_timeout" })).toBe("Your cloud had no room for the longest wait allowed. Retrying…");
    expect(u({ reason: "queue_timeout", detail: "15 min" })).toBe("Your cloud had no room for the longest wait allowed. Retrying…");
    // A workspace that could not start says whose action it needs, with the gateway's own sentence.
    expect(u({ reason: "could_not_start", detail: "could not start your igni" })).toBe(
      "Your workspace needs an action by your administrator: could not start your igni",
    );
    expect(u({ reason: "could_not_start", detail: "  " })).toBe("Your workspace needs an action by your administrator.");
    expect(u({ reason: "could_not_start" })).toBe("Your workspace needs an action by your administrator.");
    expect(u({ reason: "could_not_start", detail: "the VM did not start" })).not.toMatch(/Retrying/);
    expect(u({ reason: "certificate" })).toMatch(/certificate could not be verified/);
    expect(u({ reason: "gateway", detail: "pin" })).toBe("Can't reach your cloud igni: pin");
    expect(u({ reason: "gateway" })).toBe("Can't reach your cloud igni.");
  });

  it("says the server can't be reached when igni server did not answer, not that it named no gateway", () => {
    const u = (o: Record<string, unknown>) =>
      unreachableText(parse({ side: "cloud", state: "cloud_unreachable", cloud: "unknown", cloud_reason: "unreachable", ...o }));
    const off = u({ reason: "gateway", detail: "igni server has not named a gateway yet" });
    expect(off).toBe("Your server can't be reached. Retrying…");
    expect(off).not.toMatch(/named a gateway/);
    expect(u({ reason: "network", detail: "igni server can't be reached", retry_in_ms: 2000 })).toBe(
      "Your server can't be reached. Retrying in 2 s…",
    );
    // igni server answered without a gateway: that is still what the banner says.
    const answered = (o: Record<string, unknown>) => unreachableText(parse({ side: "cloud", state: "cloud_unreachable", ...o }));
    expect(answered({ reason: "gateway", detail: "igni server has not named a gateway yet" })).toBe(
      "Can't reach your cloud igni: igni server has not named a gateway yet",
    );
    expect(u({ reason: "certificate" })).toMatch(/certificate could not be verified/);
  });

  it("names each refusal, and an unknown one plainly", () => {
    expect(refusalText("group_local_only")).toBe("Your organisation runs igni on this computer.");
    expect(refusalText("inactive")).toMatch(/not active/);
    expect(refusalText("not_licensed")).toMatch(/licence/);
    expect(refusalText("licence")).toMatch(/licence/);
    expect(refusalText("gateway_refused")).toMatch(/not one this computer may use/);
    expect(refusalText("not_supported")).toMatch(/does not offer/);
    expect(refusalText("fleet_not_configured")).toMatch(/has not set up/);
    // A workspace whose packages are being rebuilt says so, with when it started.
    expect(refusalText("layer_building", "started 10:41 (apt install)")).toBe(
      "Your workspace's packages are being rebuilt (started 10:41 (apt install)).",
    );
    expect(refusalText("layer_building")).toMatch(/being rebuilt/);
    // The node is still installing what the workspace needs: nobody has to act, and nothing on
    // screen may say an administrator does. The node's own reason is not shown.
    const installing = "The software your workspace needs is still being installed on its server, so try again in a few minutes.";
    const nodeSentence = "the VM profile's packages are not installed on the node yet (apt install); try again in a few minutes";
    expect(refusalText("layer_not_ready", nodeSentence)).toBe(installing);
    expect(refusalText("layer_not_ready")).toBe(installing);
    expect(refusalText("layer_not_ready", nodeSentence)).not.toMatch(/administrator|node|VM profile/);
    // Packages that could not be used are the administrator's to fix.
    expect(refusalText("layer_failed", "the VM profile's packages could not be used (no such layer)")).toBe(
      "Your workspace needs an action by your administrator: the VM profile's packages could not be used (no such layer)",
    );
    // A refusal this app has no words for is the administrator's to lift, and its sentence is shown.
    expect(refusalText("brand_new_reason")).toBe("Your workspace needs an action by your administrator.");
    expect(refusalText("brand_new_reason", "its snapshot was taken without its volume frozen")).toBe(
      "Your workspace needs an action by your administrator: its snapshot was taken without its volume frozen",
    );
    expect(refusalText("brand_new_reason", "  ")).toBe("Your workspace needs an action by your administrator.");
  });

  it("puts whose action a blocked workspace needs in the chip's tooltip", () => {
    const title = (o: Record<string, unknown>) => chipTitle(parse({ side: "cloud", ...o }));
    expect(title({ state: "refused", reason: "brand_new_reason", detail: "the workspace is blocked" })).toBe(
      "Your workspace needs an action by your administrator: the workspace is blocked",
    );
    expect(title({ state: "refused", reason: "not_licensed" })).toMatch(/licence/);
    expect(title({ state: "refused", reason: "layer_not_ready", detail: "the VM profile's packages are not installed on the node yet" })).toBe(
      "The software your workspace needs is still being installed on its server, so try again in a few minutes.",
    );
    expect(title({ state: "cloud_unreachable", reason: "could_not_start", detail: "could not start your igni" })).toBe(
      "Your workspace needs an action by your administrator: could not start your igni",
    );
    // Other causes keep the tooltip they had.
    expect(title({ state: "cloud_unreachable", reason: "busy" })).toBe("igni is running in your cloud");
  });

  it("words the notices and the badge", () => {
    expect(noticeText({ kind: "moving_to_cloud", approvals: 1, afterWait: false, approvalsDropped: 0 })).toBe(
      "Your organisation moved igni to the cloud. Switching when the current run ends. 1 approval on this computer will be dropped.",
    );
    expect(noticeText({ kind: "moving_to_cloud", approvals: 0, afterWait: false, approvalsDropped: 0 })).toBe(
      "Your organisation moved igni to the cloud. Switching when the current run ends.",
    );
    expect(noticeText({ kind: "moved_to_cloud", approvals: 0, afterWait: true, approvalsDropped: 2 })).toBe(
      "Your organisation moved igni to the cloud. The run on this computer was still going after ten minutes. 2 approvals on this computer were dropped.",
    );
    expect(noticeText({ kind: "moved_to_local", approvals: 0, afterWait: false, approvalsDropped: 0 })).toBe(
      "Your organisation now runs igni on this computer.",
    );
    expect(badgeText(parse({ side: "cloud", local_activity: { runs: 1, approvals: 0 } }))).toBe("1 waiting on this computer");
    expect(badgeText(parse({ side: "cloud" }))).toBe("");
  });
});

describe("why the switch is hidden", () => {
  const hidden = (o: Record<string, unknown>) => parse({ switch_visible: false, chip_visible: false, ...o });

  it("reads the shell's cloud_reason, empty when it sent none", () => {
    expect(hidden({ cloud: "unavailable", cloud_reason: "inactive" }).cloudReason).toBe("inactive");
    expect(parse().cloudReason).toBe("");
  });

  it("names each reason the server gives in plain words", () => {
    const why = (reason: string) => switchHiddenText(hidden({ cloud: "unavailable", cloud_reason: reason }));
    expect(why("fleet_not_configured")).toBe("Your server has no cloud workspaces set up.");
    expect(why("not_licensed")).toBe("Cloud workspaces aren't in your licence.");
    expect(why("licence")).toBe("Cloud workspaces aren't in your licence.");
    expect(why("inactive")).toBe("Your account isn't active for cloud workspaces.");
    expect(why("group_local_only")).toBe("Your group runs igni on this computer only.");
    expect(why("not_supported")).toBe("Your server is too old for cloud workspaces.");
    expect(why("gateway_refused")).toBe("Your server named a cloud gateway this computer may not use.");
    expect(why("brand_new_reason")).toBe("Cloud workspaces aren't available to you.");
  });

  it("says why the cloud is not known yet", () => {
    const why = (reason: string | null) => switchHiddenText(hidden({ cloud: "unknown", cloud_reason: reason }));
    expect(why("no_session")).toBe("Sign in to use cloud workspaces.");
    expect(why("no_server")).toBe("Connect to an igni server to use cloud workspaces.");
    expect(why("unreachable")).toBe("Your server can't be reached to check for cloud workspaces.");
    expect(why(null)).toBe("Checking your server for cloud workspaces…");
  });

  it("says the group runs on this computer only in local mode", () => {
    expect(switchHiddenText(hidden({ mode: "local" }))).toBe("Your group runs igni on this computer only.");
  });

  it("says nothing when the switch shows, on the cloud, or in cloud mode", () => {
    expect(switchHiddenText(parse())).toBe("");
    expect(switchHiddenText(hidden({ side: "cloud", state: "cloud_ready", cloud: "unknown" }))).toBe("");
    expect(switchHiddenText(hidden({ mode: "cloud", cloud: "unavailable", cloud_reason: "inactive" }))).toBe("");
  });

  it("puts why a queued wake waits in the chip's tooltip", () => {
    const title = (reason: string) => chipTitle(parse({ side: "cloud", state: "waking", queue: { reason, position: 1 } }));
    expect(title("org_limit")).toBe("Your organisation's limit on workspaces running at once is reached.");
    expect(title("app_limit")).toBe("A limit your organisation set is reached.");
    expect(title("profile_limit")).toBe("A limit your organisation set is reached.");
    expect(title("memory")).toBe("The servers are full right now.");
    expect(title("tenant_limit")).toBe("Your cloud is waiting for room.");
    expect(chipTitle(parse({ side: "cloud", state: "waking" }))).toBe("igni is running in your cloud");
  });

  it("words the overlay's line: the position, and the estimate only when there is one", () => {
    expect(queueLineText({ reason: "org_limit", position: 4, etaS: null })).toBe("Waiting for room — position 4");
    expect(queueLineText({ reason: "org_limit", position: 4, etaS: 0 })).toBe("Waiting for room — position 4, less than a minute");
    expect(queueLineText({ reason: "org_limit", position: 4, etaS: 59 })).toBe("Waiting for room — position 4, less than a minute");
    expect(queueLineText({ reason: "org_limit", position: 4, etaS: 60 })).toBe("Waiting for room — position 4, about 1 min");
    expect(queueLineText({ reason: "org_limit", position: 4, etaS: 610 })).toBe("Waiting for room — position 4, about 11 min");
    expect(queueLineText({ reason: "memory", position: null, etaS: null })).toBe("Waiting for room");
    for (const reason of ["org_limit", "profile_limit", "app_limit", "memory", "other"] as const) {
      expect(queueReasonText(reason)).toMatch(/\.$/);
    }
  });

  it("puts the reason in the chip's tooltip", () => {
    expect(chipTitle(hidden({ cloud: "unavailable", cloud_reason: "not_licensed" }))).toBe(
      "igni is running on this computer. Cloud workspaces aren't in your licence.",
    );
    expect(chipTitle(parse())).toBe("igni is running on this computer");
  });
});
