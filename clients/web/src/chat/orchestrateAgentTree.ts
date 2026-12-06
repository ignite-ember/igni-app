/**
 * The per-agent tree of one orchestrate card, folded from the
 * ``orchestrate_event`` stream.
 */

import type {
  AgentCompletedOrchestrateEvent,
  AgentPausedOrchestrateEvent,
  AgentStartedOrchestrateEvent,
  ContentPreviewOrchestrateEvent,
  OrchestrateEvent,
  RunErrorOrchestrateEvent,
  ToolCompletedOrchestrateEvent,
  ToolStartedOrchestrateEvent,
} from "../protocol/orchestrateEvents";
import type { OrchestrateItem } from "./chatItem";
import type { ChatItemIds } from "./chatItemIds";
import { OrchestrateAgentPaths, isActive, parentPath } from "./orchestrateAgentPaths";
import { toolOutputForDisplay } from "./toolOutput";

/** One sub-agent's slice of an orchestrate run. */
export interface OrchestrateAgent {
  path: string;
  name: string;
  parent: string | null;
  status: "running" | "done" | "error" | "paused";
  /** Agno run id of a team member's run, for its Stop button; empty on
   *  the standalone ``spawn_agent`` path. */
  runId: string;
  /** The task the parent gave it, which Retry pre-fills. */
  task: string;
  /** The tail of its streamed content, at most ``PREVIEW_WINDOW`` lines. */
  previewLines: string[];
  tools: OrchestrateToolCall[];
  /** Zero until the agent finishes. */
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
}

/** Matches ``PreviewFormatter.WINDOW`` in ``core/tools/orchestrate_preview.py``,
 *  which owns the window contents. */
export const PREVIEW_WINDOW = 5;

export interface OrchestrateToolCall {
  id: number;
  /** Agno's tool execution id; tells overlapping same-name calls apart. */
  toolCallId?: string;
  tool: string;
  args: string;
  status: "running" | "done" | "error";
  result: string;
}

type Handlers = {
  [K in OrchestrateEvent["type"]]: (
    ev: Extract<OrchestrateEvent, { type: K }>,
  ) => OrchestrateAgentTree;
};

/** Immutable: ``apply`` returns a new tree, or ``this`` when the event
 *  changed nothing, so a caller can skip the re-render. */
export class OrchestrateAgentTree {
  private readonly handlers: Handlers = {
    agent_started: (ev) => this.onAgentStarted(ev),
    agent_paused: (ev) => this.onAgentPaused(ev),
    agent_completed: (ev) => this.onAgentCompleted(ev),
    tool_started: (ev) => this.onToolStarted(ev),
    tool_completed: (ev) => this.onToolCompleted(ev),
    content_preview: (ev) => this.onContentPreview(ev),
    run_error: (ev) => this.onRunError(ev),
    task_created: (ev) => this.withAgent(ev.agent_path),
    task_updated: (ev) => this.withAgent(ev.agent_path),
  };

  /** What happens to a sub-team as a whole, said under its own path:
   *  it lands on its members, never on a form of the team's own. */
  private readonly teamHandlers: Partial<Handlers> = {
    run_error: (ev) => this.onTeamRunError(ev),
    agent_completed: (ev) => this.onTeamCompleted(ev),
    agent_paused: () => this,
    task_created: () => this,
    task_updated: () => this,
  };

  constructor(
    readonly agents: Record<string, OrchestrateAgent>,
    readonly order: string[],
    private readonly ids: ChatItemIds,
  ) {}

  static empty(ids: ChatItemIds): OrchestrateAgentTree {
    return new OrchestrateAgentTree({}, [], ids);
  }

  static of(item: OrchestrateItem, ids: ChatItemIds): OrchestrateAgentTree {
    return new OrchestrateAgentTree(item.agents, item.order, ids);
  }

  /** Some agent is still running or paused. An empty card counts as
   *  active: its team has not spun up yet. */
  isActive(): boolean {
    if (this.order.length === 0) return true;
    return this.order.some((p) => {
      const a = this.agents[p];
      return a && isActive(a);
    });
  }

  /** Fold one event into the agent it names, by whichever spelling of
   *  the agent's path it uses; a sub-team's own events into its members. */
  apply(ev: OrchestrateEvent): OrchestrateAgentTree {
    const tree = this.adopting(ev.agent_path);
    const paths = new OrchestrateAgentPaths(tree.agents, tree.order);
    const agentPath = paths.resolve(ev.agent_path);
    const routed = { ...ev, agent_path: agentPath } as OrchestrateEvent;
    const teamHandle = tree.teamHandlers[ev.type] as ((ev: OrchestrateEvent) => OrchestrateAgentTree) | undefined;
    if (teamHandle && paths.isTeam(agentPath) && !tree.agents[agentPath]) {
      const members = paths.activeMembers(agentPath);
      if (members.length > 0 || ev.type !== "run_error") return teamHandle(routed);
    }
    const handle = tree.handlers[ev.type] as (ev: OrchestrateEvent) => OrchestrateAgentTree;
    return handle(routed);
  }

  /** The tree with the agent ``path`` names waiting on a person: an
   *  approval it asked for is open. ``this`` when no working agent of
   *  this card has that path. */
  pausedAt(path: string): OrchestrateAgentTree {
    const at = new OrchestrateAgentPaths(this.agents, this.order).resolve(path);
    const a = this.agents[at];
    if (!a || a.status !== "running") return this;
    return this.put({ ...a, status: "paused" });
  }

  /** The tree once ``path`` names an agent that announced itself by its
   *  bare name: that agent renamed to ``path``, under its parent. */
  private adopting(path: string): OrchestrateAgentTree {
    const bare = new OrchestrateAgentPaths(this.agents, this.order).announcedAs(path);
    if (!bare) return this;
    const { [bare]: agent, ...rest } = this.agents;
    const renamed: OrchestrateAgent = { ...agent, path, parent: parentPath(path) };
    const order = this.order.map((p) => (p === bare ? path : p));
    return new OrchestrateAgentTree({ ...rest, [path]: renamed }, order, this.ids);
  }

  /** The tree with an agent at ``path``: ``this`` when it is there. */
  private withAgent(path: string, name?: string, parent?: string | null): OrchestrateAgentTree {
    if (this.agents[path]) return this;
    const created: OrchestrateAgent = {
      path,
      name: name || path.split(".").pop() || path,
      parent: parent ?? parentPath(path),
      status: "running",
      previewLines: [],
      tools: [],
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      runId: "",
      task: "",
    };
    const order = this.order.includes(path) ? this.order : [...this.order, path];
    return new OrchestrateAgentTree({ ...this.agents, [path]: created }, order, this.ids);
  }

  private put(agent: OrchestrateAgent): OrchestrateAgentTree {
    return new OrchestrateAgentTree({ ...this.agents, [agent.path]: agent }, this.order, this.ids);
  }

  private onAgentStarted(ev: AgentStartedOrchestrateEvent): OrchestrateAgentTree {
    const tree = this.withAgent(ev.agent_path, ev.agent, ev.parent);
    const a = tree.agents[ev.agent_path];
    const runId = a.runId || ev.run_id || "";
    const task = a.task || ev.task || "";
    if (runId === a.runId && task === a.task) return tree;
    return tree.put({ ...a, runId, task });
  }

  private onAgentPaused(ev: AgentPausedOrchestrateEvent): OrchestrateAgentTree {
    const tree = this.withAgent(ev.agent_path);
    return tree.put({ ...tree.agents[ev.agent_path], status: "paused" });
  }

  private onAgentCompleted(ev: AgentCompletedOrchestrateEvent): OrchestrateAgentTree {
    const tree = this.withAgent(ev.agent_path);
    const a = tree.agents[ev.agent_path];
    return tree.put({
      ...a,
      status: ev.is_error ? "error" : "done",
      // An error that skipped Agno's metrics ships no totals.
      inputTokens: ev.input_tokens ?? a.inputTokens,
      outputTokens: ev.output_tokens ?? a.outputTokens,
      reasoningTokens: ev.reasoning_tokens ?? a.reasoningTokens,
    });
  }

  private onToolStarted(ev: ToolStartedOrchestrateEvent): OrchestrateAgentTree {
    const tree = this.withAgent(ev.agent_path);
    const a = tree.agents[ev.agent_path];
    // Replayed after a reload as well as pushed live: the call is there.
    if (ev.tool_call_id && a.tools.some((t) => t.toolCallId === ev.tool_call_id)) return tree;
    const tool: OrchestrateToolCall = {
      id: this.ids.next(),
      toolCallId: ev.tool_call_id,
      tool: ev.tool,
      args: ev.args,
      status: "running",
      result: "",
    };
    return tree.put({ ...a, status: resumed(a), tools: [...a.tools, tool] });
  }

  private onToolCompleted(ev: ToolCompletedOrchestrateEvent): OrchestrateAgentTree {
    const tree = this.withAgent(ev.agent_path);
    const a = tree.agents[ev.agent_path];
    return tree.put({ ...a, status: resumed(a), tools: this.completeTool(a.tools, ev) });
  }

  private onContentPreview(ev: ContentPreviewOrchestrateEvent): OrchestrateAgentTree {
    const tree = this.withAgent(ev.agent_path);
    const a = tree.agents[ev.agent_path];
    // ``text`` is the whole window; replace rather than append.
    const lines = ev.text
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(-PREVIEW_WINDOW);
    if (lines.length === 0) return tree;
    // Previews stream ~20/s; an unchanged window must not re-render.
    const unchanged =
      a.previewLines.length === lines.length && a.previewLines.every((line, i) => line === lines[i]);
    if (unchanged && a.status !== "paused") return tree;
    return tree.put({ ...a, status: resumed(a), previewLines: lines });
  }

  private onRunError(ev: RunErrorOrchestrateEvent): OrchestrateAgentTree {
    const tree = this.withAgent(ev.agent_path);
    return tree.failed(ev.agent_path, ev.error);
  }

  /** The agent at ``path`` failed for ``error``: said in its preview
   *  tail too, so a collapsed card still says why — once. */
  private failed(path: string, error: string): OrchestrateAgentTree {
    const a = this.agents[path];
    const line = `ERROR: ${error}`;
    if (a.status === "error" && a.previewLines.at(-1) === line) return this;
    return this.put({ ...a, status: "error", previewLines: this.withPreview(a, line) });
  }

  /** The team was cut off or cancelled: every member still working
   *  ends with the reason. */
  private onTeamRunError(ev: RunErrorOrchestrateEvent): OrchestrateAgentTree {
    const members = new OrchestrateAgentPaths(this.agents, this.order).activeMembers(ev.agent_path);
    return members.reduce<OrchestrateAgentTree>((tree, path) => tree.failed(path, ev.error), this);
  }

  /** The team's run ended: a member it never heard from ends with it. */
  private onTeamCompleted(ev: AgentCompletedOrchestrateEvent): OrchestrateAgentTree {
    const members = new OrchestrateAgentPaths(this.agents, this.order).activeMembers(ev.agent_path);
    const status = ev.is_error ? "error" : "done";
    return members.reduce<OrchestrateAgentTree>(
      (tree, path) => tree.put({ ...tree.agents[path], status }),
      this,
    );
  }

  /** Close the call by tool id when there is one, else the last running
   *  call with the same name. */
  private completeTool(
    tools: OrchestrateToolCall[],
    ev: ToolCompletedOrchestrateEvent,
  ): OrchestrateToolCall[] {
    const lastIndex = (pred: (t: OrchestrateToolCall) => boolean): number => {
      for (let i = tools.length - 1; i >= 0; i--) if (pred(tools[i])) return i;
      return -1;
    };
    let i = ev.tool_call_id ? lastIndex((t) => t.toolCallId === ev.tool_call_id) : -1;
    if (i < 0) i = lastIndex((t) => t.tool === ev.tool && t.status === "running");
    if (i < 0) return tools.slice();
    const next = tools.slice();
    // The whole output when the backend sends it; the preview otherwise.
    const output = ev.output || ev.result;
    next[i] = { ...tools[i], status: ev.is_error ? "error" : "done", result: toolOutputForDisplay(output) };
    return next;
  }

  private withPreview(agent: OrchestrateAgent, line: string): string[] {
    return [...agent.previewLines, line].slice(-PREVIEW_WINDOW);
  }
}

/** A paused agent that works again was answered: it runs. */
function resumed(agent: OrchestrateAgent): OrchestrateAgent["status"] {
  return agent.status === "paused" ? "running" : agent.status;
}
