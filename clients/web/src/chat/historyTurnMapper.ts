/**
 * Turns a persisted history turn back into the item the live stream
 * would have produced.
 */

import type {
  AssistantTurn,
  HistoryTurn,
  PlanTurn,
  StatsTurn,
  TeamTurn,
  ThinkingTurn,
  ToolTurn,
  UserShellTurn,
  UserTurn,
  VisualizationTurn,
  WorkflowTurn,
} from "../protocol/historyTurns";
import { parseOrchestrateEvent } from "../protocol/orchestrateEvents";
import { parseWorkflowEvent, type WorkflowEvent } from "../protocol/workflowEvents";
import { specIssueText } from "../components/jsonRender/specIntegrity";
import type { ChatItem, StatsItem } from "./chatItem";
import type { ChatItemFactory } from "./chatItemFactory";
import { OrchestrateAgentTree } from "./orchestrateAgentTree";
import { PlanTaskList } from "./planTasks";
import { estimateTokens } from "./runCompletion";
import { UserMessageText } from "./userMessageText";
import { toolOutputForDisplay } from "./toolOutput";
import { WorkflowRunModel } from "./workflowRun";
import { pruneSpec } from "./visualizationStream";

type Mappers = {
  [K in HistoryTurn["role"]]?: (turn: Extract<HistoryTurn, { role: K }>) => ChatItem | null;
};

const PLAN_STATES = ["pending", "approved", "dismissed"] as const;

export class HistoryTurnMapper {
  private readonly mappers: Mappers = {
    user: (turn) => this.fromUser(turn),
    assistant: (turn) => this.fromAssistant(turn),
    thinking: (turn) => this.fromThinking(turn),
    tool: (turn) => this.fromTool(turn),
    plan: (turn) => this.fromPlan(turn),
    visualization: (turn) => this.fromVisualization(turn),
    team: (turn) => this.fromTeam(turn),
    workflow: (turn) => this.fromWorkflow(turn),
    user_shell: (turn) => this.fromUserShell(turn),
  };

  constructor(private readonly items: ChatItemFactory) {}

  /** The item for ``turn``, or ``null`` when nothing is left to show
   *  or the role is not rendered (``stats`` goes through ``stats``). */
  map(turn: HistoryTurn): ChatItem | null {
    const mapTurn = this.mappers[turn.role] as ((turn: HistoryTurn) => ChatItem | null) | undefined;
    return mapTurn ? mapTurn(turn) : null;
  }

  /** {@link map}, for history the backend already holds: a user
   *  message is stamped with its run and as persisted, so editing or
   *  deleting it truncates the backend's copy too. */
  mapPersisted(turn: HistoryTurn): ChatItem | null {
    const item = this.map(turn);
    if (item?.kind !== "user" || !turn.run_id) return item;
    return { ...item, runId: turn.run_id, persisted: true };
  }

  /** ``visibleOutText`` is the reply text the run rendered. Thinking is
   *  not restored, and no ``count_context_tokens`` will follow, so the
   *  line lands corrected with no think estimate. */
  stats(turn: StatsTurn, visibleOutText: string): StatsItem {
    return this.items.stats({
      runId: turn.run_id,
      inputTokens: turn.input_tokens,
      outputTokens: turn.output_tokens,
      reasoningTokens: turn.reasoning_tokens,
      visibleThinkTokens: 0,
      visibleOutTokens: estimateTokens(visibleOutText),
      duration: turn.duration,
      corrected: true,
    });
  }

  private fromUser(turn: UserTurn): ChatItem | null {
    const text = new UserMessageText(turn.content).visible();
    if (!text) return null;
    const message = new UserMessageText(text);
    if (message.isLoopIteration()) return this.items.loop(text);
    // A scheduled run's opening prompt reads as what the task asks.
    const scheduled = message.scheduledRun();
    if (scheduled !== null) return scheduled ? this.items.user(scheduled) : null;
    const posted = message.extensionMessage();
    return posted ? this.items.user(posted.body, posted.from) : this.items.user(text);
  }

  private fromAssistant(turn: AssistantTurn): ChatItem | null {
    const text = UserMessageText.stripThinkBlocks(turn.content);
    return text ? this.items.assistant(text) : null;
  }

  private fromThinking(turn: ThinkingTurn): ChatItem | null {
    const text = turn.content.trim();
    return text ? this.items.thinking(text) : null;
  }

  /** Already complete: history keeps no diff rows, but an edit keeps
   *  its change. */
  private fromTool(turn: ToolTurn): ChatItem {
    return {
      kind: "tool",
      id: this.items.ids.next(),
      runId: turn.run_id,
      name: turn.name,
      args: turn.args,
      status: turn.is_rejected ? "rejected" : turn.is_error ? "error" : "done",
      result: toolOutputForDisplay(turn.content),
      isError: turn.is_error,
      diffRows: null,
      toolCallId: turn.tool_call_id || undefined,
      toolName: turn.tool_name || undefined,
      edit: turn.edit,
    };
  }

  /** The card the ``$`` line drew, ended as it ended. */
  private fromUserShell(turn: UserShellTurn): ChatItem {
    return { ...this.items.shell(turn.command), output: turn.output, exitCode: turn.exit_code };
  }

  private fromPlan(turn: PlanTurn): ChatItem | null {
    const plan = turn.plan.trim();
    if (!plan) return null;
    return this.items.plan({
      plan,
      tasks: PlanTaskList.parse(turn.tasks).tasks,
      runId: turn.run_id,
      state: PLAN_STATES.find((s) => s === turn.state) ?? "pending",
    });
  }

  /** The card the live ``orchestrate_event`` pushes drew, folded from
   *  the same events through the same tree; its run is over, so it does
   *  not spin. Nothing to draw (no event this client reads) is no card. */
  private fromTeam(turn: TeamTurn): ChatItem | null {
    let tree = OrchestrateAgentTree.empty(this.items.ids);
    let cardId = turn.card_id;
    for (const raw of turn.events) {
      const envelope = parseOrchestrateEvent(raw);
      if (!envelope) continue;
      cardId ||= envelope.cardId;
      tree = tree.apply(envelope.event);
    }
    if (tree.order.length === 0) return null;
    return { ...this.items.orchestrate(cardId, tree), streaming: false };
  }

  /** The card the live stream drew, folded back from the persisted
   *  spec. The persisted spec is the one the visualizer emitted, so
   *  it is pruned to what the renderer can walk and its gaps are said
   *  on the card — the same a live card says (R666). */
  private fromVisualization(turn: VisualizationTurn): ChatItem | null {
    if (!turn.spec_id || !turn.spec || typeof turn.spec !== "object") return null;
    const spec = pruneSpec(turn.spec) ?? turn.spec;
    const notices = specIssueText(turn.spec);
    return this.items.visualization({
      spec,
      title: turn.title,
      sourceAgent: turn.source_agent,
      specId: turn.spec_id,
      fromExtension: turn.extension_id || undefined,
      ...(notices.length > 0 ? { notices } : {}),
    });
  }

  /** The run card the live ``workflow_event`` pushes drew, folded from
   *  the same tape through the same model. Nothing to draw (no event
   *  this client reads) is no card. */
  private fromWorkflow(turn: WorkflowTurn): ChatItem | null {
    const events: WorkflowEvent[] = [];
    for (const raw of turn.events) {
      const event = parseWorkflowEvent(raw);
      if (event) events.push(event);
    }
    const run = WorkflowRunModel.fromEvents(events);
    if (!run) return null;
    return { kind: "workflow", id: this.items.ids.next(), run: run.state };
  }
}
