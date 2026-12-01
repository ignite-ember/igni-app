/**
 * Chrome: the app's frame around the conversation — the header, the
 * sidebar, the composer and its dock, the status line, the empty chat —
 * first put together as one window, then each piece in its states.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { AvatarLook } from "../../chat/botAvatarLook";
import { ChatItemFactory } from "../../chat/chatItemFactory";
import { ChatItemIds } from "../../chat/chatItemIds";
import type { ChatItem } from "../../chat/chatItem";
import { ChatTranscript } from "../../chat/chatTranscript";
import type { RunPhase } from "../../chat/runPhase";
import { useTranscriptScroll } from "../../chat/useTranscriptScroll";
import { WindowModel, type ComposerMode } from "../../clientState";
import { AccountChip } from "../../components/AccountChip";
import { AccountMenu } from "../../components/AccountMenu";
import { AppHeader } from "../../components/AppHeader";
import { BackendChip } from "../../components/BackendChip";
import { BackendSwitch } from "../../components/BackendSwitch";
import { ChatSearchBar } from "../../components/ChatSearchBar";
import { ComposerDock } from "../../components/ComposerDock";
import { ConversationFrame } from "../../components/ConversationFrame";
import { FirstRunSetup } from "../../components/FirstRunSetup";
import { FPSCounter } from "../../components/FPSCounter";
import { ProjectChip } from "../../components/ProjectChip";
import { ScrollIndicator } from "../../components/ScrollIndicator";
import { SessionMenu } from "../../components/SessionMenu";
import { Sidebar, type SessionEntry } from "../../components/Sidebar";
import { BackendVersionChip, SessionContext } from "../../components/StatusBits";
import { StatusLine } from "../../components/StatusLine";
import { WatcherIndicator } from "../../components/WatcherIndicator";
import { WelcomeScreen } from "../../components/WelcomeScreen";
import type { ChatItemHandlers } from "../../components/chatItems/handlers";
import { Composer } from "../../components/composer/Composer";
import type { ComposerActions, ComposerCatalog } from "../../components/composer/composerContract";
import { UploadChips } from "../../components/composer/UploadChips";
import type { BackendSnapshot } from "../../cloud/backendState";
import { BASE_SIDEBAR_LINKS, BASE_TOOLS_MENU } from "../../extensions/baseNavigation";
import type { IgniClient } from "../../protocol/client";
import type { StatusUpdate } from "../../protocol/messages";
import { CHIP_STATES, CHIPS, SwitchControl, VM_EXTENSION, snap } from "../CloudSwitchDemo";
import { UPDATE } from "../NotificationsDemo";
import { SCENARIOS, renderItems } from "../OrchestrateDemo";
import { fixtureClient } from "./fixtureClient";
import { GalleryGroup, GalleryItem, GallerySection, OverlayStage } from "./kit";

const NOOP = () => {};

// ── Sample data ─────────────────────────────────────────────────────

const STATUS: StatusUpdate = {
  type: "status_update",
  input_tokens: 48_210,
  output_tokens: 6_930,
  context_tokens: 61_400,
  max_context: 200_000,
  model: "claude-sonnet-4",
  model_configured: true,
  cloud_connected: true,
  cloud_org: "Acme Engineering",
  cloud_email: "ada@acme.dev",
  permission_mode: "default",
  theme: null,
};
const SIGNED_OUT: StatusUpdate = { ...STATUS, cloud_connected: false, cloud_email: "", cloud_org: "" };
const NO_MODEL: StatusUpdate = { ...STATUS, model_configured: false, cloud_email: "" };

const now = Date.now();
/** The sidebar's chats, one in each state it marks. */
const SESSIONS: SessionEntry[] = [
  { session_id: "ebbc7eff21", name: "CV review", folder: "/work/igni-app", last_message_at: now - 60_000 },
  { session_id: "a1f9c2e4aa", name: "Trace the billing flow", folder: "/work/igni-app", activity: "running", last_message_at: now - 120_000 },
  { session_id: "c4d8e0a1bb", name: "Release checklist", folder: "/work/igni-app", activity: "waiting", last_message_at: now - 300_000 },
  { session_id: "f00dbabe11", name: "Fix the flaky retry test", folder: "/work/igni-core", unread: true, last_message_at: now - 900_000 },
  { session_id: "0badc0de22", name: "Summarise the 0.9.2 notes", folder: "/work/igni-core", last_message_at: now - 3_600_000 },
  { session_id: "deadbeef33", name: "Draft the onboarding email", folder: "", last_message_at: now - 86_400_000 },
];
const CURRENT = "ebbc7eff21";
const WORKING: AvatarLook = { state: "working", mood: "neutral" };

const CATALOG: ComposerCatalog = {
  skills: [{ name: "/commit", description: "Write a commit for the staged changes" }],
  backendCommands: null,
  tools: [...BASE_TOOLS_MENU],
};
const ACTIONS: ComposerActions = { onPickModel: NOOP, onTool: NOOP, onSubmit: NOOP, onStop: NOOP, onPickMode: NOOP };
const HANDLERS: ChatItemHandlers = {};
const KITCHEN: ChatItem[] = renderItems(SCENARIOS.find((s) => s.id === "kitchen-sink")!);
const factory = new ChatItemFactory(new ChatItemIds());
const transcriptOf = (items: ChatItem[]) => new ChatTranscript(items, factory);

/** A client whose reads fill the chrome: background processes for the
 *  watcher chip, an extension's indicator, the group, the account name,
 *  models, search hits and file matches. */
function chromeClient(): IgniClient {
  const client = fixtureClient({
    list_background_processes: [
      { pid: 4120, cmd: "npm run dev", elapsed_seconds: 812, is_running: true },
      { pid: 4188, cmd: "pytest -q --looponfail", elapsed_seconds: 95, is_running: true },
    ],
    get_group_policy: { group_id: "g1", group_name: "Engineering", fetched_at: null, entry_count: 14, default_model: "claude-sonnet-4" },
    get_cloud_plan: { full_name: "Ada Lovelace" },
    get_model_registry: { registry: { "claude-sonnet-4": {}, "claude-opus-4": {}, "gpt-5": {}, "qwen3-coder": {} }, default: "claude-sonnet-4" },
    search_chat: [
      { history_index: 1, role: "user", run_id: "run-1", snippet: "where is the rate limit logic? feels like we set it twice", match_start: 13, match_end: 23, created_at: now / 1000 - 600 },
    ],
    window_model: { rev: 1 },
  });
  // Set on the target, so the proxy hands back these instead of no-ops.
  Object.assign(client, {
    asExtension: () => ({ rpc: async () => ({ label: "3 waiting", tone: "warning", detail: "" }) }),
  });
  Object.assign(client.calls, {
    completeFiles: async () => ({
      matches: ["src/main.py", "src/server.py", "src/middleware/rate_limit.py", "src/routes/auth.py", "tests/test_rate_limit.py"],
      total: 5,
    }),
  });
  return client;
}

// ── Helpers ─────────────────────────────────────────────────────────

/** Types `text` into the composer under `host`, the way the person
 *  would, so its completion menu opens on its own. */
function typeIntoComposer(host: HTMLElement | null, text: string) {
  const editor = host?.querySelector<HTMLElement>('[role="textbox"]');
  if (!editor) return;
  editor.textContent = text;
  const node = editor.firstChild;
  const range = document.createRange();
  if (node) range.setStart(node, (node.textContent || "").length);
  else range.setStart(editor, 0);
  range.collapse(true);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  editor.dispatchEvent(new Event("input", { bubbles: true }));
  sel?.removeAllRanges();
}

/** Clicks the element `selector` finds under `host` once mounted — to
 *  open a menu that only opens from its own button. */
function useClickOnMount(host: React.RefObject<HTMLElement | null>, selector: string | null) {
  useEffect(() => {
    if (!selector) return;
    const t = setTimeout(() => host.current?.querySelector<HTMLElement>(selector)?.click(), 0);
    return () => clearTimeout(t);
  }, [host, selector]);
}

let windowSeq = 0;

function ComposerSample({
  text = "",
  mode = "chat",
  runPhase = "idle",
  type,
  click,
  modelMenu = false,
  connected = true,
  height = 112,
}: {
  text?: string;
  mode?: ComposerMode;
  runPhase?: RunPhase;
  /** Typed after mount, to open the completion menu. */
  type?: string;
  /** A button to click after mount. */
  click?: string;
  modelMenu?: boolean;
  connected?: boolean;
  height?: number;
}) {
  const client = useMemo(chromeClient, []);
  const windowModel = useMemo(
    () => new WindowModel(client, `gallery-composer-${++windowSeq}`, 0, "web", { composer: { text, attachments: [], mode } }),
    [client, text, mode],
  );
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!type) return;
    const t = setTimeout(() => typeIntoComposer(host.current, type), 0);
    return () => clearTimeout(t);
  }, [type]);
  useClickOnMount(host, click ?? null);
  return (
    <OverlayStage height={height} style={{ display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
      <div ref={host}>
        <Composer
          client={client}
          connected={connected}
          runPhase={runPhase}
          sessionActive={runPhase === "streaming"}
          catalog={CATALOG}
          actions={ACTIONS}
          windowModel={windowModel}
          model={STATUS.model}
          modelMenuSignal={modelMenu ? { n: 1 } : null}
        />
      </div>
    </OverlayStage>
  );
}

function Dock({ backend = snap({ side: "cloud", state: "cloud_ready" }) }: { backend?: BackendSnapshot | null }) {
  return (
    <ComposerDock
      backend={backend}
      projectDir="/work/igni-app"
      onPickProject={NOOP}
      sessionId={CURRENT}
      status={STATUS}
      permissionMode="default"
      onPickMode={NOOP}
      contextActions={{ compact: NOOP, openContext: NOOP, clear: NOOP, fork: NOOP }}
    />
  );
}

/** Opens the control `selector` names under it, once mounted. */
function Opened({ selector, children, minHeight }: { selector: string; children: ReactNode; minHeight?: number }) {
  const host = useRef<HTMLDivElement>(null);
  useClickOnMount(host, selector);
  return (
    <div ref={host} style={{ minHeight, position: "relative" }}>
      {children}
    </div>
  );
}

/**
 * The session menu portals to the body at the pointer. Here its pointer
 * is a slot in the page: the menu is placed over the slot while the slot
 * is in view, and follows it as the gallery scrolls.
 */
function PinnedSessionMenu() {
  const slot = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const scroller: HTMLElement | Window = slot.current?.closest<HTMLElement>(".gallery-root") ?? window;
    const place = () => {
      const r = slot.current?.getBoundingClientRect();
      if (!r) return;
      const visible = r.top >= 60 && r.bottom <= window.innerHeight;
      setAt(visible ? { x: Math.round(r.left + 12), y: Math.round(r.top + 12) } : null);
    };
    place();
    scroller.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
    return () => {
      scroller.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
    };
  }, []);
  return (
    <div ref={slot} style={{ height: 80 }}>
      {at && <SessionMenu x={at.x} y={at.y} busy={false} onCompact={NOOP} onClose={NOOP} />}
    </div>
  );
}

// ── Composite pieces ────────────────────────────────────────────────

function Header({
  status = STATUS,
  waiting = 3,
  search = false,
  files = false,
  terminal = false,
  conn = "connected",
}: {
  status?: StatusUpdate | null;
  waiting?: number;
  search?: boolean;
  files?: boolean;
  terminal?: boolean;
  conn?: "connected" | "replaced";
}) {
  const client = useMemo(chromeClient, []);
  const [open, setOpen] = useState(search);
  return (
    <AppHeader
      conn={conn}
      groupName="igni"
      groupMark={null}
      onToggleSidebar={NOOP}
      sidebarOpen={false}
      canSearch
      searchOpen={open}
      onToggleSearch={() => setOpen((v) => !v)}
      searchBar={
        <ChatSearchBar
          client={client}
          sessionId={CURRENT}
          historyIndexToItemIndex={[]}
          liveItemCount={0}
          onJumpTo={NOOP}
          onOpenSession={NOOP}
          onClose={() => setOpen(false)}
        />
      }
      filesOpen={files}
      onToggleFiles={NOOP}
      terminalOpen={terminal}
      onToggleTerminal={NOOP}
      status={status}
      waiting={waiting}
      onToggleNotifications={NOOP}
      extensions={[VM_EXTENSION]}
      notificationCounts={{ unread: waiting, by_source: { "acme.reviewer": 2 } }}
      onOpenPage={NOOP}
      client={client}
    />
  );
}

/**
 * The header's crumb slot carries an id the open page portals its
 * breadcrumb into, found with `getElementById`. The gallery draws many
 * headers and many pages; the slot's id is taken off here, before any
 * page looks for it, so each page keeps its trail at home.
 */
function NoCrumbSlot({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    for (const slot of box.current?.querySelectorAll("#app-header-crumbs") ?? []) slot.removeAttribute("id");
  }, []);
  return (
    <div ref={box} style={{ display: "contents" }}>
      {children}
    </div>
  );
}

function HeaderStage(props: Parameters<typeof Header>[0]) {
  return (
    <OverlayStage height={62}>
      <div className="shell">
        <div className="main">
          <NoCrumbSlot>
            <Header {...props} />
          </NoCrumbSlot>
        </div>
      </div>
    </OverlayStage>
  );
}

function SidebarSample({ status = STATUS, auth }: { status?: StatusUpdate; auth?: "signed-in" | "signed-out" }) {
  const client = useMemo(chromeClient, []);
  return (
    <Sidebar
      open
      sessions={SESSIONS}
      currentId={CURRENT}
      links={[...BASE_SIDEBAR_LINKS]}
      badges={{ extensions: 2 }}
      onLink={NOOP}
      onNewChat={NOOP}
      onNewChatInFolder={NOOP}
      onPick={NOOP}
      onCompact={NOOP}
      onClose={NOOP}
      status={status}
      client={client}
      auth={auth}
      onLogIn={NOOP}
      onLogOut={NOOP}
      avatar={WORKING}
    />
  );
}

/** The conversation as the window draws it: Virtuoso, the scroll
 *  indicator, and — scrolled away from the end — the button back. */
function Conversation({ items, showScrollButton = false }: { items: ChatItem[]; showScrollButton?: boolean }) {
  const client = useMemo(chromeClient, []);
  const windowModel = useMemo(() => new WindowModel(client, `gallery-conversation-${++windowSeq}`, 0), [client]);
  const scroll = useTranscriptScroll(windowModel, items);
  const shown = showScrollButton ? { ...scroll, stickToBottom: false } : scroll;
  return (
    <>
      <ScrollIndicator element={scroll.scrollEl} />
      <ConversationFrame
        items={items}
        transcript={transcriptOf}
        runPhase="idle"
        processing={false}
        pulsingItemId={null}
        handlers={HANDLERS}
        scroll={shown}
        atBottomNow={() => true}
        groupName="igni"
        groupMark={null}
        status={STATUS}
        onLogin={NOOP}
        onCommand={NOOP}
      />
    </>
  );
}

/** The whole window, assembled from the real pieces. */
function WholeWindow() {
  const client = useMemo(chromeClient, []);
  const windowModel = useMemo(() => new WindowModel(client, `gallery-window-${++windowSeq}`, 0), [client]);
  return (
    <OverlayStage height={780}>
      <div className="shell">
        <SidebarSample />
        <div className="main">
          <NoCrumbSlot>
            <Header />
          </NoCrumbSlot>
          <Conversation items={KITCHEN} />
          <Composer
            client={client}
            connected
            runPhase="idle"
            catalog={CATALOG}
            actions={ACTIONS}
            windowModel={windowModel}
            model={STATUS.model}
            dockSlot={<Dock />}
          />
          <StatusLine pendingUpdate={UPDATE} onShowUpdate={NOOP} />
        </div>
      </div>
    </OverlayStage>
  );
}

const CODE_PILL_TEXT = "why does @code:a1 run twice? see @src/server.py";

// ── The section ─────────────────────────────────────────────────────

export function ChromeSection() {
  const watcherClient = useMemo(chromeClient, []);
  return (
    <GallerySection
      id="chrome"
      title="Chrome"
      lede="The frame around the conversation: the header, the sidebar, the composer and its dock, the status line and the empty chat — first put together as one window, then each piece in its states."
    >
      <GalleryGroup title="The window">
        <GalleryItem
          name="The whole window"
          path="App.tsx (Sidebar · AppHeader · ConversationFrame · Composer · ComposerDock · StatusLine)"
          note="The real pieces assembled the way App lays them out, over the kitchen-sink conversation."
          wide
        >
          <WholeWindow />
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Header">
        <GalleryItem name="AppHeader — signed in, three waiting" path="components/AppHeader.tsx · HeaderStatusChips.tsx" note="The status chips (watcher, an extension's indicator), the search pill, the bell with its count, Files and Terminal." wide>
          <HeaderStage />
        </GalleryItem>
        <GalleryItem name="AppHeader — search open" path="components/AppHeader.tsx · ChatSearchBar.tsx" wide>
          <HeaderStage search />
        </GalleryItem>
        <GalleryItem name="AppHeader — files and terminal open, opened elsewhere" path="components/AppHeader.tsx" wide>
          <HeaderStage files terminal waiting={0} conn="replaced" />
        </GalleryItem>
        <GalleryItem name="WatcherIndicator" path="components/WatcherIndicator.tsx" oldLook note="The header's watcher chip, with two background processes running.">
          <WatcherIndicator client={watcherClient} onOpen={NOOP} />
        </GalleryItem>
        <GalleryItem name="BackendChip — every state" path="components/BackendChip.tsx">
          <div className="gallery-stack">
            {CHIPS.map(([label, s]) => (
              <div className="gallery-row" key={label}>
                <span className="gallery-caption-path" style={{ width: 170 }}>
                  {label}
                </span>
                <BackendChip backend={s} />
              </div>
            ))}
          </div>
        </GalleryItem>
        <GalleryItem name="BackendVersionChip" path="components/StatusBits.tsx" note="Draws only when the desktop shell puts expected_cli, actual_cli and backend_source on the page URL; empty in a browser.">
          <BackendVersionChip />
        </GalleryItem>
        <GalleryItem name="FPSCounter" path="components/FPSCounter.tsx" note="Hidden in the app until Ctrl/Cmd+Alt+Shift+F.">
          <FPSCounter />
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Sidebar">
        <GalleryItem name="Sidebar — chats running, waiting, unread" path="components/Sidebar.tsx · AppSidebar.tsx" note="The cat beside New chat is working; chats are grouped by folder.">
          <OverlayStage height={640}>
            <div className="shell">
              <SidebarSample />
            </div>
          </OverlayStage>
        </GalleryItem>
        <GalleryItem name="Sidebar — signed out" path="components/Sidebar.tsx · AccountChip.tsx" oldLook note="The old look is the Log in chip at its foot.">
          <OverlayStage height={640}>
            <div className="shell">
              <SidebarSample status={SIGNED_OUT} auth="signed-out" />
            </div>
          </OverlayStage>
        </GalleryItem>
        <GalleryItem name="AccountMenu — open" path="components/AccountMenu.tsx" note="Rises out of the sidebar's foot.">
          <OverlayStage height={460}>
            <div className="shell">
              <nav className="sidebar" style={{ justifyContent: "flex-end" }}>
                <Opened selector=".chip">
                  <div className="sidebar-footer">
                    <AccountMenu status={STATUS} client={watcherClient} auth="signed-in" onLogIn={NOOP} onLogOut={NOOP} />
                  </div>
                </Opened>
              </nav>
            </div>
          </OverlayStage>
        </GalleryItem>
        <GalleryItem name="AccountChip — signed in, server away, checking, Log in" path="components/AccountChip.tsx" oldLook note="The old look is the Log in chip.">
          <div className="gallery-stack" style={{ alignItems: "flex-start" }}>
            <AccountChip status={STATUS} name="Ada Lovelace" subtitle="Engineering" onOpenAccount={NOOP} onLogIn={NOOP} />
            <AccountChip status={{ ...STATUS, cloud_connected: false }} name="Ada Lovelace" subtitle="ada@acme.dev" onOpenAccount={NOOP} onLogIn={NOOP} />
            <AccountChip status={{ ...STATUS, cloud_email: "" }} name="" pending onOpenAccount={NOOP} onLogIn={NOOP} />
            <AccountChip status={SIGNED_OUT} name="" onOpenAccount={NOOP} onLogIn={NOOP} />
          </div>
        </GalleryItem>
        <GalleryItem name="SessionMenu" path="components/SessionMenu.tsx" note="The open chat's right-click menu; it portals to the body, so here it is pinned over this box while the box is in view.">
          <PinnedSessionMenu />
        </GalleryItem>
        <GalleryItem name="ProjectChip" path="components/ProjectChip.tsx" note="Not mounted anywhere in the app today; the composer dock's folder menu does its job.">
          <div className="gallery-row">
            <ProjectChip projectDir="/work/igni-app" onPick={NOOP} />
            <ProjectChip projectDir="/home/igni/workspace" onPick={NOOP} readOnly />
            <ProjectChip projectDir="" onPick={NOOP} />
          </div>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Composer">
        <GalleryItem name="Composer — empty" path="components/composer/Composer.tsx · ComposerBar.tsx" oldLook note="The old look is the / and + buttons." wide>
          <ComposerSample />
        </GalleryItem>
        <GalleryItem name="Composer — with text" path="components/composer/Composer.tsx" wide>
          <ComposerSample text="Refactor the rate limiter so the decorator wins over the middleware" />
        </GalleryItem>
        <GalleryItem name="Composer — @file and code pills" path="components/pillEditor/PillEditor.ts · composer/CodePillRegistry.ts" oldLook note="The old look is the pills." wide>
          <ComposerSample text={CODE_PILL_TEXT} />
        </GalleryItem>
        <GalleryItem name="Composer — shell mode" path="components/composer/modeUi.ts" oldLook note="The old look is the mode badge." wide>
          <ComposerSample text="git status --short" mode="shell" />
        </GalleryItem>
        <GalleryItem name="Composer — command mode" path="components/composer/modeUi.ts" oldLook wide>
          <ComposerSample text="compact" mode="command" />
        </GalleryItem>
        <GalleryItem name="Composer — disconnected" path="components/composer/Composer.tsx" wide>
          <ComposerSample connected={false} />
        </GalleryItem>
        <GalleryItem name="Composer — / completion menu" path="components/composer/popups.tsx (CompletionMenuView)" oldLook wide>
          <ComposerSample type="/" height={460} />
        </GalleryItem>
        <GalleryItem name="Composer — @ file menu" path="components/composer/popups.tsx (CompletionMenuView)" oldLook wide>
          <ComposerSample type="look at @src" height={340} />
        </GalleryItem>
        <GalleryItem name="Composer — tools menu (the / button)" path="components/composer/popups.tsx (ToolsMenu)" oldLook wide>
          <ComposerSample click=".composer-bar .slash-btn" height={460} />
        </GalleryItem>
        <GalleryItem name="Composer — model menu" path="components/composer/popups.tsx (ModelMenu)" oldLook wide>
          <ComposerSample modelMenu height={300} />
        </GalleryItem>
        <GalleryItem name="Composer — Stop while running" path="components/composer/ComposerBar.tsx" wide>
          <ComposerSample runPhase="streaming" />
        </GalleryItem>
        <GalleryItem name="UploadChips" path="components/composer/UploadChips.tsx" oldLook note="Files still uploading, above the editor.">
          <div className="composer">
            <UploadChips uploads={[{ key: "u1", name: "Q3-report.pdf" }, { key: "u2", name: "shot-harbour.png" }]} />
          </div>
        </GalleryItem>
        <GalleryItem name="Queued message" path="components/chatItems/UserMessage.tsx" note="The composer keeps no queue of its own: a message sent during a run joins the transcript, marked queued (Conversation → UserMessage — queued).">
          {null}
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Composer dock and status line">
        <GalleryItem name="ComposerDock" path="components/ComposerDock.tsx" note="Where igni runs, the folder, the mode, and the session readout." wide>
          <Dock />
        </GalleryItem>
        <GalleryItem name="SessionContext — open" path="components/StatusBits.tsx" note="The bottom-right session and context popover.">
          <Opened selector=".session-ctx" minHeight={320}>
            <div style={{ display: "flex", justifyContent: "flex-end", paddingTop: 280 }}>
              <SessionContext
                sessionId={CURRENT}
                tokens={STATUS.context_tokens}
                max={STATUS.max_context}
                pct={31}
                actions={{ compact: NOOP, openContext: NOOP, clear: NOOP, fork: NOOP }}
              />
            </div>
          </Opened>
        </GalleryItem>
        <GalleryItem name="SessionContext — 75% and 95% full" path="components/StatusBits.tsx">
          <div className="gallery-row">
            <SessionContext sessionId="a1f9c2e4aa" tokens={150_000} max={200_000} pct={75} />
            <SessionContext sessionId="c4d8e0a1bb" tokens={190_000} max={200_000} pct={95} />
          </div>
        </GalleryItem>
        <GalleryItem name="StatusLine — update waiting" path="components/StatusLine.tsx" oldLook note="The old look is the update pill.">
          <StatusLine pendingUpdate={UPDATE} onShowUpdate={NOOP} />
        </GalleryItem>
        <GalleryItem name="BackendSwitch — this computer, cloud with a run here" path="components/BackendSwitch.tsx">
          <div className="dropdown account-menu" style={{ position: "static", width: 280 }}>
            <BackendSwitch backend={snap({})} />
            <BackendSwitch backend={snap({ side: "cloud", state: "cloud_ready", local_activity: { runs: 1, approvals: 0 } })} />
          </div>
        </GalleryItem>
        <GalleryItem name="The dock's switch, opened" path="components/ComposerDock.tsx · BackendSwitch.tsx">
          <SwitchControl />
        </GalleryItem>
        <GalleryItem name="BackendChip — what each state means" path="components/BackendChip.tsx">
          <div className="gallery-stack">
            {CHIP_STATES.map(([label, meaning, s]) => (
              <div className="gallery-row" key={label}>
                <BackendChip backend={s} />
                <span style={{ color: "var(--fg-muted)", fontSize: "var(--text-sm)" }}>{meaning}</span>
              </div>
            ))}
          </div>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Empty chat and the conversation frame">
        <GalleryItem name="WelcomeScreen" path="components/WelcomeScreen.tsx" oldLook note="The old look is the welcome cards." wide>
          <OverlayStage height={520}>
            <div className="shell">
              <div className="main">
                <WelcomeScreen groupName="igni" groupMark={null} status={STATUS} onLogin={NOOP} onCommand={NOOP} />
              </div>
            </div>
          </OverlayStage>
        </GalleryItem>
        <GalleryItem name="WelcomeScreen — first run, no model" path="components/WelcomeScreen.tsx · FirstRunSetup.tsx" oldLook wide>
          <OverlayStage height={640}>
            <div className="shell">
              <div className="main">
                <WelcomeScreen groupName="igni" groupMark={null} status={NO_MODEL} onLogin={NOOP} onCommand={NOOP} />
              </div>
            </div>
          </OverlayStage>
        </GalleryItem>
        <GalleryItem name="FirstRunSetup — already signed in" path="components/FirstRunSetup.tsx">
          <FirstRunSetup onLogin={NOOP} signedInAs="ada@acme.dev" />
        </GalleryItem>
        <GalleryItem name="ConversationList — scrolled away, with the button back" path="components/ConversationList.tsx · ScrollIndicator.tsx" oldLook note="The old look is the scroll-to-bottom button." wide>
          <OverlayStage height={460}>
            <div className="shell">
              <div className="main">
                <Conversation items={KITCHEN} showScrollButton />
              </div>
            </div>
          </OverlayStage>
        </GalleryItem>
      </GalleryGroup>
    </GallerySection>
  );
}
