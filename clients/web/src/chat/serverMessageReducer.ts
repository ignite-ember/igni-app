/**
 * Folds one streamed run event into the transcript.
 */

import type {
  ContentDelta,
  ErrorMessage,
  Info,
  RunError,
  RunStarted,
  ServerMessage,
  StreamingDone,
  ToolCompleted,
  ToolError,
  ToolStarted,
} from "../protocol/messages";
import type { ChatItem, ToolItem, UserItem } from "./chatItem";
import type { ChatTranscript, ItemAt } from "./chatTranscript";
import { InjectedUserNote } from "./injectedUserNote";
import { RunCompletion } from "./runCompletion";
import { toolOutputForDisplay } from "./toolOutput";

/** A message type with no handler (``model_completed`` among them:
 *  per-step totals re-count the whole context) leaves the transcript
 *  as it is. */
type Handlers = {
  [K in ServerMessage["type"]]?: (msg: Extract<ServerMessage, { type: K }>) => ChatTranscript;
};

const isRunningTool = (it: ChatItem): it is ToolItem =>
  it.kind === "tool" && it.status === "running";

/** A call found for a result, in the transcript it was found in — the
 *  reducer's own, or that one with the call's new card appended. */
interface CallAt {
  transcript: ChatTranscript;
  index: number;
  item: ToolItem;
}

export class ServerMessageReducer {
  private readonly handlers: Handlers = {
    content_delta: (msg) => this.onContentDelta(msg),
    tool_started: (msg) => this.onToolStarted(msg),
    tool_completed: (msg) => this.onToolCompleted(msg),
    tool_error: (msg) => this.onToolError(msg),
    run_started: (msg) => this.onRunStarted(msg),
    streaming_done: (msg) => this.onStreamingDone(msg),
    run_completed: (msg) => new RunCompletion(this.transcript, msg).apply(),
    run_error: (msg) => this.onRunError(msg),
    info: (msg) => this.onInfo(msg),
    error: (msg) => this.onError(msg),
  };

  constructor(private readonly transcript: ChatTranscript) {}

  apply(msg: ServerMessage): ChatTranscript {
    const handle = this.handlers[msg.type] as ((msg: ServerMessage) => ChatTranscript) | undefined;
    return handle ? handle(msg) : this.transcript;
  }

  /** The BE has already split think tags out; route by its flag. */
  private onContentDelta(msg: ContentDelta): ChatTranscript {
    return this.transcript.appendText(msg.text, !!msg.is_thinking);
  }

  private onToolStarted(msg: ToolStarted): ChatTranscript {
    return this.transcript.append(this.transcript.factory.runningTool(msg));
  }

  private onToolCompleted(msg: ToolCompleted): ChatTranscript {
    const call = this.callOf(msg);
    if (!call) return this.transcript;
    const raw = msg.full_result || msg.summary;
    const done = call.transcript.replaceAt(call.index, {
      ...call.item,
      status: msg.is_rejected ? "rejected" : msg.is_error ? "error" : "done",
      result: toolOutputForDisplay(raw),
      isError: msg.is_error,
      diffRows: msg.diff_rows ?? null,
    });
    return this.takeInjected(done, raw, call.index, call.item.runId);
  }

  /**
   * The call a result is for. One naming its call id goes to the card
   * with that id; else to the oldest card still running in its run that
   * has no id (started by an older backend); else it is a call this
   * window never saw start — begun before a reload — and gets a card of
   * its own, named for the tool. One naming no id is placed by
   * {@link runningToolOf}.
   */
  private callOf(msg: ToolCompleted | ToolError): CallAt | null {
    const t = this.transcript;
    const id = msg.tool_call_id;
    if (!id) {
      const hit = this.runningToolOf(msg.run_id);
      return hit ? { transcript: t, ...hit } : null;
    }
    const byId = t.lastWhere((it): it is ToolItem => it.kind === "tool" && it.toolCallId === id);
    if (byId) return { transcript: t, ...byId };
    const index = t.items.findIndex((it) => isRunningTool(it) && !it.toolCallId && it.runId === msg.run_id);
    const unnamed = t.items[index];
    if (unnamed?.kind === "tool") return { transcript: t, index, item: unnamed };
    const card = t.factory.unseenTool(msg.run_id, msg.tool_name ?? "", id);
    const withCard = t.append(card);
    return { transcript: withCard, index: withCard.items.indexOf(card), item: card };
  }

  /** The tool call carried queued messages to the model: they are sent
   *  now, right after it. */
  private takeInjected(t: ChatTranscript, result: string, index: number, runId: string): ChatTranscript {
    const note = InjectedUserNote.in(result);
    return note ? t.takeQueued(note.takenFrom(t.queuedTexts), index, runId) : t;
  }

  /**
   * The call a result closes: its run's oldest call still running —
   * Agno starts a turn's parallel calls together and reports their
   * results in the order it started them — else the latest running
   * call, for a result that names no run of a call on screen.
   */
  private runningToolOf(runId: string): ItemAt<ToolItem> | null {
    const items = this.transcript.items;
    const index = runId ? items.findIndex((it) => isRunningTool(it) && it.runId === runId) : -1;
    const item = items[index];
    if (item?.kind === "tool") return { index, item };
    return this.transcript.lastWhere(isRunningTool);
  }

  /** The call of ``runId`` that finished with ``error`` as its output:
   *  Agno follows a failed call's ``tool_completed`` with a
   *  ``tool_error`` saying the same thing. */
  private failedCall(runId: string, error: string): ItemAt<ToolItem> | null {
    const said = toolOutputForDisplay(error).trim();
    if (!said) return null;
    return this.transcript.lastWhere(
      (it): it is ToolItem =>
        it.kind === "tool" &&
        it.status !== "running" &&
        it.runId === runId &&
        toolOutputForDisplay(it.result).trim() === said,
      true,
    );
  }

  private onToolError(msg: ToolError): ChatTranscript {
    if (msg.tool_call_id) return this.onNamedToolError(msg);
    const failed = this.failedCall(msg.run_id, msg.error);
    if (failed) {
      if (failed.item.status === "error") return this.transcript;
      return this.transcript.replaceAt(failed.index, { ...failed.item, status: "error", isError: true });
    }
    const hit = this.runningToolOf(msg.run_id);
    if (!hit) return this.transcript.append(this.transcript.factory.error(msg.error));
    return this.transcript.replaceAt(hit.index, {
      ...hit.item,
      status: "error",
      result: msg.error,
      isError: true,
    });
  }

  /** A failure naming its call: the card with that id fails — keeping
   *  the output a ``tool_completed`` already gave it — or, for a call
   *  this window never saw start, a card of its own does. */
  private onNamedToolError(msg: ToolError): ChatTranscript {
    const call = this.callOf(msg);
    if (!call) return this.transcript;
    if (call.item.status === "error") return call.transcript;
    const running = call.item.status === "running";
    return call.transcript.replaceAt(call.index, {
      ...call.item,
      status: "error",
      result: running ? msg.error : call.item.result,
      isError: true,
    });
  }

  /** A sub-agent run gets an inline marker unless a live orchestrate
   *  card already shows it. A top-level run stamps its id and start
   *  time on the user message that has none yet — a queued message's,
   *  once its run is the one starting. */
  private onRunStarted(msg: RunStarted): ChatTranscript {
    const t = this.transcript;
    if (msg.parent_run_id) {
      const last = t.lastWhere(() => true)?.item;
      if (last?.kind === "orchestrate" && last.streaming) return t;
      return t.append(t.factory.agent(msg.agent_name));
    }
    return this.stamp(this.queuedRunStarting(msg.run_id), msg.run_id);
  }

  /** A top-level run that is not the latest message's own (it has a
   *  run, and this is a different one) is the queued message's: the
   *  tail's first message joins the transcript. */
  private queuedRunStarting(runId: string | undefined): ChatTranscript {
    const t = this.transcript;
    if (!runId || !t.hasQueued) return t;
    const latest = t.lastWhere((it): it is UserItem => it.kind === "user");
    if (latest && (!latest.item.runId || latest.item.runId === runId)) return t;
    return t.startQueued();
  }

  private stamp(t: ChatTranscript, runId: string | undefined): ChatTranscript {
    if (!runId) return t;
    const hit = t.lastWhere((it): it is UserItem => it.kind === "user" && !it.runId, true);
    if (!hit) return t;
    return t.replaceAt(hit.index, { ...hit.item, runId, startedAt: Date.now() });
  }

  private onStreamingDone(msg: StreamingDone): ChatTranscript {
    if (!msg.run_id) return this.transcript;
    const hit = this.transcript.runOwner(msg.run_id);
    if (!hit) return this.transcript;
    return this.transcript.replaceAt(hit.index, { ...hit.item, streamingEndedAt: Date.now() });
  }

  private onRunError(msg: RunError): ChatTranscript {
    return this.transcript.append(this.transcript.factory.error(msg.error));
  }

  private onInfo(msg: Info): ChatTranscript {
    return this.transcript.append(this.transcript.factory.info(msg.text));
  }

  private onError(msg: ErrorMessage): ChatTranscript {
    return this.transcript.append(this.transcript.factory.error(msg.text));
  }
}
