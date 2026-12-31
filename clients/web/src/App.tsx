import { useMemo, useRef } from "react";
import { AttachmentContext } from "./chat/attachmentContext";
import { WORK_PANELS, workInView } from "./clientState";
import { SidebarLayout } from "./chat/sidebarLayout";
import { useChatController } from "./chat/useChatController";
import { useChatSearch } from "./chat/useChatSearch";
import { useCommands } from "./chat/useCommands";
import { useHitl } from "./chat/useHitl";
import { useObserver } from "./chat/useObserver";
import { useRunPhase, useSessionActive } from "./chat/useRunPhase";
import { useSessionBinding } from "./chat/useSessionBinding";
import { useSessionStates } from "./chat/sessionStates";
import { useScheduledRunIndex } from "./chat/scheduledRunIndex";
import { useAskNotices } from "./chat/askNotices";
import { useRunApprovalNotices } from "./chat/runApprovalNotices";
import { useBotAvatarLook } from "./chat/botAvatarLook";
import { useChatPorts, useSessionStartup, useShellHandlers } from "./chat/useShellCollaborators";
import { useShellStatus, useStatusPoll } from "./chat/useShellStatus";
import { useStampCancelledReply, useTranscriptState } from "./chat/useTranscriptState";
import { useTranscriptScroll } from "./chat/useTranscriptScroll";
import { useVisiblePages } from "./chat/windowNavigator";
import { useWindowPlace } from "./chat/useWindowPlace";
import { useWindowServices } from "./chat/windowServices";
import { BackendStateContext } from "./cloud/backendContext";
import { useBackendState } from "./cloud/useBackendState";
import { useLocalActivity } from "./cloud/useLocalActivity";
import { ExtensionNamesContext } from "./extensions/extensionNames";
import { useDocumentTheme } from "./extensions/useDocumentTheme";
import { useExtensions } from "./extensions/useExtensions";
import { useExtensionTraffic } from "./extensions/useExtensionTraffic";
import { useNotificationCounts } from "./notifications/model";
import { useUpdateCheck } from "./update/useUpdateCheck";
import { useWorkspaceTrust } from "./workspaceTrust/model";
import { useGroupBranding } from "./lib/useGroupBranding";
import { useClientTelemetry } from "./telemetry/useClientTelemetry";
import { useHostBindings } from "./lib/useHostBindings";
import {
  isMobileApp,
  useAskArrivals,
  usePhoneLayout,
  useSplitLayout,
  useSplitPane,
  useChatsSwipe,
  useNativeBack,
  useKeyboardInset,
  useStaleRunSettles,
  useKeyboardDismiss,
  useStatusWidgets,
  PhoneTabBar,
  PhoneSettingsSheet,
  phoneLinkIcon,
  phoneLinkLabel,
  useDockedExtension,
  type PhoneTab,
  type WorkTab,
} from "./mobile";
import { AppComposer } from "./components/AppComposer";
import { AppHeader } from "./components/AppHeader";
import { AppOverlays } from "./components/AppOverlays";
import { AppPages } from "./components/AppPages";
import { AppSidebar } from "./components/AppSidebar";
import { BackendBanner } from "./components/BackendBanner";
import { ChatCat } from "./components/ChatCat";
import { ChatSearchBar } from "./components/ChatSearchBar";
import { useCatShown } from "./components/catSetting";
import { ConversationFrame } from "./components/ConversationFrame";
import { SideDock } from "./components/SideDock";
import { useTerminalToggle } from "./components/terminal/useTerminalToggle";
import { terminalWorkspaceHooks } from "./components/terminal/terminalWorkspaces";
import { useTerminals } from "./components/terminal/useTerminals";
import { useFilesSession } from "./components/pages/files/useFilesSession";
import { FileViewerContext } from "./components/pages/files/viewerContext";
import { FPSCounterOverlay } from "./components/FPSCounter";
import { ScrollIndicator } from "./components/ScrollIndicator";
import { SignedOutApp } from "./components/SignedOutApp";
import { StatusLine } from "./components/StatusLine";
import { WakingOverlay } from "./components/WakingOverlay";

/**
 * The window: it builds the collaborators that live as long as it does,
 * hands them to one hook per concern, and lays the result out. The run,
 * the commands, the session, the status and the observer each live in
 * ``chat/``; nothing here keeps a copy of their state.
 */
export default function App() {
  const services = useWindowServices();
  const { client, windowModel, notifier, telemetry } = services.core;
  const { chatItems, historyLoader, workflows, opening } = services.chat;
  const { statusSource, navigator, layout, composerRef } = services.shell;

  const transcript = useTranscriptState(chatItems);
  const { items, historyIndexToItemIndex, view } = transcript;
  const run = useRunPhase(client);
  useStampCancelledReply(run.runPhase, view);
  const hitl = useHitl(client, run.controls);
  const commands = useCommands(client);
  const shellStatus = useShellStatus(statusSource, windowModel);
  const { status, sessions, auth, refreshStatus } = shellStatus;
  const { panel, route, sidebar, sessionId, projectDir, dialog } = useWindowPlace(windowModel);
  const updateCheck = useUpdateCheck(client, windowModel, notifier);
  // Followed rather than read once, so an extension frame is told when
  // the document's theme changes.
  const frameTheme = useDocumentTheme();
  const phone = usePhoneLayout();
  const [catShown] = useCatShown();
  // igni mobile wide (the open Duo, an iPad): the chat beside its work.
  const split = useSplitLayout();
  // The chat column, which slides aside to show the chats on a phone.
  const mainRef = useRef<HTMLElement>(null);

  const { openModelMenu, loadCatalog } = commands;
  const { pushRouter, shell } = useChatPorts(services, transcript, shellStatus, openModelMenu);
  const controller = useChatController({
    client,
    windowModel,
    view,
    hitl: hitl.requests,
    run: run.controls,
    historyLoader,
    workflows,
    notifier,
    pushRouter,
    shell,
  });
  useObserver(client, controller.mirror);

  const startup = useSessionStartup(services, shellStatus, loadCatalog, updateCheck.checkNow);
  const { conn, sessionBound } = useSessionBinding({
    client,
    windowModel,
    sessions: controller.sessions,
    opening,
    onBound: startup.run,
  });
  const connected = conn === "connected";
  // The desktop's cloud switch (null elsewhere). A cloud igni that needs
  // its person to sign in again takes no message until they have.
  const backend = useBackendState();
  const composerReady = connected && sessionBound && backend?.state !== "cloud_needs_sign_in";
  useLocalActivity(sessionId, run.processing, hitl.pending?.length ?? 0);
  // Which chats are working, waiting or unread — the sidebar's marks.
  const sessionStates = useSessionStates(client, connected, sessionId);
  // Stop and Escape follow every run the backend says the chat has going.
  const sessionActive = useSessionActive(run.controls, sessionStates, sessionId);
  // igni mobile: a run a restarted backend lost stops showing as working.
  useStaleRunSettles(client, connected, sessionId, run.controls, isMobileApp());
  const avatarLook = useBotAvatarLook(run.runPhase, sessionStates, sessionId);
  // Scheduled runs: how each ended, and a "Needs you" when one pauses.
  const runIndex = useScheduledRunIndex(client, connected, sessions);
  useRunApprovalNotices(notifier, sessions, sessionStates, sessionId);
  // The phone is told by its pushes, and signs there.
  useAskNotices(notifier, isMobileApp() ? null : hitl.pending);

  const { groupName, groupMark } = useGroupBranding(status?.theme);
  // The organisation's own collector, when its managed settings name one:
  // the backend says so in its status, and exports what the window sends.
  useClientTelemetry(telemetry, status?.telemetry);

  // The Files viewer's open tabs, active file and per-file scroll — the
  // shown chat's workspace, held here, above the dock, so closing it
  // keeps them; each chat has its own.
  const filesSession = useFilesSession(windowModel);
  // A step over the chat can keep the files in view beside it
  // (`WindowModel.keepWorkBeside`).
  const work = workInView(panel);
  const filesOpen = work === "files";
  // The terminal opens beside the files, so it is not a panel. Its
  // shells are each chat's: hiding the dock or showing another chat
  // leaves them running, and the tab shown is the chat's workspace's.
  const { terminalOpen, toggleTerminal, closeTerminal } = useTerminalToggle();
  const terminals = useTerminals(client, connected, sessionId, terminalWorkspaceHooks(windowModel));

  // Opening a file in the read-only viewer from a chat pill, wherever it
  // is. It docks the Files split open at that file, over whichever
  // backend is live — the local project or a cloud VM's.
  const fileViewer = useMemo(
    () => ({
      open: (path: string) => {
        // igni mobile on a phone's screen reads it on a page over the
        // chat (`PhoneArtifact`); split, it opens in the Files pane beside.
        if (phone && !split) {
          windowModel.write("preview", { path });
          return;
        }
        filesSession.open(path);
        windowModel.write("panel", { kind: "files" });
      },
    }),
    [windowModel, filesSession.open, phone, split],
  );

  // What a message's attachments need from the window: the project the
  // chat is about (to tell an upload from a reference) and the client
  // (to read an image's bytes).
  const attachmentPlace = useMemo(() => ({ projectDir, client }), [projectDir, client]);

  // The floor's notifications per extension; the backend pushes
  // ``notifications_changed`` and this only listens.
  const [notificationCounts, setNotificationCounts] = useNotificationCounts(client, connected);
  // igni mobile reads its asks again as soon as one arrives (SRV-5).
  useAskArrivals(client, notificationCounts, isMobileApp());
  const { contributions, extensions, setExtensions, extensionNames } = useExtensions(
    client,
    connected,
    windowModel,
  );
  // "Trust this folder?" while the folder's decision is ``ask``.
  useWorkspaceTrust(client, connected, projectDir, windowModel, dialog, sessionId);
  // Events and host-model signals for installed extensions.
  const extensionTraffic = useExtensionTraffic(client, connected);
  useStatusPoll(refreshStatus, connected);

  const { pages, page } = useVisiblePages(route, contributions.pages);
  // igni mobile: the open extension's tab beside Chat. Nothing elsewhere.
  const dock = useDockedExtension({ pages, ownerOf: (kind) => contributions.pages.ownerOf(kind) });
  // igni mobile: while the chat or another tab shows, the docked
  // extension's page stays drawn, hidden and out of reach (`parked`), so
  // its tab goes back to it as it was, at once, rather than loading it
  // again from nothing. Nothing on the desktop or the web: `dock` is null.
  const parkedRoute = !page && dock?.docked && !dock.showing ? dock.docked.route : null;
  const drawnPage = page ?? parkedRoute?.[parkedRoute.length - 1] ?? null;
  const drawnTrail = page ? pages : (parkedRoute ?? []);

  // Where the transcript is scrolled (``ui.scroll``), and finding in it.
  const scroll = useTranscriptScroll(windowModel, items);
  const search = useChatSearch(windowModel, items, scroll.virtuosoRef, panel);

  const pageData = {
    extensions,
    setExtensions,
    skills: commands.skills,
    maxContext: status?.max_context ?? 0,
  };
  const handlers = useShellHandlers(services, view, controller, refreshStatus, pageData);
  const { actions, switcher, pageServices } = handlers;
  // The iOS app's widgets: what needs the person, what is running and what
  // is done; a tap on one opens its chat or page. Nothing elsewhere.
  useStatusWidgets({
    client,
    connected,
    chats: sessions,
    states: sessionStates,
    runs: runIndex,
    openChat: actions.openChat,
    openPage: navigator.openPage,
    approvals: { sessionId, pending: hitl.pending, resolve: controller.resolveHitl },
  });

  useHostBindings({
    windowModel,
    newChat: actions.newChat,
    updateCheck,
    page,
    signedIn: auth === "signed-in",
    projectDir,
    org: status?.cloud_org || "",
  });

  // On a phone a page or a new chat picked from the chats closes them, as
  // a chat picked does; otherwise it would open behind them.
  const closingChats =
    <A extends unknown[]>(act: (...args: A) => void) =>
    (...args: A): void => {
      act(...args);
      if (phone) layout.close();
    };
  // The phone tab bar's tab: the sheet that is open, else the chat, the
  // list of chats under it included.
  const phoneTab: PhoneTab =
    work === "notifications" ? "inbox" : filesOpen ? "files" : terminalOpen ? "terminal" : "chat";
  // The tab bar's Files, Terminal and Inbox: each closes the other two.
  // Split, they switch the right half and leave the chat's list as it is.
  const openWork = (tab: WorkTab): void => {
    if (!split) layout.close();
    // A file read over the chat stays with the chat's tab.
    windowModel.write("preview", null);
    if (tab !== "terminal") closeTerminal();
    if (tab === "files") windowModel.openPanel("files");
    else if (tab === "inbox") windowModel.openPanel("notifications");
    else {
      windowModel.closePanel();
      if (!terminalOpen) toggleTerminal();
    }
  };
  useSplitPane({
    split,
    tab: phoneTab,
    open: openWork,
    close: () => {
      windowModel.closePanel();
      closeTerminal();
    },
    overlay: panel !== null && !WORK_PANELS.has(panel.kind),
    beside: (on) => windowModel.keepWorkBeside(on),
  });
  useChatsSwipe({ enabled: phone, open: sidebar.open, setOpen: layout.setOpen, mainRef });
  // The keyboard lifts what it would cover in every layout of igni mobile,
  // the open Duo and iPads included, not only the phone's.
  useKeyboardInset(isMobileApp());
  // A tap off the controls or a pull down the chat puts the keyboard away.
  useKeyboardDismiss(isMobileApp());
  // Android's back: what is open, topmost first; then out of the app.
  useNativeBack([
    { open: dialog !== null, close: () => dialog && windowModel.answerDialog(dialog.id, null) },
    { open: panel !== null, close: () => windowModel.closePanel() },
    { open: terminalOpen, close: closeTerminal },
    { open: sidebar.open && !SidebarLayout.opensAt(window.innerWidth), close: layout.close },
    { open: page !== null && page !== undefined, close: () => navigator.closePages() },
  ]);

  // ── Render ────────────────────────────────────────────────────────
  if (auth === "signed-out") {
    return (
      <SignedOutApp
        client={client}
        panel={panel}
        onSignIn={actions.openLogin}
        onClosePanel={() => windowModel.closePanel()}
        onSignedIn={refreshStatus}
        onFailed={actions.wallLoginFailed}
      />
    );
  }

  return (
    <ExtensionNamesContext.Provider value={extensionNames}>
    <BackendStateContext.Provider value={backend}>
    <FileViewerContext.Provider value={fileViewer}>
    <AttachmentContext.Provider value={attachmentPlace}>
    <div className={`shell${sidebar.open ? " shell--sidebar-open" : ""}`} style={SidebarLayout.styleFor(sidebar)}>
      {/* Live FPS overlay, hidden by default: Ctrl/Cmd+Alt+Shift+F. */}
      <FPSCounterOverlay />
      <AppSidebar
        sidebar={sidebar}
        layout={layout}
        sessions={sessions}
        states={sessionStates}
        runs={runIndex}
        currentId={sessionId}
        contributions={contributions}
        notificationCounts={notificationCounts}
        activeKind={page?.kind}
        onOpenPage={closingChats(navigator.openPage)}
        onNewChat={closingChats(actions.newChat)}
        onNewChatInFolder={closingChats(actions.newChatIn)}
        onPickSession={actions.pickSession}
        onCompact={actions.compact}
        busy={run.processing}
        status={status}
        client={client}
        auth={auth}
        onLogIn={actions.openLogin}
        onLogOut={actions.logOut}
      />

      {/* The window's one <main>: without it nothing on the page was in a
          landmark but the sidebar (axe: landmark-one-main, region). R683. */}
      <main ref={mainRef} className={`main${page ? " main--paged" : ""}`}>
        <AppHeader
          conn={conn}
          avatar={avatarLook}
          groupName={groupName}
          groupMark={groupMark}
          onToggleSidebar={layout.toggle}
          sidebarOpen={sidebar.open}
          canSearch={items.length > 0 && !page}
          searchOpen={search.searchOpen}
          onToggleSearch={search.toggleSearch}
          searchBar={
            search.searchOpen && sessionId && items.length > 0 ? (
              <ChatSearchBar
                client={client}
                sessionId={sessionId}
                historyIndexToItemIndex={historyIndexToItemIndex}
                liveItemCount={items.length}
                onJumpTo={search.onSearchJump}
                onOpenSession={actions.pickSession}
                onClose={() => windowModel.closePanel()}
              />
            ) : null
          }
          filesOpen={filesOpen}
          onToggleFiles={() => windowModel.togglePanel("files")}
          terminalOpen={terminalOpen}
          onToggleTerminal={toggleTerminal}
          status={status}
          waiting={notificationCounts.unread}
          notificationsOpen={work === "notifications"}
          onToggleNotifications={() => windowModel.togglePanel("notifications")}
          extensions={extensions}
          notificationCounts={notificationCounts}
          onOpenPage={navigator.openPage}
          client={client}
        />

        {/* The scroll indicator stands in for the hidden native
            scrollbar, outside ``.conversation`` so the header blur does
            not cover it. */}
        <ScrollIndicator element={scroll.scrollEl} />
        <ConversationFrame
          items={items}
          transcript={view.transcript}
          runPhase={run.runPhase}
          processing={run.processing}
          pulsingItemId={search.pulsingItemId}
          handlers={controller.handlers}
          scroll={scroll}
          atBottomNow={() => windowModel.get("scroll").at_bottom}
          awaitingApproval={(hitl.pending?.length ?? 0) > 0}
          groupName={groupName}
          groupMark={groupMark}
          status={status}
          onLogin={actions.openLogin}
          onCommand={actions.runCommand}
        />

        {drawnPage && (
          <AppPages
            page={drawnPage}
            parked={page ? undefined : true}
            // Under the phone's names (phoneLinkLabel): a route saved as
            // "Artifacts" before reads as DocChain, as its tile does.
            trail={drawnTrail.map((p) => ({ ...p, label: phoneLinkLabel(p) }))}
            onCrumb={(index) => navigator.toCrumb(pages, index)}
            onBack={() => navigator.back(pages)}
            registry={contributions.pages}
            homeWindow={windowModel.clientId}
            theme={frameTheme}
            signals={extensionTraffic.signals}
            services={pageServices}
            onRoute={navigator.navigate}
          />
        )}

        {/* Waking the VM dims the chat but keeps the composer: the
            gateway buffers what is typed meanwhile. */}
        <WakingOverlay backend={backend} />
        <BackendBanner backend={backend} />
        <AppComposer
          composerRef={composerRef}
          client={client}
          windowModel={windowModel}
          ready={composerReady}
          brandName={groupName}
          status={status}
          run={run}
          sessionActive={sessionActive}
          commands={commands}
          contributions={contributions}
          hitl={hitl}
          onResolveHitl={controller.resolveHitl}
          actions={actions}
          switcher={switcher}
          backend={backend}
          projectDir={projectDir}
          onPickProject={() => void actions.pickProject()}
          sessionId={sessionId}
          onSend={scroll.scrollToBottom}
        />
        {/* On a phone the cat is the header's (PhoneCat), with the opening. */}
        {!phone && catShown && <ChatCat look={avatarLook} />}
        <StatusLine pendingUpdate={updateCheck.pendingUpdate} onShowUpdate={updateCheck.showUpdate} />
      </main>

      {/* The read-only Files viewer and the terminal, docked as a split
          to the right of the chat rather than over it. Toggled by the
          header's folder and terminal buttons; a chat pill opens the
          files at a file. */}
      {(filesOpen || terminalOpen) && (
        <SideDock
          client={client}
          connected={connected}
          filesSession={filesSession}
          terminals={terminals}
          filesOpen={filesOpen}
          terminalOpen={terminalOpen}
          onCloseFiles={() => windowModel.closePanel()}
          onCloseTerminal={closeTerminal}
          projectDir={projectDir}
        />
      )}

      {phone && (
        <PhoneTabBar
          active={phoneTab}
          unread={notificationCounts.unread}
          split={split}
          onChat={() => {
            windowModel.write("preview", null);
            windowModel.closePanel();
            closeTerminal();
            layout.close();
            // Switching to the chat, not closing the extension: its tab stays.
            dock?.keep();
            navigator.closePages();
          }}
          extension={
            dock?.docked && {
              kind: dock.docked.kind,
              label: dock.docked.label,
              icon: phoneLinkIcon({ ...dock.docked, icon: contributions.iconOf(dock.docked.kind) }),
              active: dock.showing && phoneTab === "chat",
              onOpen: () => {
                const docked = dock.docked;
                windowModel.write("preview", null);
                windowModel.closePanel();
                closeTerminal();
                layout.close();
                if (docked && !dock.showing) navigator.navigate(docked.route);
              },
            }
          }
          onFiles={() => openWork("files")}
          onTerminal={() => openWork("terminal")}
          onInbox={() => openWork("inbox")}
        />
      )}
      {phone && <PhoneSettingsSheet />}

      <AppOverlays
        client={client}
        windowModel={windowModel}
        notifier={notifier}
        contributions={contributions}
        extensions={extensions}
        projectDir={projectDir}
        chats={sessions}
        chatStates={sessionStates}
        currentChat={sessionId}
        approvals={hitl.pending}
        pendingUpdate={updateCheck.pendingUpdate}
        onOpen={navigator.openPage}
        onOpenChat={actions.openChat}
        onShowUpdate={updateCheck.showUpdate}
        onPickFolder={actions.attachFolder}
        onCountsChanged={setNotificationCounts}
        onSignedIn={actions.signedIn}
        onLoginFailed={actions.loginFailed}
      />
    </div>
    </AttachmentContext.Provider>
    </FileViewerContext.Provider>
    </BackendStateContext.Provider>
    </ExtensionNamesContext.Provider>
  );
}
