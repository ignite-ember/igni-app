/**
 * Acts on one event of a stream this view started (a run, a HITL
 * resume): one method per event type that needs more than rendering,
 * picked from a table. Everything else is rendered into the transcript.
 *
 * Built once per window from collaborators that never change, so the
 * stream callbacks that reach it can never see a stale value.
 */

import { PhoneSignature } from "./phoneSignature";
import type { IgniClient } from "../protocol/client";
import type {
  CommandResult,
  ContentDelta,
  ErrorMessage,
  ReasoningStarted,
  RunCompleted,
  RunPaused,
  RequirementResolved,
  RunStarted,
  ServerMessage,
  ToolStarted,
} from "../protocol/messages";
import { ContextTokenCount } from "../protocol/rpcResults";
import type { HitlRequests } from "./hitlRequests";
import type { ShellPort } from "./shellPort";
import type { TranscriptView } from "./transcriptView";
import type { RunControls } from "./useRunPhase";

export interface StreamEventRouterDeps {
  client: Pick<IgniClient, "rpc">;
  view: TranscriptView;
  hitl: HitlRequests;
  run: Pick<RunControls, "setRunPhase" | "runPhaseRef" | "autoAcceptForRunRef">;
  shell: Pick<ShellPort, "setStatus" | "refreshStatus" | "refreshSessions">;
  /** Turn acceptEdits back off, silently (no typed command in the chat). */
  revertAutoAccept: () => void;
}

type ServerMessageType = ServerMessage["type"];
type StreamRoutes = {
  [K in ServerMessageType]?: (m: Extract<ServerMessage, { type: K }>) => void;
};

export class StreamEventRouter {
  private readonly routes: StreamRoutes = {
    streaming_done: () => this.onContentDone(),
    run_paused: (m) => this.onPaused(m),
    // On the run stream, where the safety check's question was raised.
    requirement_details: (m) => this.deps.hitl.addDetails(m),
    requirement_resolved: (m) => this.onResolved(m),
    error: (m) => this.onError(m),
    status_update: (m) => this.deps.shell.setStatus(m),
    command_result: (m) => this.onCommandResult(m),
    run_started: (m) => this.onRunStarted(m),
    run_completed: (m) => this.onRunCompleted(m),
    content_delta: (m) => this.onWork(m),
    tool_started: (m) => this.onWork(m),
    reasoning_started: (m) => this.onWork(m),
  };

  constructor(private readonly deps: StreamEventRouterDeps) {}

  route(m: ServerMessage): void {
    const handler = this.routes[m.type] as ((m: ServerMessage) => void) | undefined;
    if (handler) handler(m);
    else this.deps.view.apply(m);
  }

  /** Content has ended; the backend's tail (memory, compression) still
   *  drains, which ``finalizing`` keeps the indicator up through. A run
   *  already paused on an approval stays paused: ``streaming_done`` comes
   *  first on the wire, but the pause is what the run is in. */
  private onContentDone(): void {
    if (this.deps.run.runPhaseRef.current !== "awaiting_approval")
      this.deps.run.setRunPhase("finalizing");
    const autoAccept = this.deps.run.autoAcceptForRunRef;
    if (autoAccept.current) {
      autoAccept.current = false;
      this.deps.revertAutoAccept();
    }
  }

  /** The run works again after its content ended: the backend sends
   *  ``streaming_done`` before every pause, and resumes a pause the
   *  permission policy answers by itself. The run is replying, not
   *  finalizing — Stop shows and a new message queues behind it. Not
   *  after a cancel or an error: those are this view's last word. */
  private onWork(m: ContentDelta | ToolStarted | ReasoningStarted): void {
    const phase = this.deps.run.runPhaseRef.current;
    if (phase === "finalizing" || phase === "done") this.deps.run.setRunPhase("streaming");
    this.deps.view.apply(m);
  }

  private onCommandResult(m: CommandResult): void {
    const text = m.display_content || m.content;
    if (!text) return;
    const { view } = this.deps;
    view.append(m.kind === "error" ? view.chatItems.error(text) : view.chatItems.assistant(text));
  }

  /** The run waits on the person: the dialog opens, the phase says so
   *  (the indicator, and Stop in place of Send), and the form of each
   *  sub-agent that asked shows it waiting. */
  private onPaused(m: RunPaused): void {
    this.deps.hitl.show(m.requirements);
    this.deps.run.setRunPhase("awaiting_approval");
    const asking = m.requirements.flatMap((r) => (r.agent_path?.length ? [r.agent_path.join(".")] : []));
    if (asking.length) this.deps.view.update((t) => t.pauseAgents(asking));
  }

  /** One approval was answered without this dialog (a mode change to
   *  Auto releases the waiting ones): its banner closes, and once none
   *  is left the run streams on. One allowed with the person's own
   *  arguments says so in the transcript, with what changed. */
  private onResolved(m: RequirementResolved): void {
    const { hitl, run, view } = this.deps;
    if (m.edited) {
      const req = hitl.answered(m.requirement_id);
      view.append(view.chatItems.info(editedNote(req?.friendly_name || req?.tool_name || "", m)));
    }
    hitl.resolved(m.requirement_id);
    if (!hitl.open && run.runPhaseRef.current === "awaiting_approval") run.setRunPhase("streaming");
  }

  /** ``edit_refused`` or ``signature_required``: the backend answered
   *  nothing of the dialog's answer, so its requests wait again, the
   *  edited ones saying why. Any other error is the transcript's. */
  private onError(m: ErrorMessage): void {
    const { hitl, run, view } = this.deps;
    // A refused answer answered nothing: its approvals wait again.
    if ((m.code === "edit_refused" || m.code === PhoneSignature.REFUSED) && hitl.refused(m.text)) {
      run.setRunPhase("awaiting_approval");
      return;
    }
    view.apply(m);
  }

  /** The backend confirmed the run is live. A top-level run starting
   *  means any approval still on screen is gone on the backend: a new
   *  message closes the run that stood paused and drops its approvals
   *  before the new run starts (igni-core ``_close_abandoned_pause``), so
   *  the dialog's answers would only fail with "Unknown requirement". */
  private onRunStarted(m: RunStarted): void {
    this.deps.run.setRunPhase("streaming");
    if (!m.parent_run_id) this.deps.hitl.clear();
    this.deps.view.apply(m);
  }

  private onRunCompleted(m: RunCompleted): void {
    this.deps.view.apply(m);
    if (m.parent_run_id || !m.run_id) return;
    const runId = m.run_id;
    // The terminal transition, even from ``finalizing``.
    this.deps.run.setRunPhase("done");
    // Persisted now: an edit or delete of its user message truncates
    // the backend's copy instead of trimming locally.
    this.deps.view.update((t) => t.markRunPersisted(runId));
    // The session row exists from the first message on, so a new
    // session appears in ``list_sessions`` only now.
    void this.deps.shell.refreshSessions();
    void this.correctStats(runId);
  }

  /** Agno's ``input_tokens`` sums every model iteration, 2-3x the real
   *  session on multi-step turns; the stats line gets the real count. */
  private async correctStats(runId: string): Promise<void> {
    let ctx = 0;
    try {
      ctx = ContextTokenCount.parse(await this.deps.client.rpc<unknown>("count_context_tokens"));
    } catch {
      return; // the un-corrected number beats none
    }
    if (!ctx) return;
    this.deps.view.update((t) => t.correctStats(runId, ctx));
    // The same RPC latched the count into the backend: show it now.
    void this.deps.shell.refreshStatus();
  }
}

/** How long one value may read in the note before it is cut. */
const NOTE_VALUE_CHARS = 80;

/** One argument's value as the note shows it. */
function noteValue(v: unknown): string {
  const text = typeof v === "string" ? v : JSON.stringify(v) ?? "";
  return text.length > NOTE_VALUE_CHARS ? `${text.slice(0, NOTE_VALUE_CHARS - 1)}…` : text;
}

/** "You allowed Update document with changes: owner: a → b", one line per
 *  argument that changed (added or removed ones too). */
export function editedNote(tool: string, m: Pick<RequirementResolved, "original_args" | "edited_args">): string {
  const before = m.original_args ?? {};
  const after = m.edited_args ?? {};
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]),
  );
  const head = `You allowed ${tool || "the call"} with changes`;
  if (!names.length) return `${head}.`;
  const lines = names.map((k) => {
    const was = k in before ? noteValue(before[k]) : "(none)";
    const now = k in after ? noteValue(after[k]) : "(removed)";
    return `${k}: ${was} → ${now}`;
  });
  return `${head}:\n${lines.join("\n")}`;
}
