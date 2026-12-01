/**
 * States: what a page shows with nothing to list, while its first read
 * is in flight, and when the read fails — each drawn by the real page
 * over a fixture client that answers empty, never, or with an error —
 * then the loading and empty primitives on their own.
 */

import { Empty, Skeleton } from "@ignite-ember/ui-react";

import type { VisualizationItem } from "../../chat/chatItem";
import { ChatItemView } from "../../components/chatItems/ChatItemView";
import { Button } from "../../components/page/Button";
import { CardGridSkeleton } from "../../components/page/CardGridSkeleton";
import { PageEmpty } from "../../components/page/PageEmpty";
import { PageLoading } from "../../components/page/PageLoading";
import { ContextPage } from "../../components/pages/ContextPage";
import { WorkflowsPage } from "../../components/pages/WorkflowsPage";
import { AgentsPanel } from "../../components/panels/AgentsPanel";
import { ExtensionsPanel } from "../../components/panels/ExtensionsPanel";
import { HooksPanel } from "../../components/panels/HooksPanel";
import { McpPanel } from "../../components/panels/McpPanel";
import { PluginsPanel } from "../../components/panels/PluginsPanel";
import { ContentsSkeleton } from "../../components/panels/plugins/PluginParts";
import { SchedulePanel } from "../../components/panels/SchedulePanel";
import { SkillsPanel } from "../../components/panels/SkillsPanel";
import { WatcherPanel } from "../../components/panels/WatcherPanel";
import { EXTENSIONS, MCP_SERVERS } from "../PanelsDemo";
import { fixtureClient } from "./fixtureClient";
import { GalleryGroup, GalleryItem, GallerySection } from "./kit";
import { PageFrame } from "./PagesSection";

const NOOP = () => {};
/** A read that never answers: the page stays on its first load. */
const NEVER = () => new Promise(() => {});
/** A read that fails the way a dropped backend does. */
const FAILS = (message: string) => () => {
  throw new Error(message);
};

const empty = fixtureClient({
  get_agent_details: [],
  get_skill_details: [],
  get_hooks_details: [],
  get_scheduled_tasks: [],
  list_background_processes: [],
  list_workflows: [],
  get_mcp_server_details: [],
  list_mcp_approvals: [],
});
const loading = fixtureClient({
  get_agent_details: NEVER,
  get_plugin_details: NEVER,
  get_marketplaces: NEVER,
  list_workflows: NEVER,
  get_context_breakdown: NEVER,
  get_hooks_details: NEVER,
});
const failing = fixtureClient({
  list_workflows: FAILS("RpcError: list_workflows timed out after 10s"),
  get_hooks_details: FAILS("Backend disconnected"),
  get_context_breakdown: FAILS("RpcError: no session is bound to this window"),
  get_plugin_details: FAILS("could not read ~/.igni/plugins: permission denied"),
  get_marketplaces: FAILS("could not read ~/.igni/plugins: permission denied"),
  ensure_mcp: FAILS("RpcError: the MCP manager is not running"),
  get_mcp_server_details: FAILS("RpcError: the MCP manager is not running"),
});
const mcp = fixtureClient({ get_mcp_server_details: MCP_SERVERS, list_mcp_approvals: [] });
const FAILED_EXTENSIONS = EXTENSIONS.filter((e) => e.state === "failed");

const BROKEN_SPEC: VisualizationItem = {
  kind: "visualization",
  id: 9501,
  specId: "gallery-broken",
  spec: { root: 42, elements: {} },
  title: "Revenue by quarter",
  sourceAgent: "visualizer",
  final: true,
  revision: 1,
};
const WITH_NOTICES: VisualizationItem = {
  kind: "visualization",
  id: 9502,
  specId: "gallery-notices",
  spec: {
    root: "root",
    elements: { root: { type: "Card", props: { title: "Deploys this week", subtitle: "" }, children: [] } },
  },
  title: "Deploys this week",
  sourceAgent: "visualizer",
  notices: ["The line chart \"Deploys per day\" had no data points, so it was left out."],
  final: true,
  revision: 1,
};

/** Tall enough for a page's empty message, which sits in the middle of 46vh. */
const H = 560;
/** Holds a 46vh-tall empty message to a fixed box, centred. */
const EMPTY_BOX = { height: 300, display: "flex", flexDirection: "column", justifyContent: "center", overflow: "hidden" } as const;

export function StatesSection() {
  return (
    <GallerySection
      id="states"
      title="States"
      lede="What the pages show with nothing to list, while their first read is still in flight, and when it fails — the real pages over a client that answers empty, never, or with an error — and the loading and empty pieces on their own."
    >
      <GalleryGroup title="Empty">
        <GalleryItem name="PageEmpty" path="components/page/PageEmpty.tsx">
          <div style={EMPTY_BOX}>
            <PageEmpty
              title="No scheduled tasks"
              hint="Ask igni to run something later, or every morning."
              action={<Button variant="primary">Schedule a task</Button>}
            />
          </div>
        </GalleryItem>
        <GalleryItem name="Empty" path="ui-react Empty (the extension floor)">
          <Empty action={<Button size="sm">Reconnect</Button>}>Nothing synced yet.</Empty>
        </GalleryItem>
        <GalleryItem name="AgentsPanel — no agents" path="components/panels/agents/AgentsList.tsx">
          <PageFrame kind="agents" label="Agents" height={H}>
            <AgentsPanel client={empty} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="SkillsPanel — no skills" path="components/panels/SkillsPanel.tsx">
          <PageFrame kind="skills" label="Skills" height={H}>
            <SkillsPanel client={empty} onRun={NOOP} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="HooksPanel — no hooks" path="components/panels/HooksPanel.tsx">
          <PageFrame kind="hooks" label="Hooks" height={H}>
            <HooksPanel client={empty} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="McpPanel — no servers" path="components/panels/McpPanel.tsx">
          <PageFrame kind="mcp" label="MCPs" height={H}>
            <McpPanel client={empty} onClose={NOOP} onAddServer={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="SchedulePanel — no tasks" path="components/panels/SchedulePanel.tsx">
          <PageFrame kind="schedule" label="Scheduled tasks" height={H}>
            <SchedulePanel client={empty} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="WatcherPanel — nothing running" path="components/panels/WatcherPanel.tsx">
          <PageFrame kind="watcher" label="Watcher" height={H}>
            <WatcherPanel client={empty} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="WorkflowsPage — no workflows" path="components/pages/WorkflowsPage.tsx">
          <PageFrame kind="workflows" label="Workflows" height={H}>
            <WorkflowsPage client={empty} onRun={NOOP} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Loading">
        <GalleryItem name="PageLoading" path="components/page/PageLoading.tsx">
          <PageLoading />
        </GalleryItem>
        <GalleryItem name="Skeleton" path="ui-react Skeleton">
          <div className="gallery-stack">
            <Skeleton.Line width="45%" height={14} />
            <Skeleton.Line width="85%" />
            <Skeleton.Line width="70%" />
            <Skeleton.Block width={120} height={60} />
          </div>
        </GalleryItem>
        <GalleryItem name="ContentsSkeleton" path="components/panels/plugins/PluginParts.tsx">
          <ContentsSkeleton />
        </GalleryItem>
        <GalleryItem name="CardGridSkeleton" path="components/page/CardGridSkeleton.tsx" wide>
          <CardGridSkeleton count={4} />
        </GalleryItem>
        <GalleryItem name="AgentsPanel — first read in flight" path="components/panels/AgentsPanel.tsx">
          <PageFrame kind="agents" label="Agents" height={H}>
            <AgentsPanel client={loading} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="PluginsPanel — first read in flight" path="components/panels/PluginsPanel.tsx">
          <PageFrame kind="plugins" label="Plugins" height={H}>
            <PluginsPanel client={loading} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="HooksPanel — first read in flight" path="components/panels/HooksPanel.tsx">
          <PageFrame kind="hooks" label="Hooks" height={H}>
            <HooksPanel client={loading} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="WorkflowsPage — first read in flight" path="components/pages/WorkflowsPage.tsx">
          <PageFrame kind="workflows" label="Workflows" height={H}>
            <WorkflowsPage client={loading} onRun={NOOP} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="ContextPage — first read in flight" path="components/pages/ContextPage.tsx">
          <PageFrame kind="context" label="Context" height={H}>
            <ContextPage client={loading} maxContext={200_000} onCompact={NOOP} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
      </GalleryGroup>

      <GalleryGroup title="Errors">
        <GalleryItem name="WorkflowsPage — read failed" path="components/pages/WorkflowsPage.tsx">
          <PageFrame kind="workflows" label="Workflows" height={H}>
            <WorkflowsPage client={failing} onRun={NOOP} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="HooksPanel — read failed" path="components/panels/HooksPanel.tsx">
          <PageFrame kind="hooks" label="Hooks" height={H}>
            <HooksPanel client={failing} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="ContextPage — read failed" path="components/pages/ContextPage.tsx" oldLook>
          <PageFrame kind="context" label="Context" height={H}>
            <ContextPage client={failing} maxContext={200_000} onCompact={NOOP} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="PluginsPanel — read failed" path="components/panels/PluginsPanel.tsx">
          <PageFrame kind="plugins" label="Plugins" height={H}>
            <PluginsPanel client={failing} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="McpPanel — read failed" path="components/panels/mcp/useMcpServers.ts">
          <PageFrame kind="mcp" label="MCPs" height={H}>
            <McpPanel client={failing} onClose={NOOP} onAddServer={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="McpServerDetail — server failed" path="components/panels/mcp/McpServerDetail.tsx" oldLook>
          <PageFrame kind="mcp" label="MCPs" height={420} open=".entity-card[role=button]" openText="sentry">
            <McpPanel client={mcp} onClose={NOOP} onAddServer={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="ExtensionsPanel — extension failed" path="components/panels/ExtensionsPanel.tsx" wide>
          <PageFrame kind="extensions" label="Extensions" height={H}>
            <ExtensionsPanel client={mcp} extensions={FAILED_EXTENSIONS} onChanged={NOOP} onClose={NOOP} />
          </PageFrame>
        </GalleryItem>
        <GalleryItem name="VisualizationCard — spec it cannot draw" path="components/chatItems/VisualizationCard.tsx · JsonRenderView.tsx">
          <ChatItemView item={BROKEN_SPEC} />
        </GalleryItem>
        <GalleryItem name="VisualizationCard — with notices" path="components/chatItems/VisualizationCard.tsx">
          <ChatItemView item={WITH_NOTICES} />
        </GalleryItem>
      </GalleryGroup>
    </GallerySection>
  );
}
