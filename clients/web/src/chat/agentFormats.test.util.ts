/**
 * A window's chat, wired the way ``useChatController`` wires it, for
 * tests that feed it what the backend sends and read back how the
 * transcript groups it.
 *
 * The run's own frames go through the {@link StreamEventRouter}, the
 * broadcasts (pushes, another window's run) through the
 * {@link MirrorEventRouter} and its {@link PushChannelRouter}, and a
 * reopened chat through the {@link HistoryLoader} — the same objects the
 * app builds, over a plain array.
 *
 * The payload builders are igni-core's own shapes: ``orchestrate_event``
 * pushes are ``OrchestrateEvent.model_dump(by_alias=True,
 * exclude_none=True)`` (``core/tools/orchestrate_events.py``), workflow
 * pushes the runner's envelopes (``backend/workflow_runtime.mjs``), and
 * the run frames ``protocol/schemas/be_events.py``.
 */

import { vi } from "vitest";

import type { ServerMessage } from "../protocol/messages";
import type { ChatItem, OrchestrateItem, ToolItem } from "./chatItem";
import { HistoryLoader } from "./historyLoader";
import { HistoryTurnMapper } from "./historyTurnMapper";
import { HitlRequests, type OpenApprovals } from "./hitlRequests";
import { MirrorEventRouter } from "./mirrorEventRouter";
import { type AgentCard, TeamPanel } from "./orchestratePanel";
import { PushChannelRouter } from "./pushChannelRouter";
import type { RunPhase } from "./runPhase";
import { SentMessages } from "./sentMessages";
import { StreamEventRouter } from "./streamEventRouter";
import { ArrayTranscript } from "./transcriptView.test.util";

/** One ``orchestrate_event`` payload: the event's own fields, and the
 *  card it is stamped with. */
export type OrchestratePayload = Record<string, unknown> & { type: string; agent_path: string };

/** The orchestrate events of one spawn, stamped with its card. */
export class SpawnTape {
  readonly events: OrchestratePayload[] = [];

  constructor(readonly cardId: string) {}

  private add(event: OrchestratePayload): OrchestratePayload {
    const stamped = { ...event, card_id: this.cardId };
    this.events.push(stamped);
    return stamped;
  }

  /** ``SpawnHooks.emit_agent_started``: a spawn announces its agent by
   *  name, with no parent, nested or not. A team member's start names
   *  its whole path and the team as parent. */
  started(agentPath: string, agent: string, extra: { parent?: string; run_id?: string; task?: string } = {}) {
    return this.add({ type: "agent_started", agent_path: agentPath, agent, ...extra });
  }

  tool(agentPath: string, tool: string, toolCallId: string, args = "") {
    return this.add({ type: "tool_started", agent_path: agentPath, tool, tool_call_id: toolCallId, args });
  }

  toolDone(agentPath: string, tool: string, toolCallId: string, result: string, isError = false) {
    return this.add({
      type: "tool_completed",
      agent_path: agentPath,
      tool,
      tool_call_id: toolCallId,
      result,
      is_error: isError,
    });
  }

  preview(agentPath: string, text: string) {
    return this.add({ type: "content_preview", agent_path: agentPath, text });
  }

  paused(agentPath: string, count = 1) {
    return this.add({ type: "agent_paused", agent_path: agentPath, count });
  }

  runError(agentPath: string, error: string) {
    return this.add({ type: "run_error", agent_path: agentPath, error });
  }

  completed(agentPath: string, isError = false, tokens = { input_tokens: 0, output_tokens: 0, reasoning_tokens: 0 }) {
    return this.add({ type: "agent_completed", agent_path: agentPath, is_error: isError, ...tokens });
  }

  taskCreated(agentPath: string, title: string, assignee = "") {
    return this.add({ type: "task_created", agent_path: agentPath, title, assignee });
  }

  taskUpdated(agentPath: string, status: string) {
    return this.add({ type: "task_updated", agent_path: agentPath, status });
  }
}

/** The frames of one top-level run, as ``be_events.py`` writes them.
 *  ``id`` is the client's stream id: the run's own frames carry it. */
export class RunTape {
  constructor(
    readonly runId: string,
    readonly streamId: string = runId,
  ) {}

  started(): ServerMessage {
    return { type: "run_started", id: this.streamId, run_id: this.runId, parent_run_id: null, agent_name: "igni", model: "m" } as ServerMessage;
  }

  tool(toolName: string, friendly: string, args: string, runId = this.runId): ServerMessage {
    return { type: "tool_started", id: this.streamId, run_id: runId, tool_name: toolName, friendly_name: friendly, args_summary: args } as ServerMessage;
  }

  toolDone(result: string, opts: { isError?: boolean; runId?: string } = {}): ServerMessage {
    return {
      type: "tool_completed",
      id: this.streamId,
      run_id: opts.runId ?? this.runId,
      summary: result.split("\n")[0],
      full_result: result,
      has_markup: false,
      diff_rows: null,
      is_error: !!opts.isError,
    } as ServerMessage;
  }

  toolError(error: string, runId = this.runId): ServerMessage {
    return { type: "tool_error", id: this.streamId, run_id: runId, error } as ServerMessage;
  }

  text(text: string): ServerMessage {
    return { type: "content_delta", id: this.streamId, text } as ServerMessage;
  }

  paused(requirements: { requirement_id: string; agent_path: string[] }[]): ServerMessage {
    return {
      type: "run_paused",
      id: this.streamId,
      run_id: this.runId,
      requirements: requirements.map((r) => ({
        type: "hitl_request",
        tool_name: "run_shell_command",
        friendly_name: "Bash",
        tool_args: {},
        details: "",
        ...r,
      })),
    } as ServerMessage;
  }

  done(): ServerMessage[] {
    return [
      { type: "streaming_done", id: this.streamId, run_id: this.runId } as ServerMessage,
      {
        type: "run_completed",
        id: this.streamId,
        run_id: this.runId,
        parent_run_id: null,
        input_tokens: 100,
        output_tokens: 20,
        reasoning_tokens: 0,
        duration: 1,
      } as ServerMessage,
    ];
  }

  /** The same frames as a broadcast another window's run sends: no id. */
  static broadcast(m: ServerMessage): ServerMessage {
    const { id: _id, ...rest } = m as ServerMessage & { id?: string };
    return rest as ServerMessage;
  }
}

/** A ``workflow_event`` envelope, numbered in the runner's order. */
export class WorkflowTape {
  readonly events: Record<string, unknown>[] = [];
  private seq = 0;

  constructor(
    readonly workflowRunId: string,
    readonly name: string,
  ) {}

  emit(type: string, payload: Record<string, unknown> = {}): Record<string, unknown> {
    const ev = { workflow_run_id: this.workflowRunId, name: this.name, ts: 1_000 + this.seq, seq: this.seq++, type, payload };
    this.events.push(ev);
    return ev;
  }
}

/** One window's chat over a plain array. */
export class ChatHarness {
  readonly t = new ArrayTranscript();
  readonly approvals: { open: OpenApprovals } = { open: null };
  readonly hitl = new HitlRequests((next) => {
    this.approvals.open = typeof next === "function" ? next(this.approvals.open) : next;
  });
  private readonly phase = { current: "streaming" as RunPhase };
  private readonly run = {
    runPhaseRef: this.phase,
    setRunPhase: (p: RunPhase) => {
      this.phase.current = p;
    },
    autoAcceptForRunRef: { current: false },
  };
  readonly stream: StreamEventRouter;
  readonly mirror: MirrorEventRouter;

  constructor() {
    const view = this.t.view;
    const shell = { setStatus: vi.fn(), refreshStatus: vi.fn(async () => {}), refreshSessions: vi.fn(async () => {}) };
    const pushRouter = new PushChannelRouter({
      windowModel: { clientId: "w1", applyPush: vi.fn() },
      chatItems: view.chatItems,
      transcript: view.transcript,
      setItems: (next) => view.edit(typeof next === "function" ? next : () => next),
      setStatus: vi.fn(),
      notifier: { notify: vi.fn(async () => {}) },
      host: { openExternal: vi.fn(async () => true) },
      refreshSessions: vi.fn(async () => {}),
      events: { dispatchEvent: vi.fn(() => true) },
    });
    this.stream = new StreamEventRouter({
      client: { rpc: vi.fn(async () => 0) } as never,
      view,
      hitl: this.hitl,
      run: this.run,
      shell,
      revertAutoAccept: vi.fn(),
    });
    this.mirror = new MirrorEventRouter({
      client: { clientId: "w1" },
      view,
      hitl: this.hitl,
      run: this.run,
      shell,
      pushRouter,
      sent: new SentMessages(view),
    });
  }

  /** The person's message, as the submitter paints it. */
  say(text: string): void {
    this.t.view.append(this.t.view.chatItems.user(text));
  }

  /** Frames of this window's own run. */
  runs(...frames: (ServerMessage | ServerMessage[])[]): void {
    for (const m of frames.flat()) this.stream.route(m);
  }

  /** Broadcast frames: another window's run, or the backend's pushes. */
  observes(...frames: (ServerMessage | ServerMessage[])[]): void {
    for (const m of frames.flat()) this.mirror.route(m);
  }

  /** One push on ``channel``, as the backend sends it to every window. */
  push(channel: string, ...payloads: Record<string, unknown>[]): void {
    for (const payload of payloads) {
      this.mirror.route({ type: "push_notification", channel, payload } as ServerMessage);
    }
  }

  /** Reopen the chat: its ``get_chat_history`` turns, mapped by the app's loader. */
  async reopen(turns: Record<string, unknown>[]): Promise<void> {
    const factory = this.t.view.chatItems;
    const client = { rpc: vi.fn(async (method: string) => (method === "get_chat_history" ? turns : [])) };
    const loader = new HistoryLoader(client as never, new HistoryTurnMapper(factory), factory);
    this.t.view.showHistory(await loader.load("s1"));
  }

  get items(): ChatItem[] {
    return this.t.items;
  }

  cards(): OrchestrateItem[] {
    return this.items.filter((it): it is OrchestrateItem => it.kind === "orchestrate");
  }

  card(cardId: string): OrchestrateItem {
    const card = this.cards().find((c) => c.cardId === cardId);
    if (!card) throw new Error(`no card ${cardId}`);
    return card;
  }

  /** The single-agent forms a card stacks, in order. */
  forms(cardId: string): readonly AgentCard[] {
    return TeamPanel.of(this.card(cardId)).cards;
  }

  /** The top-level tool cards, in order. */
  tools(): ToolItem[] {
    return this.items.filter((it): it is ToolItem => it.kind === "tool");
  }
}

/** A form's tool calls as ``name → result``, the way its timeline lists them. */
export function callsOf(form: AgentCard): string[] {
  return form.agent.tools.map((t) => `${t.tool}:${t.status}:${t.result}`);
}
