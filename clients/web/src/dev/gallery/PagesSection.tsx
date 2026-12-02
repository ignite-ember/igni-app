/**
 * Pages: each of igni's own pages in its real frame — the window's main
 * column with the app header, `PageContext` set the way `AppPages` sets
 * it — at a fixed height, so the fade under the header shows. The data
 * comes from a fixture client per page; a detail page is the list page
 * with one entry opened.
 */

import { useEffect, useRef, type ReactNode } from "react";

import type { PageRoute } from "../../chat/pageStack";
import type { SlashCommand } from "../../chat/slashCommands";
import { WatcherIndicator } from "../../components/WatcherIndicator";
import { PageContext } from "../../components/PageShell";
import { ContextPage } from "../../components/pages/ContextPage";
import { HelpPage } from "../../components/pages/HelpPage";
import { WorkflowsPage } from "../../components/pages/WorkflowsPage";
import { TopBlur } from "../../components/page/TopBlur";
import { AgentsPanel } from "../../components/panels/AgentsPanel";
import { ExtensionsPanel } from "../../components/panels/ExtensionsPanel";
import { HooksPanel } from "../../components/panels/HooksPanel";
import { LoopPanel } from "../../components/panels/LoopPanel";
import { McpPanel } from "../../components/panels/McpPanel";
import { PluginsPanel } from "../../components/panels/PluginsPanel";
import { ProgramsPanel } from "../../components/panels/ProgramsPanel";
import { SchedulePanel } from "../../components/panels/SchedulePanel";
import { SkillsPanel } from "../../components/panels/SkillsPanel";
import { WatcherPanel } from "../../components/panels/WatcherPanel";
import { EXTENSIONS, MCP_SERVERS } from "../PanelsDemo";
import { CATALOG_WIRE, INSTALLED_WIRE } from "../PluginsCatalogDemo";
import { fixtureClient } from "./fixtureClient";
import { GalleryGroup, GalleryItem, GallerySection, WindowStage } from "./kit";

const NOOP = () => {};
const ago = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString();
const ahead = (mins: number) => new Date(Date.now() + mins * 60_000).toISOString();

// ── Fixtures, in the shapes the backend sends ───────────────────────

export const AGENTS = [
  {
    name: "code-reviewer",
    description: "Reviews a diff for correctness, naming and test gaps, and writes the findings as a checklist.",
    model: "claude-sonnet",
    tools: ["read_file", "rg", "git_diff"],
    tags: ["review", "quality"],
    system_prompt: "You review code changes. Read the diff, then the files it touches, then write the findings as a checklist.",
    source_path: "/work/igni/.igni/agents/code-reviewer.md",
  },
  {
    name: "security-auditor",
    description: "Looks for secrets, injection and unsafe defaults in the files it is pointed at.",
    model: "claude-opus",
    tools: ["read_file", "rg"],
    mcp_servers: ["github"],
    tags: ["security"],
    source_path: "/Users/ada/.igni/agents/security-auditor.md",
  },
  {
    name: "commit-helper:drafter",
    description: "Drafts a conventional commit message from the staged diff.",
    model: "claude-haiku",
    tools: ["git_diff"],
    source_path: "/Users/ada/.igni/plugins/commit-helper/agents/drafter.md",
  },
  {
    name: "explore",
    description: "Maps an unfamiliar codebase: entry points, modules, and how they call each other.",
    can_orchestrate: true,
    tools: ["read_file", "rg", "list_dir"],
    source_path: "",
  },
  {
    name: "triage-bot",
    description: "Sorts the open issues into bug, feature and question; made for this session.",
    is_ephemeral: true,
    tools: ["mcp_github_list_issues"],
    unknown_tools: ["label_issue"],
  },
];

export const SKILLS = [
  {
    name: "commit",
    description: "Stage the right files and write a conventional commit message.",
    category: "git",
    argument_hint: "[message]",
    source_dir: "/work/igni/.igni/skills/commit",
    body: "## Commit\n\n1. Read `git status`.\n2. Stage only what belongs together.\n3. Write the message in the imperative.",
  },
  {
    name: "release-notes",
    description: "Summarise the merged pull requests since the last tag.",
    category: "docs",
    source_dir: "/Users/ada/.igni/skills/release-notes",
  },
  {
    name: "sql-explorer:query",
    description: "Run a read-only query against the project's database.",
    category: "data",
    argument_hint: "<sql>",
    source_dir: "/Users/ada/.igni/plugins/sql-explorer/skills/query",
  },
  { name: "explain", description: "Explain a file or a function in plain words.", category: "learning", source_dir: "" },
  { name: "test-plan", description: "Write a test plan for the change on this branch.", category: "testing", source_dir: "" },
];

export const HOOKS = [
  { event: "SessionStart", type: "command", command: "/work/igni/.igni/hooks/seed-context.sh", url: "", matcher: "", timeout_ms: 5000, background: false },
  { event: "PreToolUse", type: "command", command: "/work/igni/.igni/hooks/block-env.py --strict", url: "", matcher: "write_file|edit_file", timeout_ms: 3000, background: false },
  { event: "PreToolUse", type: "command", command: "/Users/ada/.igni/plugins/commit-helper/hooks/lint.sh", url: "", matcher: "run_shell_command", timeout_ms: 10000, background: false },
  { event: "PostToolUse", type: "http", command: "", url: "https://hooks.acme.dev/igni/tool-used", matcher: "", timeout_ms: 2000, background: true, header_names: ["Authorization"] },
  { event: "Stop", type: "command", command: "say done", url: "", matcher: "", timeout_ms: 1000, background: true },
];

export const TASKS = [
  { id: "t1", description: "Nightly dependency audit", scheduled_at: ahead(6 * 60), status: "pending", recurrence: "daily", created_at: ago(9 * 24 * 60) },
  { id: "t2", description: "Summarise yesterday's merged PRs", scheduled_at: ahead(14 * 60), status: "pending", recurrence: "weekdays", created_at: ago(3 * 24 * 60) },
  {
    id: "t3",
    description: "Check the staging deploy",
    scheduled_at: ago(50),
    status: "completed",
    result: "## Staging\n\nAll **12** services healthy. p95 latency 182 ms.",
    created_at: ago(2 * 24 * 60),
  },
  { id: "t4", description: "Rotate the preview tokens", scheduled_at: ago(3 * 60), status: "failed", error: "vault: permission denied on secret/preview", created_at: ago(5 * 24 * 60) },
  { id: "t5", description: "Ping the release channel", scheduled_at: ago(26 * 60), status: "cancelled", created_at: ago(2 * 24 * 60) },
];

export const PROCESSES = [
  { pid: 48211, cmd: "npm run dev", elapsed_seconds: 1840, is_running: true, exit_code: null },
  { pid: 48377, cmd: "pytest tests/ -q --maxfail=1", elapsed_seconds: 41, is_running: true, exit_code: null },
  { pid: 47902, cmd: "cargo build --release", elapsed_seconds: 212, is_running: false, exit_code: 0 },
  { pid: 47655, cmd: "npx playwright test e2e/app.spec.ts", elapsed_seconds: 96, is_running: false, exit_code: 1 },
];

const TAIL =
  "  VITE v8.3.5  ready in 305 ms\n\n  ➜  Local:   http://localhost:5179/\n  ➜  Network: use --host to expose\n" +
  "12:01:44 [vite] hmr update /src/App.tsx\n12:02:10 [vite] hmr update /src/theme.css";

export const WORKFLOWS = [
  {
    name: "refactor-to-standards",
    description: "Bring a package up to the code standards, one module at a time, with tests at each step.",
    whenToUse: "A package has drifted from CODE_STANDARDS.md and needs more than a one-file fix.",
    phases: [
      { title: "Inventory", detail: "List every module and what it breaks.", model: "claude-haiku" },
      { title: "Plan", detail: "Order the fixes so each lands green.", model: "claude-opus" },
      { title: "Refactor", detail: "One module per agent, in parallel." },
      { title: "Verify", detail: "Run the whole suite and the type-checker." },
    ],
    path: ".igni/workflows/refactor-to-standards.mjs",
  },
  {
    name: "release-checklist",
    description: "Walk the release: changelog, version bump, tag, and the post-release smoke test.",
    phases: [{ title: "Changelog" }, { title: "Bump" }, { title: "Tag" }],
    path: ".igni/workflows/release-checklist.mjs",
  },
  {
    name: "triage-issues",
    description: "Label and prioritise the open issues, then draft replies to the questions.",
    phases: [{ title: "Read" }, { title: "Label" }],
    path: "/Users/ada/.igni/workflows/triage-issues.mjs",
  },
];

const CONTENTS = {
  name: "commit-helper",
  root_path: "/Users/ada/.igni/plugins/commit-helper",
  skills: [{ name: "commit", description: "Stage and commit with a conventional message." }],
  agents: [{ name: "drafter", description: "Drafts a commit message from the staged diff." }],
  hooks: [{ event: "PreToolUse", count: 1 }],
  mcp_servers: [],
  tools: [],
  readme: "# commit-helper\n\nDrafts conventional commit messages from the staged diff.\n\n## Usage\n\nRun `/commit` with your changes staged.",
};

export const MCP_APPROVALS = [{ name: "stripe", source: "project", source_path: "/work/igni/.mcp.json", approved: false }];

const SLASH_SKILLS: SlashCommand[] = SKILLS.map((s) => ({ name: `/${s.name}`, description: s.description }));

// ── The frame ───────────────────────────────────────────────────────

/** Opens one entry of a list page once it is drawn: the first element
 *  matching `selector`, or the first of them whose text has `text`. */
function OpenEntry({ selector, text, children }: { selector: string; text?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let done = false;
    const observer = new MutationObserver(() => tryOpen());
    function tryOpen() {
      if (done || !root) return;
      const all = [...root.querySelectorAll<HTMLElement>(selector)];
      const el = text ? all.find((e) => e.textContent?.includes(text)) : all[0];
      if (!el) return;
      done = true;
      observer.disconnect();
      el.click();
    }
    observer.observe(root, { childList: true, subtree: true });
    tryOpen();
    return () => observer.disconnect();
  }, [selector, text]);
  return (
    <div ref={ref} style={{ display: "contents" }}>
      {children}
    </div>
  );
}

/** A page as `AppPages` draws it: under the app header, in the page
 *  context, inside a window of fixed height. */
export function PageFrame({
  kind,
  label,
  height = 560,
  open,
  openText,
  headerExtras,
  children,
}: {
  kind: string;
  label: string;
  height?: number;
  /** Open the entry this selector finds, for a detail page. */
  open?: string;
  openText?: string;
  /** Drawn at the right of the app header (a header chip). */
  headerExtras?: ReactNode;
  children: ReactNode;
}) {
  const trail: PageRoute[] = [{ kind, label }];
  return (
    <WindowStage height={height} paged>
      <header className="app-header">
        <div className="app-header-blur" aria-hidden="true">
          <TopBlur />
        </div>
        <div className="header-spacer" />
        {headerExtras}
      </header>
      <PageContext.Provider value={{ trail, onCrumb: NOOP, onBack: NOOP, onClose: NOOP }}>
        {open ? (
          <OpenEntry selector={open} text={openText}>
            {children}
          </OpenEntry>
        ) : (
          children
        )}
      </PageContext.Provider>
    </WindowStage>
  );
}

// ── Clients ─────────────────────────────────────────────────────────

const agentsClient = fixtureClient({ get_agent_details: AGENTS });
const skillsClient = fixtureClient({ get_skill_details: SKILLS });
const hooksClient = fixtureClient({ get_hooks_details: HOOKS });
const mcpClient = fixtureClient({ get_mcp_server_details: MCP_SERVERS, list_mcp_approvals: MCP_APPROVALS });
const pluginsClient = fixtureClient({
  get_plugin_details: INSTALLED_WIRE,
  get_marketplaces: CATALOG_WIRE,
  get_plugin_contents: CONTENTS,
  preview_plugin: CONTENTS,
});
const extensionsClient = fixtureClient({ set_extension_settings: { extensions: EXTENSIONS } });
const scheduleClient = fixtureClient({ get_scheduled_tasks: TASKS });
const watcherClient = fixtureClient({
  list_background_processes: PROCESSES,
  read_process_tail: { output: TAIL, is_running: true, exit_code: null },
});
const loopClient = fixtureClient({
  loop_status: {
    active: true,
    prompt: "scan the repo for stale TODOs and propose a triage",
    paused: false,
    iteration_index: 2,
    iterations_remaining: 3,
    cap_explicit: true,
    announced_total: null,
  },
});
const pausedLoopClient = fixtureClient({
  loop_status: { active: true, prompt: "keep the e2e suite green", paused: true, iteration_index: 4, iterations_remaining: 20, cap_explicit: false },
});
const programsClient = fixtureClient({});
const workflowsClient = fixtureClient({ list_workflows: WORKFLOWS });
const contextClient = fixtureClient({ get_context_breakdown: { total: 48_200, runs: 39_800, floor: 8_400 } });

const CARD = ".entity-card[role=button]";
const AGENT_ROW = ".agent-head[role=button]";

export function PagesSection() {
  return (
    <GallerySection
      id="pages"
      title="Pages"
      lede="igni's own pages, each in the frame the app draws it in — under the app header, the list fading as it scrolls under the page head. A detail page is its list page with one entry opened."
    >
      <GalleryGroup title="Agents and skills">
        <GalleryItem name="AgentsPanel" path="components/panels/AgentsPanel.tsx · agents/AgentsList.tsx" wide>
          <PageFrame kind="agents" label="Agents">
            <AgentsPanel client={agentsClient} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="AgentDetailPage" path="components/panels/agents/AgentDetailPage.tsx" wide>
          <PageFrame kind="agents" label="Agents" open={AGENT_ROW} openText="code-reviewer">
            <AgentsPanel client={agentsClient} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="AgentDetailPage — unsaved agent" path="components/panels/agents/AgentKeepActions.tsx" wide>
          <PageFrame kind="agents" label="Agents" open={AGENT_ROW} openText="triage-bot">
            <AgentsPanel client={agentsClient} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="SkillsPanel" path="components/panels/SkillsPanel.tsx" wide>
          <PageFrame kind="skills" label="Skills">
            <SkillsPanel client={skillsClient} onRun={NOOP} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="SkillDetail" path="components/panels/skills/SkillDetail.tsx" wide>
          <PageFrame kind="skills" label="Skills" open={CARD} openText="commit">
            <SkillsPanel client={skillsClient} onRun={NOOP} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Hooks and MCP">
        <GalleryItem name="HooksPanel" path="components/panels/HooksPanel.tsx" wide>
          <PageFrame kind="hooks" label="Hooks">
            <HooksPanel client={hooksClient} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="HookDetail" path="components/panels/hooks/HookDetail.tsx" wide>
          <PageFrame kind="hooks" label="Hooks" open=".hooks-row-link" openText="block-env">
            <HooksPanel client={hooksClient} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="McpPanel" path="components/panels/McpPanel.tsx · mcp/McpServerCard.tsx" wide>
          <PageFrame kind="mcp" label="MCPs">
            <McpPanel client={mcpClient} onClose={NOOP} onAddServer={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem
          name="McpServerDetail"
          path="components/panels/mcp/McpServerDetail.tsx · mcp/McpRows.tsx"
          oldLook
          note="The old look is the tool rows."
          wide
        >
          <PageFrame kind="mcp" label="MCPs" open={CARD} openText="github">
            <McpPanel client={mcpClient} onClose={NOOP} onAddServer={NOOP} />
          </PageFrame>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Plugins and extensions">
        <GalleryItem name="PluginsPanel — marketplace" path="components/panels/PluginsPanel.tsx · plugins/MarketplaceTab.tsx · plugins/PluginsChrome.tsx" wide>
          <PageFrame kind="plugins" label="Plugins">
            <PluginsPanel client={pluginsClient} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="PluginsPanel — installed" path="components/panels/plugins/InstalledTab.tsx" wide>
          <PageFrame kind="plugins" label="Plugins" open=".page-tab" openText="Installed">
            <PluginsPanel client={pluginsClient} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="PluginDetailPage" path="components/panels/plugins/PluginDetailPage.tsx · plugins/PluginContentsView.tsx" wide>
          <PageFrame kind="plugins" label="Plugins" open={CARD}>
            <PluginsPanel client={pluginsClient} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="ExtensionsPanel" path="components/panels/ExtensionsPanel.tsx" wide>
          <PageFrame kind="extensions" label="Extensions">
            <ExtensionsPanel client={extensionsClient} extensions={EXTENSIONS} onChanged={NOOP} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Running things">
        <GalleryItem name="SchedulePanel" path="components/panels/SchedulePanel.tsx" wide>
          <PageFrame kind="schedule" label="Scheduled tasks">
            <SchedulePanel client={scheduleClient} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="TaskDetail" path="components/panels/schedule/TaskDetail.tsx" wide>
          <PageFrame kind="schedule" label="Scheduled tasks" open={CARD} openText="Nightly">
            <SchedulePanel client={scheduleClient} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem
          name="WatcherPanel · WatcherIndicator"
          path="components/panels/WatcherPanel.tsx · watcher/WatcherRow.tsx · WatcherIndicator.tsx"
          oldLook
          note="The old look is the header's watcher chip, top right."
          wide
        >
          <PageFrame kind="watcher" label="Watcher" headerExtras={<WatcherIndicator client={watcherClient} onOpen={NOOP} />}>
            <WatcherPanel client={watcherClient} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="Watcher — one process" path="components/panels/watcher/WatcherTail.tsx" wide>
          <PageFrame kind="watcher" label="Watcher" open=".watcher-row-toggle" openText="npm run dev">
            <WatcherPanel client={watcherClient} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="LoopPanel — running" path="components/panels/LoopPanel.tsx">
          <PageFrame kind="loop" label="Loop" height={420}>
            <LoopPanel client={loopClient} onClose={NOOP} onResume={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="LoopPanel — paused" path="components/panels/LoopPanel.tsx">
          <PageFrame kind="loop" label="Loop" height={420}>
            <LoopPanel client={pausedLoopClient} onClose={NOOP} onResume={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="ProgramsPanel" path="components/panels/ProgramsPanel.tsx" wide>
          <PageFrame kind="programs" label="Programs" height={460}>
            <ProgramsPanel client={programsClient} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Workflows, context, help">
        <GalleryItem name="WorkflowsPage" path="components/pages/WorkflowsPage.tsx" wide>
          <PageFrame kind="workflows" label="Workflows">
            <WorkflowsPage client={workflowsClient} onRun={NOOP} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="WorkflowDetail" path="components/pages/workflows/WorkflowDetail.tsx" wide>
          <PageFrame kind="workflows" label="Workflows" open={CARD} openText="refactor-to-standards">
            <WorkflowsPage client={workflowsClient} onRun={NOOP} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="ContextPage" path="components/pages/ContextPage.tsx" oldLook note="The old look is the breakdown rows." wide>
          <PageFrame kind="context" label="Context" height={480}>
            <ContextPage client={contextClient} maxContext={200_000} onCompact={NOOP} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="HelpPage" path="components/pages/HelpPage.tsx" wide>
          <PageFrame kind="help" label="Help">
            <HelpPage skills={SLASH_SKILLS} onRun={NOOP} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
      </GalleryGroup>
    </GallerySection>
  );
}
