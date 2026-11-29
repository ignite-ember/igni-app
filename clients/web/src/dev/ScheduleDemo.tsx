/**
 * UI sandbox for scheduled runs (``?demo=schedule``, see main.tsx): the
 * sidebar with each task's runs grouped under it, a run's chat (its
 * stored prompt stripped, its approval waiting), the Scheduled tasks page
 * with the run mode and the runs, and the toasts a run raises. Canned
 * data from ``fixtures/scheduledRunsScenario`` over a mock client.
 *
 * ``&view=chat|task|toasts`` picks the main pane; ``&open=0`` leaves the
 * run groups collapsed.
 */

import { useMemo, useState } from "react";

import { ChatItemFactory } from "../chat/chatItemFactory";
import { ChatItemIds } from "../chat/chatItemIds";
import { HistoryTurnMapper } from "../chat/historyTurnMapper";
import type { PageRoute } from "../chat/pageStack";
import { RunApprovalNotices } from "../chat/runApprovalNotices";
import { ScheduledRunIndex } from "../chat/scheduledRunIndex";
import type { ModelToast } from "../clientState";
import { ChatItemView } from "../components/chatItems/ChatItemView";
import { HitlDialog } from "../components/HitlDialog";
import { PageContext } from "../components/PageShell";
import { SchedulePanel } from "../components/panels/SchedulePanel";
import { Sidebar } from "../components/Sidebar";
import { Toasts } from "../components/Toasts";
import { NotificationCategories } from "../notifications/categories";
import { NotificationActions } from "../notifications/notificationActions";
import type { NotifyInput } from "../notifications/notifier";
import { PushNotice } from "../notifications/pushNotice";
import type { IgniClient } from "../protocol/client";
import { parseHistoryTurn } from "../protocol/historyTurns";
import { ScheduledRuns } from "../protocol/scheduledRuns";
import {
  NIGHTLY_TASK,
  RUN_PUSHES,
  SESSIONS,
  TASKS,
  WAITING_APPROVAL,
  WAITING_RUN,
  WAITING_RUN_HISTORY,
  WEEKLY_TASK,
  runRows,
} from "./fixtures/scheduledRunsScenario";

type View = "chat" | "task" | "toasts";
const VIEWS: { key: View; label: string }[] = [
  { key: "chat", label: "Run chat" },
  { key: "task", label: "Task page" },
  { key: "toasts", label: "Toasts" },
];

const params = new URLSearchParams(window.location.search);

/** A client that answers the reads and the mode change these views make. */
function scheduleClient(): IgniClient {
  const tasks = TASKS.map((t) => ({ ...t }));
  return {
    rpc: async (method: string, args: { task_id?: string; permission_mode?: string } = {}) => {
      if (method === "get_scheduled_tasks") return tasks;
      if (method === "get_scheduled_task_runs") return runRows(args.task_id ?? "");
      if (method === "set_scheduled_task_mode") {
        const task = tasks.find((t) => t.id === args.task_id);
        if (task) task.permission_mode = args.permission_mode;
        return task;
      }
      return {};
    },
    onEvent: () => () => {},
  } as unknown as IgniClient;
}

const CLIENT = scheduleClient();
const RUN_INDEX = new ScheduledRunIndex([
  ...ScheduledRuns.listFrom(runRows(NIGHTLY_TASK)),
  ...ScheduledRuns.listFrom(runRows(WEEKLY_TASK)),
]);

/** The run chat's transcript, read from its stored history. */
function runChatItems() {
  const mapper = new HistoryTurnMapper(new ChatItemFactory(new ChatItemIds()));
  return WAITING_RUN_HISTORY.map((raw) => mapper.map(parseHistoryTurn(raw))).filter((item) => item !== null);
}

let toastSeq = 0;
function asToast(n: NotifyInput): ModelToast {
  const category = NotificationCategories.of(n.category ?? "notice");
  return {
    id: `demo-${++toastSeq}`,
    text: n.title,
    kind: category.severity,
    body: n.body ?? null,
    target: n.target ?? null,
    category: category.key,
  };
}

/** The toasts a run raises: started, needs you, finished, failed, gave up. */
export function scheduleToasts(): ModelToast[] {
  return [
    asToast(PushNotice.scheduler(RUN_PUSHES.started).toNotify()),
    asToast(RunApprovalNotices.toast(WAITING_RUN)),
    asToast(PushNotice.scheduler(RUN_PUSHES.finished).toNotify()),
    asToast(PushNotice.scheduler(RUN_PUSHES.failed).toNotify()),
    asToast(PushNotice.scheduler(RUN_PUSHES.gaveUp).toNotify()),
  ];
}

export function ScheduleDemo() {
  const [view, setView] = useState<View>((VIEWS.find((v) => v.key === params.get("view"))?.key ?? "chat") as View);
  const [current, setCurrent] = useState(WAITING_RUN.session_id);
  const [toasts, setToasts] = useState<ModelToast[]>(scheduleToasts);
  const items = useMemo(runChatItems, []);
  const open = params.get("open") === "0" ? [] : [NIGHTLY_TASK];
  const route: PageRoute = { kind: "schedule", label: "Scheduled tasks" };
  const page = { trail: [route], onCrumb: () => {}, onBack: () => {}, onClose: () => {} };
  const actions = useMemo(
    () =>
      new NotificationActions(
        {
          chats: SESSIONS,
          states: {
            of: (id) => {
              const s = SESSIONS.find((c) => c.session_id === id);
              return { activity: s?.activity ?? "idle", unread: !!s?.unread };
            },
          },
          currentChat: "c-cv",
          approvals: null,
          pages: { has: () => true, label: () => "Scheduled tasks", routeLabel: () => "Scheduled tasks" },
          update: null,
        },
        { openChat: (id) => setCurrent(id), openPage: () => {}, showUpdate: () => {} },
      ),
    [],
  );

  return (
    <div className="shell">
      <Sidebar
        open
        sessions={SESSIONS}
        currentId={current}
        links={[{ kind: "schedule", label: "Scheduled tasks" }]}
        activeLink={view === "task" ? "schedule" : undefined}
        onLink={() => setView("task")}
        onNewChat={() => {}}
        onPick={(id) => {
          setCurrent(id);
          setView("chat");
        }}
        onClose={() => {}}
        status={null}
        client={CLIENT}
        auth="signed-in"
        onLogIn={() => {}}
        onLogOut={() => {}}
        runs={RUN_INDEX}
        openRunGroups={open}
      />
      <main className={`main${view === "task" ? " main--paged" : ""}`} style={{ position: "relative" }}>
        <header className="app-header">
          <div className="demo-panels-switch">
            {VIEWS.map((v) => (
              <button key={v.key} className={view === v.key ? "active" : ""} onClick={() => setView(v.key)}>
                {v.label}
              </button>
            ))}
          </div>
        </header>
        {view === "chat" && (
          <div className="conversation" style={{ flex: 1, overflow: "auto", padding: "64px 24px 24px" }}>
            <h2 style={{ fontSize: "var(--text-md)", color: "var(--fg-muted)", fontWeight: 600, margin: "0 0 16px" }}>{WAITING_RUN.name}</h2>
            {items.map((item) => (
              <ChatItemView key={item.id} item={item} />
            ))}
            <HitlDialog requirements={[WAITING_APPROVAL]} onResolve={() => {}} currentMode="default" />
          </div>
        )}
        {view === "task" && (
          <PageContext.Provider value={page}>
            <SchedulePanel client={CLIENT} onClose={() => {}} onOpenRun={(id) => {
              setCurrent(id);
              setView("chat");
            }} />
          </PageContext.Provider>
        )}
        {view === "toasts" && <div className="conversation" style={{ flex: 1 }} />}
      </main>
      {view === "toasts" && (
        <Toasts items={toasts} actions={actions} onDismiss={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
      )}
    </div>
  );
}
