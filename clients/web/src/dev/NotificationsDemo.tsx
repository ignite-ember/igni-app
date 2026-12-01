/**
 * UI sandbox for the notifications (``?demo=notifications``, see main.tsx).
 * The real sheet over a mock floor, and the real toast stack in each of
 * its categories, over a stand-in chat and composer so the stack's
 * clearance can be seen. ``&sheet=0`` leaves the sheet closed;
 * ``&empty=1`` gives the floor nothing; ``&toasts=t1,t4`` picks the
 * toasts; ``&answered=1`` answers the waiting approvals, so the cards
 * that waited on you lose their buttons at once. ``&retry=live`` runs a
 * retried request through the real events (attempts, then an answer);
 * ``&part=retry`` lays out each retry state and the backend banner's
 * tones side by side instead.
 */

import { useEffect, useMemo, useRef, useState } from "react";

import { HttpRetryAttemptEvent, HttpRetrySucceededEvent } from "../chat/httpRetryEvents";
import type { ModelToast } from "../clientState";
import { BackendSnapshot } from "../cloud/backendState";
import { shellSnapshot } from "../cloud/testing";
import { BackendBanner, type BackendActions } from "../components/BackendBanner";
import { NotificationCard } from "../components/NotificationCard";
import { NotificationsPanel } from "../components/NotificationsPanel";
import { TopBlur } from "../components/page/TopBlur";
import { Toasts } from "../components/Toasts";
import { RetryStatusCard } from "../components/toasts/RetryStatusCard";
import { useRetryStatus } from "../components/toasts/useRetryStatus";
import { RetryStatus } from "../notifications/retryStatus";
import type { FloorNotification } from "../notifications/model";
import { NotificationCard as Card } from "../notifications/notificationCard";
import { NotificationActions, type OpenApproval } from "../notifications/notificationActions";
import { UpdateInfo } from "../update/updateInfo";
import type { IgniClient } from "../protocol/client";

const params = new URLSearchParams(window.location.search);
const SETTLE_MS = 1000;
const ago = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString();

/** The chats the sandbox knows, as the sidebar lists them. */
export const CHATS = [
  { session_id: "ebbc7eff", name: "CV review" },
  { session_id: "a1f9c2e4", name: "Trace the billing flow" },
  { session_id: "c4d8e0a1", name: "Release checklist" },
];

/** The approvals open in the chat on screen. */
export const APPROVALS: OpenApproval[] = [
  { requirement_id: "req-1", tool_name: "bash", friendly_name: "npm test" },
  { requirement_id: "req-2", tool_name: "write_file", friendly_name: "" },
];

/** The pages the sandbox has installed. */
export const PAGES: Record<string, string> = {
  reviewer: "Code review › Findings",
  ci: "CI",
  chat: "Chat",
  releases: "Releases",
  schedule: "Scheduled tasks",
  plugins: "Plugins",
};

export const ROWS: FloorNotification[] = [
  {
    id: "n1",
    origin: "local",
    source: "igni",
    kind: "approval",
    title: "A run is waiting for your approval",
    body: "igni wants to run npm test in igni-app. Open the session to approve or deny.",
    actor: "",
    target: { page: "session", params: { session_id: "ebbc7eff" } },
    created_at: ago(2),
    read: false,
  },
  {
    id: "n2",
    origin: "server",
    source: "Code review",
    kind: "review",
    title: "3 findings on feat/account-menu-in-sidebar",
    body: "1 correctness issue, 2 nits. Open to review and apply the fixes.",
    actor: "Code Review",
    target: { page: "reviewer", params: { id: "reviewer" } },
    created_at: ago(18),
    read: false,
    org_name: "Acme Engineering",
  },
  {
    id: "n3",
    origin: "server",
    source: "CI",
    kind: "ci",
    title: "CI passed on main",
    body: "All 20 checks green for commit 9f04153b.",
    actor: "CI",
    target: { page: "ci", params: { id: "ci" } },
    created_at: ago(63),
    read: true,
  },
  {
    id: "n4",
    origin: "server",
    source: "Chat",
    kind: "mention",
    title: "Ada Lovelace mentioned you",
    body: "Can you take a look at the gateway retry logic before the release?",
    actor: "Ada Lovelace",
    target: { page: "chat", params: { id: "chat" } },
    created_at: ago(26 * 60),
    read: true,
    org_name: "Acme Engineering",
  },
  {
    id: "n6",
    origin: "local",
    source: "igni",
    kind: "process_failed",
    title: "Background process failed (exit 1)",
    body: "pytest tests/ -q — 3 failed, 211 passed in 41.2s",
    actor: "",
    target: { page: "session", params: { session_id: "a1f9c2e4" } },
    created_at: ago(40),
    read: false,
  },
  {
    id: "n7",
    origin: "local",
    source: "igni",
    kind: "scheduler_completed",
    title: "Scheduled task completed",
    body: "Nightly dependency audit: no new advisories.",
    actor: "",
    target: { page: "schedule", params: { name: "nightly dependency audit" } },
    created_at: ago(5 * 60),
    read: false,
  },
  {
    id: "n8",
    origin: "server",
    source: "Releases",
    kind: "release",
    title: "igni 0.9.2 is out",
    body: "Faster startup and the new notifications. Restart to update.",
    actor: "",
    target: { page: "releases", params: { id: "releases" } },
    created_at: ago(27 * 60),
    read: true,
  },
  {
    id: "n9",
    origin: "local",
    source: "Code index",
    kind: "index.note",
    title: "Index rebuilt",
    body: "igni-app: 4,812 files, 61k symbols.",
    actor: "",
    target: null,
    created_at: ago(3 * 24 * 60),
    read: true,
  },
  {
    id: "n5",
    origin: "local",
    source: "Scanner",
    kind: "done",
    title: "Background workflow finished",
    body: "review-changes completed: 2 issues found across 9 files.",
    actor: "",
    target: null,
    created_at: ago(4 * 24 * 60),
    read: true,
  },
];

/** One toast per category: igni's own name theirs, an extension's
 *  falls to its severity or to "Extensions". */
export const TOASTS: ModelToast[] = [
  {
    id: "t1",
    text: "igni is waiting for your approval",
    kind: "info",
    category: "approval",
    body: "Run npm test in igni-app?",
    target: { kind: "session", label: "CV review", params: { session_id: "ebbc7eff" } },
  },
  {
    id: "t2",
    text: "Background process failed (exit 1) · 12.4s",
    kind: "error",
    category: "failed",
    body: "pytest tests/ -q",
    target: { kind: "session", label: "Trace the billing flow", params: { session_id: "a1f9c2e4" } },
  },
  { id: "t3", text: "Export ready", kind: "success", source: "Scanner", body: "Runbook.pdf was saved to Downloads." },
  {
    id: "t4",
    text: "Scheduled task completed",
    kind: "info",
    category: "background",
    body: "Nightly dependency audit: no new advisories.",
    target: { kind: "schedule", label: "Scheduled tasks", params: { name: "nightly dependency audit" } },
  },
  {
    id: "t5",
    text: "Update available",
    kind: "info",
    category: "update",
    body: "igni 0.9.2 is ready to install.",
  },
  { id: "t6", text: "Index is still preparing", kind: "warning", source: "Code index", body: "Search results may be incomplete for a few minutes." },
  {
    id: "t7",
    text: "Reviewer left 3 comments",
    kind: "info",
    source: "Code review",
    body: "Open the review to see them.",
    target: { kind: "reviewer", label: "Code review" },
  },
];

/** A retried web fetch, as the server reports it. */
function retryAttempt(attempt: number, delayMs: number, extra: { url?: string; maxAttempts?: number } = {}) {
  return { attempt, delayMs, dismissAfterMs: delayMs + SETTLE_MS, ...extra };
}

/** One retry state of the live status, as the gallery draws it. */
export interface RetryStateFixture {
  key: "retrying" | "try-now" | "recovered" | "gave-up";
  label: string;
  /** The status, shown at `now`. */
  status: (now: number) => RetryStatus;
  /** Whether it offers Try now and Stop. */
  actions: boolean;
}

export const RETRY_STATES: RetryStateFixture[] = [
  {
    key: "retrying",
    label: "Retrying, counting down",
    status: (now) => RetryStatus.retrying(retryAttempt(2, 30000), now),
    actions: false,
  },
  {
    key: "try-now",
    label: "Retrying, with Try now and Stop",
    status: (now) =>
      RetryStatus.retrying(retryAttempt(3, 60000, { url: "https://api.github.com/repos", maxAttempts: 5 }), now),
    actions: true,
  },
  {
    key: "recovered",
    label: "Answered",
    status: (now) => RetryStatus.retrying(retryAttempt(3, 2000, { url: "https://api.github.com/repos" }), now).recovered(),
    actions: false,
  },
  {
    key: "gave-up",
    label: "Gave up: an ordinary error toast",
    status: (now) => RetryStatus.retrying(retryAttempt(11, 30000, { url: "https://api.github.com/repos" }), now),
    actions: false,
  },
];

/** The error toast a request that ran out of retries becomes. */
export function gaveUpToast(status: RetryStatus, id = "retry-gave-up"): ModelToast {
  const input = status.gaveUpToast();
  return { id, text: input.title, body: input.body ?? null, kind: "error", category: input.category ?? null };
}

const snapshot = (o: Record<string, unknown>) => BackendSnapshot.parse(shellSnapshot(o)) as BackendSnapshot;

/** The backend banner in each of its tones. */
export const BACKEND_BANNER_STATES: Array<{ key: "error" | "warning" | "info"; label: string; backend: BackendSnapshot }> = [
  {
    key: "error",
    label: "Error: the cloud cannot be reached",
    backend: snapshot({ side: "cloud", state: "cloud_unreachable", reason: "network", retry_in_ms: 4000 }),
  },
  { key: "warning", label: "Warning: sign in again", backend: snapshot({ side: "cloud", state: "cloud_needs_sign_in" }) },
  { key: "info", label: "Info: the mode changed", backend: snapshot({ notice: { kind: "moved_to_local" } }) },
];

/** Buttons that do nothing, for the banners on show. */
export const INERT_BACKEND_ACTIONS: BackendActions = {
  signIn: async () => {},
  retry: () => {},
  useThisComputer: async () => {},
  dismiss: () => {},
};

/** Each retry state and banner tone, laid out side by side. */
export function RetryAndBannerStates() {
  // When the page opened: the countdowns run down from here, as a live
  // one does, so the page shows a real countdown rather than a still.
  const openedAt = useRef(Date.now()).current;
  const now = openedAt;
  return (
    <main className="retry-states-demo" style={{ display: "grid", gap: 32, padding: 32, maxWidth: 820 }}>
      <h1 style={{ margin: 0, fontSize: "var(--text-xl)" }}>Retry status and backend banner</h1>
      <section aria-label="Retry states" style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", alignItems: "start" }}>
        {RETRY_STATES.map((fixture) => {
          const status = fixture.status(now);
          return (
            <figure key={fixture.key} data-state={fixture.key} style={{ margin: 0, display: "grid", gap: 8 }}>
              <figcaption style={{ color: "var(--fg-muted)", fontSize: "var(--text-sm)" }}>{fixture.label}</figcaption>
              {fixture.key === "gave-up" ? (
                // The toast it becomes, held still: the stack would float it away.
                <NotificationCard
                  card={Card.fromToast(gaveUpToast(status), null)}
                  variant="toast"
                  onFollow={() => {}}
                  rootProps={{ className: "toast", role: "alert", "aria-atomic": "true" }}
                />
              ) : (
                <RetryStatusCard
                  status={status}
                  onTryNow={fixture.actions ? () => {} : undefined}
                  onStop={fixture.actions ? () => {} : undefined}
                />
              )}
            </figure>
          );
        })}
      </section>
      <section aria-label="Backend banner" style={{ display: "grid", gap: 12 }}>
        {BACKEND_BANNER_STATES.map((fixture) => (
          <figure key={fixture.key} data-state={fixture.key} style={{ margin: 0, display: "grid", gap: 8 }}>
            <figcaption style={{ color: "var(--fg-muted)", fontSize: "var(--text-sm)" }}>{fixture.label}</figcaption>
            <BackendBanner backend={fixture.backend} actions={INERT_BACKEND_ACTIONS} />
          </figure>
        ))}
      </section>
    </main>
  );
}

/** A retried request through the real events, over and over: three
 *  attempts four seconds apart, then the answer. */
function useLiveRetries(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const timers: number[] = [];
    const cycle = () => {
      [2, 3, 4].forEach((attempt, i) =>
        timers.push(
          window.setTimeout(
            () =>
              window.dispatchEvent(
                new HttpRetryAttemptEvent({ attempt, delaySeconds: 4, url: "https://api.github.com/repos" }),
              ),
            i * 4000,
          ),
        ),
      );
      timers.push(window.setTimeout(() => window.dispatchEvent(new HttpRetrySucceededEvent()), 12_500));
    };
    cycle();
    const again = window.setInterval(cycle, 17_000);
    return () => {
      window.clearInterval(again);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [on]);
}

/** Which toasts to show: `&toasts=t1,t4` picks, `&toasts=0` none. */
function initialToasts(): ModelToast[] {
  const pick = params.get("toasts");
  if (pick === "0") return [];
  if (!pick) return TOASTS.slice(0, 4);
  const ids = new Set(pick.split(","));
  return pick === "all" ? TOASTS : TOASTS.filter((t) => ids.has(t.id));
}

export function floorClient(initial: FloorNotification[]): IgniClient {
  let rows = initial.map((r) => ({ ...r }));
  const counts = () => {
    const by_source: Record<string, number> = {};
    for (const r of rows) if (!r.read) by_source[r.source] = (by_source[r.source] ?? 0) + 1;
    return { unread: Object.values(by_source).reduce((a, b) => a + b, 0), by_source };
  };
  return {
    rpc: async (method: string, args: { ids?: string[] } = {}) => {
      if (method === "notifications_mark_read") {
        rows = rows.map((r) => (!args.ids || args.ids.includes(r.id) ? { ...r, read: true } : r));
        return { counts: counts() };
      }
      return { notifications: rows, counts: counts() };
    },
    onEvent: () => () => {},
  } as unknown as IgniClient;
}

const CLIENT = floorClient(params.get("empty") === "1" ? [] : ROWS);
export const UPDATE = UpdateInfo.parse({ available: true, current_version: "0.9.1", latest_version: "0.9.2" });

export function NotificationsDemo() {
  if (params.get("part") === "retry") return <RetryAndBannerStates />;
  return <NotificationsStack />;
}

function NotificationsStack() {
  const [sheet, setSheet] = useState(params.get("sheet") !== "0");
  const retry = useRetryStatus();
  useLiveRetries(params.get("retry") === "live");
  const [toasts, setToasts] = useState<ModelToast[]>(initialToasts);
  const [answered, setAnswered] = useState(params.get("answered") === "1");

  const actions = useMemo(
    () =>
      new NotificationActions(
        {
          chats: CHATS,
          states: { of: () => ({ activity: "idle", unread: false }) },
          currentChat: "ebbc7eff",
          approvals: answered ? null : APPROVALS,
          pages: {
            has: (kind) => kind in PAGES,
            label: (kind) => PAGES[kind] ?? null,
            routeLabel: (kind) => PAGES[kind] ?? null,
          },
          update: UPDATE,
        },
        { openChat: () => {}, openPage: () => {}, showUpdate: () => {} },
      ),
    [answered],
  );

  return (
    <div className="shell">
      <main className="main" style={{ position: "relative" }}>
        <header className="app-header">
          <div className="app-header-blur" aria-hidden="true">
            <TopBlur />
          </div>
          <div className="header-spacer" />
          <button className="chip" onClick={() => setSheet(true)}>
            Open sheet
          </button>
          <button className="chip" onClick={() => setToasts(initialToasts())}>
            Show toasts
          </button>
          <button className="chip" onClick={() => setAnswered((was) => !was)}>
            {answered ? "Restore the approval" : "Answer the approval"}
          </button>
          <a className="chip" href="?demo=notifications&part=retry">
            Retry states
          </a>
        </header>
        <div className="conversation" style={{ flex: 1 }} />
        <div style={{ padding: "0 16px 16px" }}>
          <div className="composer">
            <div style={{ minHeight: 64, color: "var(--fg-faint)", padding: "4px 6px" }}>Reply to igni…</div>
          </div>
        </div>
      </main>
      <Toasts
        items={toasts}
        actions={actions}
        onDismiss={(id) => setToasts((all) => all.filter((t) => t.id !== id))}
        status={retry.status && <RetryStatusCard status={retry.status} hold={retry.hold} />}
      />
      {sheet && (
        <NotificationsPanel
          client={CLIENT}
          sourceName={(id) => id}
          actions={actions}
          onClose={() => setSheet(false)}
        />
      )}
    </div>
  );
}
