/**
 * Conversation: every kind of row the transcript draws, from the
 * existing demos' fixtures — the kitchen sink, the tool and edit states,
 * markdown, the activity groups, the team, plans, approvals, workflows
 * and charts.
 */

import { useMemo } from "react";

import { AttachmentContext } from "../../chat/attachmentContext";
import { TranscriptRows } from "../../chat/activityGroups";
import type { ChatItem, ChatItemOf, VisualizationItem } from "../../chat/chatItem";
import { BackendBanner } from "../../components/BackendBanner";
import { ActivityGroupView } from "../../components/chatItems/ActivityGroupView";
import { AssistantMessage } from "../../components/chatItems/AssistantMessage";
import { ChatItemView } from "../../components/chatItems/ChatItemView";
import type { ChatItemHandlers } from "../../components/chatItems/handlers";
import { UserMessage } from "../../components/chatItems/UserMessage";
import { HitlDialog } from "../../components/HitlDialog";
import { WakingOverlay } from "../../components/WakingOverlay";
import { FileViewerContext } from "../../components/pages/files/viewerContext";
import { SECTIONS as ACTIVITY, store as activityClocks } from "../ActivityDemo";
import { ALL_THREE, CLIENT as ATTACHMENT_CLIENT, DOCUMENT, IMAGES_ONLY, PROJECT, REFERENCE } from "../AttachmentsDemo";
import { BANNERS, INERT, QUEUE_TIMEOUT, QUEUED, QueuedStage, snap } from "../CloudSwitchDemo";
import { SCENARIOS as HITL_SCENARIOS } from "../HitlDemo";
import { SCENARIOS as INTERRUPTED, assistantItem } from "../InterruptedBannerDemo";
import { LiveTeamRun } from "../LiveTeamRun";
import { SCENARIOS, renderItems, scenarioHitl, type Scenario } from "../OrchestrateDemo";
import { TASKS_DONE, TASKS_IN_FLIGHT, makePlan } from "../PlanModeDemo";
import { AAPL_SPEC } from "../VisualizerStreamDemo";
import { EVENTS, FAILED_TAPE, RUN_ID, chatItems as workflowItems, fold } from "../WorkflowDemo";
import { GalleryGroup, GalleryItem, GallerySection, OverlayStage } from "./kit";

/** The rows' buttons do nothing here: it is a catalogue. */
const NOOP = () => {};
const HANDLERS: ChatItemHandlers = {
  user: { edit: NOOP, delete: NOOP },
  team: { stopTeam: NOOP, stopAgent: NOOP, retryAgent: NOOP },
  plan: { approve: NOOP, reject: NOOP },
  interrupted: { retry: NOOP, discard: NOOP, editPrompt: NOOP },
  workflow: { rerun: NOOP, cancel: NOOP },
};

const scenario = (id: string): Scenario => {
  const found = SCENARIOS.find((s) => s.id === id);
  if (!found) throw new Error(`no OrchestrateDemo scenario "${id}"`);
  return found;
};
const itemsOf = (id: string) => renderItems(scenario(id));
const KITCHEN = itemsOf("kitchen-sink");
const firstOf = <K extends ChatItem["kind"]>(kind: K, from: ChatItem[] = KITCHEN): ChatItemOf<K> => {
  const found = from.find((i) => i.kind === kind);
  if (!found) throw new Error(`no ${kind} item`);
  return found as ChatItemOf<K>;
};
const allOf = <K extends ChatItem["kind"]>(kind: K, from: ChatItem[]): ChatItemOf<K>[] =>
  from.filter((i) => i.kind === kind) as ChatItemOf<K>[];

/** The items, one row each, as `ChatItemView` draws them alone. */
function Rows({ items }: { items: ChatItem[] }) {
  return (
    <div className="gallery-stack">
      {items.map((item) => (
        <div className="chat-row" key={item.id}>
          <ChatItemView item={item} handlers={HANDLERS} />
        </div>
      ))}
    </div>
  );
}

/** The items as the live chat lays them out: each run of tools and
 *  thoughts gathered into one activity group (`TranscriptRows`). */
function Transcript({ items }: { items: ChatItem[] }) {
  const rows = useMemo(() => TranscriptRows.of(items), [items]);
  return (
    <div className="gallery-stack">
      {rows.rows.map((row) =>
        row.kind === "activity" ? (
          <div className="chat-row" key={row.key}>
            <ActivityGroupView group={row.group} running={false} startedAt={0} endedAt={9400} handlers={HANDLERS} />
          </div>
        ) : (
          <div className="chat-row" key={row.key}>
            <ChatItemView item={row.item} handlers={HANDLERS} />
          </div>
        ),
      )}
    </div>
  );
}

/** What a message's attachments need from the window. */
function Attachments({ children }: { children: React.ReactNode }) {
  return (
    <FileViewerContext.Provider value={{ open: NOOP }}>
      <AttachmentContext.Provider value={{ projectDir: PROJECT, client: ATTACHMENT_CLIENT }}>
        {children}
      </AttachmentContext.Provider>
    </FileViewerContext.Provider>
  );
}

const CODE_PASTE =
  "Why does this run twice?\n" +
  "[code-paste src/server.py:40 lines=40-44]\n" +
  "def create_app() -> FastAPI:\n" +
  "    app = FastAPI()\n" +
  "    app.add_middleware(RateLimitMiddleware, default_per_minute=60)\n" +
  "    app.include_router(auth_router)\n" +
  "    return app\n" +
  "[/code-paste]";

const WORKFLOW_DONE = EVENTS.reduce(fold, [workflowItems.workflow("refactor-to-standards", RUN_ID)]);
const WORKFLOW_RUNNING = EVENTS.slice(0, Math.floor(EVENTS.length * 0.45)).reduce(fold, [
  workflowItems.workflow("refactor-to-standards", `${RUN_ID}-live`),
]);
const WORKFLOW_FAILED = FAILED_TAPE.reduce(fold, [workflowItems.workflow("refactor-to-standards", `${RUN_ID}-failed`)]);

const CHART: VisualizationItem = {
  kind: "visualization",
  id: 9001,
  specId: "gallery-aapl",
  spec: AAPL_SPEC,
  title: "AAPL — Monthly Close",
  sourceAgent: "visualizer",
  final: true,
  revision: 1,
};

const HITL_BY_KEY = new Map(HITL_SCENARIOS.map((s) => [s.key, s]));

export function ConversationSection() {
  return (
    <GallerySection
      id="conversation"
      title="Conversation"
      lede="Every kind of row the chat draws, from the demos' own fixtures. The first item is a whole turn laid out the way the live chat lays it out; the rest are the rows one at a time."
    >
      <GalleryGroup title="A whole turn">
        <GalleryItem
          name="Transcript rows (kitchen sink)"
          path="chat/activityGroups.ts · components/ConversationList.tsx"
          note="The kitchen-sink scenario of OrchestrateDemo, grouped into activity groups the way ConversationList does it."
          wide
        >
          <div className="gallery-col">
            <Transcript items={KITCHEN} />
          </div>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="User messages">
        <GalleryItem name="UserMessage — plain" path="components/chatItems/UserMessage.tsx">
          <Rows items={[firstOf("user")]} />
        </GalleryItem>
        <GalleryItem name="UserMessage — mention chip" path="components/chatItems/UserMessage.tsx · MentionChip.tsx">
          <Attachments>
            <UserMessage item={REFERENCE} handlers={HANDLERS.user} />
          </Attachments>
        </GalleryItem>
        <GalleryItem name="UserMessage — code pill" path="components/chatItems/UserCodePill.tsx">
          <Rows items={[{ kind: "user", id: 9101, text: CODE_PASTE }]} />
        </GalleryItem>
        <GalleryItem name="UserMessage — images, file and text" path="components/chatItems/AttachmentBlock.tsx · AttachmentCard.tsx · AttachmentChip.tsx">
          <Attachments>
            <div className="gallery-stack">
              <UserMessage item={ALL_THREE} handlers={HANDLERS.user} />
              <UserMessage item={DOCUMENT} handlers={HANDLERS.user} />
            </div>
          </Attachments>
        </GalleryItem>
        <GalleryItem name="UserMessage — images only" path="components/chatItems/AttachmentThumb.tsx">
          <Attachments>
            <UserMessage item={IMAGES_ONLY} handlers={HANDLERS.user} />
          </Attachments>
        </GalleryItem>
        <GalleryItem name="UserMessage — queued" path="components/chatItems/UserMessage.tsx" note="Sent while a run is going; it waits under the run.">
          <Rows items={[{ kind: "user", id: 9102, text: "also bump the version while you're there", queued: true }]} />
        </GalleryItem>
        <GalleryItem name="UserMessage — restored after a crash" path="components/chatItems/UserMessage.tsx">
          <Rows items={[{ kind: "user", id: 9103, text: "summarise the release notes for 0.9.2", restored: true, pendingMessageId: "pm-1" }]} />
        </GalleryItem>
        <GalleryItem name="UserMessage — posted by an extension" path="components/chatItems/UserMessage.tsx">
          <Rows items={[{ kind: "user", id: 9104, text: "Review requested on PR #412", fromExtension: "acme.reviewer" }]} />
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Assistant replies">
        <GalleryItem name="AssistantMessage — markdown, every block" path="components/chatItems/AssistantMessage.tsx · markdown/ChatMarkdown.tsx · markdown/CodeBlock.tsx" oldLook note="The old look is the code block's copy / expand buttons." wide>
          <div className="gallery-col">
            <Rows items={allOf("assistant", itemsOf("markdown-rendering"))} />
          </div>
        </GalleryItem>
        <GalleryItem name="AssistantMessage — short answer" path="components/chatItems/AssistantMessage.tsx">
          <Rows items={[firstOf("assistant")]} />
        </GalleryItem>
        <GalleryItem name="StatsLine" path="components/chatItems/SimpleItems.tsx">
          <Rows items={[firstOf("stats")]} />
        </GalleryItem>
        <GalleryItem name="InterruptedBanner — cancelled · errored · abandoned" path="components/chatItems/InterruptedBanner.tsx" wide>
          <div className="gallery-col">
            {INTERRUPTED.filter((s) => s.reason).map((s, i) => (
              <AssistantMessage key={s.key} item={assistantItem(9200 + i, s.partial, s.reason)} handlers={HANDLERS.interrupted} />
            ))}
          </div>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Activity">
        {ACTIVITY.map(({ title, group, running, ms }) => (
          <GalleryItem key={group.key} name={`ActivityGroupView — ${title}`} path="components/chatItems/ActivityGroupView.tsx">
            <ActivityGroupView group={group} running={running} startedAt={0} endedAt={ms} store={activityClocks} />
          </GalleryItem>
        ))}
        <GalleryItem name="ThinkingBlock — long" path="components/chatItems/TranscriptCards.tsx">
          <Rows items={allOf("thinking", itemsOf("long-thinking"))} />
        </GalleryItem>
        <GalleryItem name="ToolCard — running, done, error" path="components/chatItems/ToolCardView.tsx" note="A tool drawn on its own, as a team agent's form and the demos draw it.">
          <Rows items={allOf("tool", itemsOf("tool-states"))} />
        </GalleryItem>
        <GalleryItem name="ToolCard — edit diffs" path="components/chatItems/ToolCardView.tsx" wide>
          <div className="gallery-col">
            <Rows items={allOf("tool", itemsOf("edit-tools"))} />
          </div>
        </GalleryItem>
        <GalleryItem name="AgentLine · InfoLine" path="components/chatItems/SimpleItems.tsx">
          <Rows items={[firstOf("agent"), firstOf("info")]} />
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Team">
        <GalleryItem name="OrchestrateLog — three specialists, mid-flight" path="components/chatItems/OrchestrateLog.tsx · OrchestrateAgentForm.tsx">
          <Rows items={itemsOf("broadcast-running")} />
        </GalleryItem>
        <GalleryItem name="OrchestrateLog — one errored" path="components/chatItems/OrchestrateLog.tsx">
          <Rows items={itemsOf("one-error")} />
        </GalleryItem>
        <GalleryItem name="OrchestrateLog — single agent" path="components/chatItems/OrchestrateLog.tsx">
          <Rows items={itemsOf("single-agent")} />
        </GalleryItem>
        <GalleryItem name="OrchestrateLog — streaming preview window" path="components/chatItems/LiveWindow.tsx">
          <Rows items={itemsOf("streaming-window")} />
        </GalleryItem>
        <GalleryItem name="OrchestrateLog — sub-agent paused" path="components/chatItems/OrchestrateLog.tsx">
          <Rows items={itemsOf("paused-hitl")} />
        </GalleryItem>
        <GalleryItem name="LiveTeamRun" path="dev/LiveTeamRun.tsx" note="The team card played back on a clock, the way it fills in live.">
          <LiveTeamRun />
        </GalleryItem>
        <GalleryItem name="Team inside a conversation" path="components/chatItems/OrchestrateLog.tsx" wide>
          <div className="gallery-col">
            <Transcript items={itemsOf("team-in-conversation")} />
          </div>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Plans, compaction, loops, shell, errors">
        <GalleryItem name="PlanCard — pending" path="components/chatItems/PlanCard.tsx" oldLook>
          <Rows items={[makePlan("pending")]} />
        </GalleryItem>
        <GalleryItem name="PlanCard — approved" path="components/chatItems/PlanCard.tsx" oldLook>
          <Rows items={[makePlan("approved")]} />
        </GalleryItem>
        <GalleryItem name="PlanCard — dismissed" path="components/chatItems/PlanCard.tsx" oldLook>
          <Rows items={[makePlan("dismissed")]} />
        </GalleryItem>
        <GalleryItem name="PlanCard — checklist in flight" path="components/chatItems/PlanCard.tsx" oldLook>
          <Rows items={[makePlan("approved", TASKS_IN_FLIGHT)]} />
        </GalleryItem>
        <GalleryItem name="PlanCard — checklist done" path="components/chatItems/PlanCard.tsx" oldLook>
          <Rows items={[makePlan("approved", TASKS_DONE)]} />
        </GalleryItem>
        <GalleryItem name="Plan mode entered (InfoLine)" path="components/chatItems/SimpleItems.tsx" note="What the chat says when the agent itself enters plan mode.">
          <Rows items={[{ kind: "info", id: 9301, text: "Agent entered plan mode — multi-file refactor: auth subsystem spans 4 services." }]} />
        </GalleryItem>
        <GalleryItem name="CompactCard" path="components/chatItems/TranscriptCards.tsx" oldLook>
          <Rows items={[firstOf("compact")]} />
        </GalleryItem>
        <GalleryItem name="LoopIterationCard" path="components/chatItems/TranscriptCards.tsx" oldLook>
          <Rows items={[firstOf("loop")]} />
        </GalleryItem>
        <GalleryItem name="ShellBlock — exit 0 and exit 1" path="components/chatItems/TranscriptCards.tsx" oldLook>
          <Rows items={allOf("shell", KITCHEN)} />
        </GalleryItem>
        <GalleryItem name="ErrorLine" path="components/chatItems/SimpleItems.tsx" oldLook>
          <Rows items={[firstOf("error")]} />
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Banners over the chat">
        <GalleryItem
          name="Retry status"
          path="see ?demo=notifications"
          note="A retried request is moving from its own banner to a live status in the toast stack (feat/retry-banner-redesign); the gallery draws it from there once that lands."
        />
        <GalleryItem name="BackendBanner — every state" path="components/BackendBanner.tsx" oldLook note="The old look is the stripe." wide>
          <div className="gallery-col" style={{ gap: 4 }}>
            {BANNERS.map(([label, s]) => (
              <BackendBanner key={label} backend={s} actions={INERT} />
            ))}
          </div>
        </GalleryItem>
        <GalleryItem name="WakingOverlay" path="components/WakingOverlay.tsx" note="Shows after 800 ms of waking; the chat behind it dims.">
          <OverlayStage height={180}>
            <WakingOverlay backend={snap({ side: "cloud", state: "waking" })} />
          </OverlayStage>
        </GalleryItem>
        {QUEUED.map(([label, s]) => (
          <GalleryItem
            key={label}
            name={`WakingOverlay — waiting for room: ${label}`}
            path="components/WakingOverlay.tsx · BackendChip.tsx"
            note="Shows at once while the gateway holds the wake in line; the chip reads Cloud · waiting… and its tooltip gives the reason."
          >
            <QueuedStage backend={s} />
          </GalleryItem>
        ))}
        <GalleryItem name="BackendBanner — no room in time" path="components/BackendBanner.tsx" note="The wake waited the organisation's longest wait for room (1013 queue_timeout).">
          <BackendBanner backend={QUEUE_TIMEOUT} actions={INERT} />
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Approvals">
        <GalleryItem name="HitlDialog — one approval" path="components/HitlDialog.tsx · HitlArgsView.tsx">
          <HitlDialog requirements={scenarioHitl(scenario("hitl-single")) ?? []} onResolve={NOOP} />
        </GalleryItem>
        <GalleryItem name="HitlDialog — three batched" path="components/HitlDialog.tsx">
          <HitlDialog requirements={scenarioHitl(scenario("hitl-batched")) ?? []} onResolve={NOOP} />
        </GalleryItem>
        {[...HITL_BY_KEY.values()].map((s) => (
          <GalleryItem
            key={s.key}
            name={`HitlDialog — ${s.label}`}
            path="components/HitlDialog.tsx"
            oldLook={/shell|bash|command/i.test(s.label)}
            note={/shell|bash|command/i.test(s.label) ? "The old look is the command preview." : undefined}
          >
            <HitlDialog requirements={s.requirements} onResolve={NOOP} currentMode={s.currentMode} onAcceptEditsThisRun={NOOP} />
          </GalleryItem>
        ))}
        <GalleryItem name="Team paused for approval" path="components/chatItems/OrchestrateLog.tsx · HitlDialog.tsx" wide>
          <div className="gallery-col">
            <Rows items={itemsOf("team-hitl")} />
            <div className="composer-hitl">
              <HitlDialog requirements={scenarioHitl(scenario("team-hitl")) ?? []} onResolve={NOOP} />
            </div>
          </div>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Workflows and charts">
        <GalleryItem name="WorkflowRun — running" path="components/WorkflowRun.tsx" oldLook>
          <Rows items={WORKFLOW_RUNNING} />
        </GalleryItem>
        <GalleryItem name="WorkflowRun — completed" path="components/WorkflowRun.tsx" oldLook>
          <Rows items={WORKFLOW_DONE} />
        </GalleryItem>
        <GalleryItem name="WorkflowRun — failed" path="components/WorkflowRun.tsx" oldLook>
          <Rows items={WORKFLOW_FAILED} />
        </GalleryItem>
        <GalleryItem name="VisualizationCard" path="components/chatItems/VisualizationCard.tsx · JsonRenderView.tsx">
          <Rows items={[CHART]} />
        </GalleryItem>
      </GalleryGroup>
    </GallerySection>
  );
}
