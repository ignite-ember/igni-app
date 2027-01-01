/**
 * Every piece of state a view holds of its own, and why it is not the
 * window's model.
 *
 * `docs/HOST_OBJECT_MODEL.md`, *The UI is part of the model*: what a
 * window shows — its page, the panel over its chat, its sidebar, the
 * preview, the selection, the composer, toasts, the dialog, where its
 * transcript is, focus, the session it shows — is the window model's
 * (`clientState.ts`), which the host owns and extensions read and write.
 * A view binds to it; it does not keep a copy.
 *
 * `viewState.test.ts` holds that structurally. It finds every
 * `useState` and `useReducer` under `src/` and fails unless each is
 * listed here, in its file, under one of the {@link CATEGORIES} — a
 * closed set, none of which is something the model describes. A
 * listing with nothing behind it fails too, so this file is always
 * exactly what the views hold. And a state named like one of the
 * model's fields ({@link MODEL_NAMES}) fails unless {@link BECAUSE}
 * says, in a sentence, why it is not that.
 *
 * Adding state to a view means adding it here, under a category whose
 * reason is true of it — which is the moment to ask whether it is
 * really the model's.
 */

/** Why a view may hold a piece of state itself. */
export const CATEGORIES = {
  data:
    "A copy of something the host keeps — the transcript, the status, the sessions, a " +
    "page's rows — held to render it. The host model has it as a member (chat.messages, " +
    "chat.status, sessions.list, plugins.installed, …), and every change to it is a " +
    "write through an RPC or a run, which is signalled.",
  pending:
    "An operation in flight, or what the last attempt left: busy, loading, an error, an " +
    "upload not yet landed, a module still loading. It ends with the operation.",
  field:
    "Text or a choice being entered into a form before it is submitted; submitting it is " +
    "the write (an RPC, a model write, a dialog's answer). The composer is not a field: " +
    "its draft is ui.composer.",
  menu:
    "A menu, popover or inline confirmation open under the pointer — part of the gesture " +
    "that opened it, gone when the pointer moves on or the choice is made.",
  hover: "The pointer over something, or something being dragged over it.",
  animation:
    "A visual with a timer: a pulse, a closing animation, a 'copied' tick, a countdown, " +
    "a clock.",
  measure:
    "A DOM handle or a measurement — an element, its size, an overflow, a caret position, " +
    "the document's theme as it is.",
  disclosure:
    "Whether one block inside the transcript or a page shows its detail — a tool card's " +
    "output, a collapsed section, a card's tab. Presentational, per block, like hover.",
  device:
    "A preference of this device rather than of the window, kept in the browser's " +
    "storage: the light/dark toggle, the FPS overlay.",
  page:
    "A page's own working state below ui.route: the sub-view it shows (a plugin within " +
    "Plugins), its tab, its filter. The route names the page; " +
    "these levels are the page's. Known remainder: carrying them in the route's params " +
    "makes them the model's, and this category shrinks as pages move.",
} as const;

export type Category = keyof typeof CATEGORIES;

/** Folders not scanned, and why. */
export const EXCLUDED: Record<string, string> = {
  "dev/":
    "Development demos (`?demo=`), each a fixture with canned state for one component; " +
    "not igni's UI.",
};

/**
 * Names that say "the window model": a view state called one of these
 * is presumed to be the model's and fails unless {@link BECAUSE} says
 * otherwise.
 */
export const MODEL_NAMES =
  /^(route|pages?|panel|sidebar\w*|preview\w*|selection|highlight\w*|composer\w*|toasts?|dialog|scroll\w*|stickToBottom|focus|focused|session|sessionId|searchOpen|projectDir|draft|attachments|mode|workspace|openFiles|tabs|activePath)$/i;

/** Why a state named like the model's is not the model's, by file. */
export const BECAUSE: Record<string, Record<string, string>> = {
  "chat/useTranscriptScroll.ts": {
    scrollEl: "The scroller element, for the indicator to measure — where it is scrolled is ui.scroll.",
  },
  "components/ConversationList.tsx": {
    scrollerEl: "The transcript's scroller element, to see whether a running workflow shows in it; a DOM handle, not where it is scrolled.",
  },
  "components/page/FadeScroll.tsx": {
    scrollEl: "The page's scroller element, for the thumb to measure; it is a DOM handle, not where the page is scrolled.",
  },
  "components/chatItems/useMessageEditor.ts": {
    draft: "The text of a sent message being edited in place, before it is resent.",
  },
  "components/panels/ExtensionsPanel.tsx": {
    draft: "An extension's settings as edited, before they are saved.",
  },
  "components/panels/schedule/TaskEditor.tsx": {
    draft: "A scheduled task as entered in its form, before it is created or saved.",
  },
  "components/SecretsPicker.tsx": {
    mode: "Which of All / Only these / None the picker shows while names are ticked: not a permission mode.",
  },
};

/** Every view state, by file and category. */
export const VIEW_STATE: Record<string, Partial<Record<Category, string[]>>> = {
  // Whether the screen is wide enough to split (the open iPhone Duo, an
  // iPad): the window as it is, not a choice.
  "mobile/phoneLayout.ts": {
    measure: ["split"],
  },
  // The chat whose rows have all been measured, by its first row: how much
  // of it the phone goes on drawing beyond the screen.
  "mobile/rowsAhead.ts": {
    measure: ["measured"],
  },
  // The open extension's tab in the tab bar: the route its page was last
  // on, kept while the chat shows so the tab goes back there. Derived from
  // ui.route as it was; known remainder: it does not outlive a reload.
  "mobile/dock.ts": {
    page: ["docked"],
  },
  // On igni mobile, an extension's page kept out of sight until it is in
  // igni's colours: the page loading, gone once it has its greeting.
  "extensions/ExtensionFrame.tsx": {
    pending: ["asleep"],
  },
  // A closed extension's tab shrinking out of the tab bar.
  "mobile/PhoneTabBar.tsx": {
    animation: ["leaving"],
  },
  // The section links' More sheet, open under the finger that opened it,
  // and its slide in.
  "mobile/sidebarLinks.tsx": {
    menu: ["sheet"],
    animation: ["shown"],
  },
  "chat/useCommands.ts": {
    data: ["skills", "backendCommands"],
    menu: ["modelMenuSignal"],
  },
  "chat/useShellStatus.ts": {
    data: ["backendStatus", "account", "sessions"],
  },
  "chat/useHitl.ts": {
    data: ["pending"],
  },
  "chat/useModePolicy.ts": {
    data: ["state"],
    pending: ["refusal"],
  },
  "chat/useSessionBinding.ts": {
    data: ["conn", "sessionBound"],
  },
  "chat/useTranscriptState.ts": {
    data: ["items", "historyIndexToItemIndex"],
  },
  "chat/followOutput.ts": {
    measure: ["agreed"],
  },
  "chat/useChatSearch.ts": {
    animation: ["pulsingItemId"],
  },
  "chat/useRunPhase.ts": {
    data: ["runPhase"],
  },
  "chat/useTranscriptScroll.ts": {
    measure: ["scrollEl"],
  },
  "components/AccountMenu.tsx": {
    menu: ["accountMenu"],
    data: ["cloudName"],
  },
  "components/PageShell.tsx": {
    measure: ["crumbSlot", "titleSlot"],
  },
  "components/Sidebar.tsx": {
    disclosure: ["collapsed", "expandedRuns"],
    menu: ["sessionMenu"],
  },
  "components/ComposerDock.tsx": {
    menu: ["open"],
  },
  "components/composer/ComposerBar.tsx": {
    menu: ["open"],
  },
  "cloud/useBackendState.ts": {
    data: ["snapshot"],
  },
  "cloud/useConnectionGeneration.ts": {
    data: ["generation"],
  },
  "components/BackendSwitch.tsx": {
    pending: ["busy", "error"],
  },
  "components/CloudSpaces.tsx": {
    // Which form the picker shows in place of its list.
    menu: ["form"],
    pending: ["busy", "error"],
  },
  "components/BackendBanner.tsx": {
    pending: ["busy", "error"],
  },
  "components/WakingOverlay.tsx": {
    animation: ["shown"],
  },
  "extensions/useExtensions.ts": {
    data: ["extensions"],
  },
  "update/useUpdateCheck.ts": {
    data: ["pendingUpdate"],
  },
  "components/ConversationList.tsx": {
    measure: ["scrollerEl", "hiddenRuns"],
  },
  "components/CopyButton.tsx": {
    animation: ["copied"],
  },
  "components/markdown/CodeBlock.tsx": {
    disclosure: ["collapsed"],
    measure: ["overflowing"],
  },
  "components/chatItems/UserCodePill.tsx": {
    disclosure: ["open"],
  },
  "components/chatItems/ActivityGroupView.tsx": {
    animation: ["now", "flash"],
    hover: ["tip"],
    measure: ["width"],
    disclosure: ["open"],
  },
  "components/chatItems/ToolCardView.tsx": {
    disclosure: ["open"],
  },
  "components/chatItems/TranscriptCards.tsx": {
    disclosure: ["compactOpen", "loopOpen", "rawOpen", "shellOpen", "thinkingOpen"],
  },
  "components/chatItems/UserMessage.tsx": {
    menu: ["confirmingDelete"],
  },
  "components/chatItems/useMessageEditor.ts": {
    field: ["editing", "draft"],
  },
  "components/ChatSearchBar.tsx": {
    field: ["query"],
    data: ["matches", "globalMatches"],
    page: ["activeIdx", "scope"],
    pending: ["pending"],
  },
  "components/composer/ModeChip.tsx": {
    menu: ["open"],
  },
  "components/composer/useAttachments.ts": {
    pending: ["uploads"],
    hover: ["dragHot"],
  },
  "components/composer/useCompletionMenu.ts": {
    menu: ["menu"],
  },
  "components/composer/useComposerController.ts": {
    data: ["history"],
  },
  "components/composer/useComposerPopup.ts": {
    menu: ["popup"],
  },
  "components/composer/MicButton.tsx": {
    menu: ["open"],
  },
  "components/composer/useDictation.ts": {
    data: ["port", "offered"],
    pending: ["phase", "language"],
    device: ["choice"],
  },
  "components/FPSCounter.tsx": {
    measure: ["fps"],
    device: ["visible"],
  },
  "components/MentionChip.tsx": {
    menu: ["open"],
    animation: ["copied"],
  },
  "components/chatItems/AttachmentBlock.tsx": {
    pending: ["unavailable"],
  },
  "components/chatItems/AttachmentThumb.tsx": {
    pending: ["thumbnail"],
  },
  "components/chatItems/useNearViewport.ts": {
    measure: ["near"],
  },
  "components/FilePreview.tsx": {
    data: ["data"],
    pending: ["loading"],
  },
  "components/FileRefPicker.tsx": {
    field: ["query"],
    data: ["results"],
    menu: ["active"],
  },
  "components/FilesDock.tsx": {
    menu: ["menuOpen"],
  },
  "components/GroupIndicator.tsx": {
    data: ["policy"],
    pending: ["failures"],
  },
  "components/HitlDialog.tsx": {
    field: ["index", "decisions", "editing", "edited"],
  },
  "components/HitlArgsEditor.tsx": {
    field: ["fields"],
  },
  "components/SecretsPicker.tsx": {
    data: ["names"],
    field: ["mode"],
  },
  "components/TimeZonePicker.tsx": {
    field: ["query"],
    menu: ["active"],
  },
  "components/HostDialog.tsx": {
    field: ["value"],
  },
  "components/jsonRender/components/layout.tsx": {
    disclosure: ["idx", "open", "active", "open"],
  },
  "components/jsonRender/components/actions.tsx": {
    disclosure: ["open"],
  },
  "components/jsonRender/components/inputs.tsx": {
    field: ["checked", "val"],
  },
  "components/NotificationsPanel.tsx": {
    page: ["show", "category"],
  },
  "notifications/useFloorNotifications.ts": {
    data: ["rows", "unread"],
    pending: ["failed", "loaded"],
  },
  "components/toasts/useRetryStatus.ts": {
    data: ["status"],
  },
  "components/toasts/RetryStatusCard.tsx": {
    animation: ["now"],
  },
  "components/SideDock.tsx": {
    disclosure: ["maximized"],
  },
  "components/terminal/useTerminalToggle.ts": {
    disclosure: ["terminalOpen"],
  },
  "components/page/FadeScroll.tsx": {
    measure: ["scrollEl"],
  },
  "components/ScrollIndicator.tsx": {
    measure: ["thumb"],
    animation: ["active"],
  },
  "components/SignInWall.tsx": {
    page: ["step"],
    field: ["email", "server", "portal"],
    data: ["found"],
    pending: ["busy", "failed"],
  },
  "components/StatusBits.tsx": {
    animation: ["copied"],
    menu: ["open"],
  },
  "components/ThemeToggle.tsx": {
    device: ["theme"],
  },
  "components/toasts/useToastLifecycle.ts": {
    animation: ["closing"],
  },
  "components/UpdatePrompt.tsx": {
    pending: ["busy", "error"],
  },
  "components/WorkspaceTrustDialog.tsx": {
    pending: ["busy", "error"],
  },
  "components/WorkflowRun.tsx": {
    disclosure: ["resultOpen"],
  },
  "components/pages/HelpPage.tsx": {
    field: ["query"],
  },
  "components/pages/ContextPage.tsx": {
    data: ["breakdown"],
    pending: ["error", "loading"],
  },
  "components/pages/files/ImageZoomView.tsx": {
    page: ["view"],
  },
  "components/pages/files/PdfFrame.tsx": {
    measure: ["url"],
  },
  "components/pages/files/useFileBytes.ts": {
    data: ["bytes"],
    pending: ["loading", "error"],
  },
  "components/pages/files/useFileContents.ts": {
    data: ["file"],
    pending: ["loading", "error"],
  },
  "components/pages/files/useFilesPrefs.ts": {
    device: ["prefs"],
  },
  "components/pages/files/useProjectFiles.ts": {
    data: ["index"],
    pending: ["loading", "error"],
  },
  "components/pages/WorkflowsPage.tsx": {
    data: ["workflows"],
    page: ["filter", "sort", "selected"],
    field: ["query"],
    pending: ["error", "loading"],
  },
  "components/panels/AgentsPanel.tsx": {
    data: ["agents"],
    page: ["selectedName", "source", "sort"],
    field: ["query"],
    pending: ["busy"],
  },
  "components/panels/DirectoryPicker.tsx": {
    data: ["listing"],
    field: ["pathInput"],
    disclosure: ["showHidden"],
    pending: ["loading"],
  },
  "components/panels/ExtensionsPanel.tsx": {
    field: ["draft", "query"],
    pending: ["busy", "error"],
    page: ["sortBy", "filterBy", "selected"],
  },
  "components/panels/McpPanel.tsx": {
    field: ["query"],
    page: ["sortBy", "filterBy", "selectedName"],
  },
  // igni mobile's iOS controls are igni-sdk's (`@ignite-ember/ui-phone`):
  // their measurements and animations are held there, like ui-react's.
  // The Files sheet's way down to the folder it shows; where it ends is
  // written to the model's workspace.folder.
  "mobile/PhoneFiles.tsx": {
    page: ["stack"],
    field: ["query"],
    // Why Quick Look could not open the file, until it is tried again.
    pending: ["failed"],
  },
  // Whether the cat is moving between the empty chat and the composer,
  // as its three dots, and how big it is drawn for where it sits.
  "components/ChatCat.tsx": {
    animation: ["hopping", "size"],
  },
  // Whether this opening shows igni's mark (the cat is off): fixed as the
  // app opens, gone with the opening.
  "mobile/OpeningMark.tsx": {
    animation: ["shows"],
  },
  // The iOS widgets' copies of the scheduled tasks, the watched
  // processes, what waiting chats ask and how far running ones are,
  // held to build the status they are handed, and the chat the Live
  // Activity follows.
  "mobile/statusWidgets.ts": {
    data: ["upcoming", "processes", "asks", "requested", "steps", "following"],
    pending: ["answer"],
  },
  // The approval screen's answers so far, the ask it shows, an edit of
  // that ask's call, and which long values and unchanged runs are open.
  // An ask's page in the Inbox: why it is being rejected, as typed, before
  // the decision is signed and sent.
  "mobile/PhoneApprovals.tsx": {
    field: ["why"],
  },
  "mobile/PhoneApproval.tsx": {
    field: ["index", "answers", "editing", "edited"],
    menu: ["others"],
    pending: ["signedId"],
    disclosure: ["open", "shown"],
  },
  // The Chats panel's spaces: igni server's list of the person's spaces
  // (/v1/me/cloud), held to draw it, and the one being opened while the
  // page loads again. Which space is open is the phone's (spaceChoice.ts).
  "mobile/PhoneSpaces.tsx": {
    data: ["spaces"],
    pending: ["opening"],
  },
  // The Server sheet's gateway as typed, why it cannot be one, and the
  // sheet sliding away.
  "mobile/PhoneSettings.tsx": {
    field: ["typed"],
    pending: ["problem"],
    animation: ["closing"],
  },
  // The sign-in screen's email or server as typed, finding the server
  // and why it could not, and Sign Out on its way while there is no
  // cloud igni. The session itself is mobile/session.ts's store.
  // Settings' lock switch while the phone checks it's its owner.
  "mobile/PhoneLock.tsx": { pending: ["busy"] },
  "mobile/PhoneSignIn.tsx": {
    field: ["typed"],
    pending: ["finding", "problem", "leaving"],
  },
  // The secrets a task's runs may use: "Only these", with none ticked yet.
  "mobile/PhoneSecrets.tsx": {
    field: ["which"],
  },
  // The action sheet sliding away once answered.
  "mobile/PhoneConfirm.tsx": {
    animation: ["closing"],
  },
  // The time zones pushed over the task form, and their search.
  "mobile/PhoneTaskForm.tsx": {
    disclosure: ["picksZone"],
  },
  "mobile/PhoneTimeZones.tsx": {
    field: ["query"],
  },
  // A diagram opened over the screen, and how far it is zoomed.
  "mobile/PhoneDiagram.tsx": {
    disclosure: ["open"],
    measure: ["view"],
  },
  "mobile/PhoneDirectoryPicker.tsx": {
    field: ["chain", "query"],
    data: ["home", "listing"],
    disclosure: ["showHidden"],
    pending: ["failed", "error"],
    animation: ["closing"],
  },
  "components/panels/PanelSearch.tsx": {
    disclosure: ["expanded"],
  },
  "components/panels/HooksPanel.tsx": {
    data: ["rows"],
    page: ["selected"],
    pending: ["error"],
  },
  "components/panels/ProgramsPanel.tsx": {
    data: ["token", "revoked"],
    disclosure: ["copied"],
    pending: ["busy", "error"],
  },
  "components/panels/LoginPanel.tsx": {
    data: ["statusText"],
  },
  "components/panels/LoopPanel.tsx": {
    data: ["status"],
  },
  "components/panels/mcp/McpRows.tsx": {
    disclosure: ["expanded"],
    measure: ["overflowing"],
  },
  "components/panels/mcp/useMcpServers.ts": {
    data: ["servers", "approvals"],
    pending: ["busy", "loadError", "actionError", "reloading"],
  },
  "components/panels/PluginsPanel.tsx": {
    page: ["view", "sortBy", "filterBy"],
    field: ["installRef", "marketUrl", "query"],
  },
  // actionSlot: igni mobile's header slot the icon buttons portal into.
  "components/page/PageHeaderControls.tsx": {
    menu: ["openMenu"],
    measure: ["actionSlot"],
  },
  "components/panels/plugins/usePlugins.ts": {
    data: ["installed", "catalog"],
    pending: ["pending", "error"],
  },
  "components/panels/plugins/usePluginContents.ts": {
    data: ["contents"],
  },
  "components/panels/SchedulePanel.tsx": {
    data: ["tasks"],
    page: ["filter", "sortBy", "selected", "making"],
    field: ["query"],
  },
  "components/panels/schedule/TaskDetail.tsx": {
    data: ["runs"],
    pending: ["running", "runAnswer", "runError", "cancelling", "modeBusy", "modeError", "modeSet"],
    page: ["editing"],
  },
  "components/panels/schedule/TaskEditor.tsx": {
    field: ["draft", "tried"],
    pending: ["busy", "error"],
    data: ["names"],
  },
  "components/pages/workflows/WorkflowDetail.tsx": {
    field: ["secrets"],
  },
  "components/panels/SkillsPanel.tsx": {
    data: ["skills"],
    page: ["filter", "sort", "selected"],
    field: ["query"],
  },
  "components/panels/WatcherPanel.tsx": {
    page: ["filter", "tab"],
  },
  "components/panels/watcher/useNow.ts": {
    animation: ["now"],
  },
  "components/panels/watcher/useProcessTable.ts": {
    data: ["table"],
    pending: ["loadError"],
  },
  "components/panels/watcher/useWatcher.ts": {
    page: ["selectedPid"],
    pending: ["actionError"],
  },
  "components/panels/watcher/WatcherTail.tsx": {
    page: ["autoScroll"],
  },
  "extensions/ExtensionIndicator.tsx": {
    data: ["state"],
  },
  "extensions/useDocumentTheme.ts": {
    measure: ["theme"],
  },
  "extensions/useExtensionTraffic.ts": {
    data: ["queues"],
  },
  "notifications/model.ts": {
    data: ["counts"],
  },
  "chat/sessionStates.ts": {
    data: ["states"],
  },
  "chat/scheduledRunIndex.ts": {
    data: ["index"],
    pending: ["moved"],
  },
  "chat/botAvatarLook.ts": {
    animation: ["moment", "reaction", "tick"],
  },
};
