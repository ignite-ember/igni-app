/**
 * The conversation's item list, as an immutable value.
 *
 * Every method returns a new transcript, or ``this`` when nothing
 * changed, so ``setItems((prev) => transcript(prev).x().items)`` hands
 * React the same array and it skips the re-render.
 */

import type { ServerMessage } from "../protocol/messages";
import type { OrchestrateEventEnvelope } from "../protocol/orchestrateEvents";
import type { WorkflowEvent } from "../protocol/workflowEvents";
import type { AssistantInterrupted, ChatItem, OrchestrateItem, UserItem } from "./chatItem";
import type { ChatItemFactory } from "./chatItemFactory";
import { OrchestrateAgentTree } from "./orchestrateAgentTree";
import { NestedCardPlacement } from "./orchestrateCardPlacement";
import { ServerMessageReducer } from "./serverMessageReducer";
import { WorkflowRunModel } from "./workflowRun";

export interface ItemAt<T extends ChatItem> {
  index: number;
  item: T;
}

/** A queued message or its note: part of the queued tail. */
const isQueued = (it: ChatItem): boolean =>
  (it.kind === "user" || it.kind === "info") && it.queued === true;

export class ChatTranscript {
  constructor(
    readonly items: ChatItem[],
    readonly factory: ChatItemFactory,
  ) {}

  /**
   * Where the queued tail starts: the messages sent while a run was in
   * flight, with their notes. Everything the running turn still adds
   * (its text, tools, stats) goes above the tail, so a queued message
   * neither splits the reply it was sent during nor collects the next
   * run's text into that reply (R645). The tail's first message joins
   * the transcript when its own run starts ({@link startQueued}).
   */
  private get tailStart(): number {
    let i = this.items.length;
    while (i > 0 && isQueued(this.items[i - 1])) i--;
    return i;
  }

  get hasQueued(): boolean {
    return this.tailStart < this.items.length;
  }

  /** The tail's first message has started its run: it becomes an
   *  ordinary message and its note goes. */
  startQueued(): ChatTranscript {
    const start = this.tailStart;
    if (start === this.items.length) return this;
    const tail = this.items.slice(start);
    const first = tail.findIndex((it) => it.kind === "user");
    if (first < 0) return this.with(this.items.slice(0, start));
    let next = first + 1;
    while (next < tail.length && tail[next].kind !== "user") next++;
    const started = { ...tail[first], queued: undefined } as ChatItem;
    return this.with([...this.items.slice(0, start), started, ...tail.slice(next)]);
  }

  /** The queued messages' texts, oldest first. */
  get queuedTexts(): string[] {
    return this.items
      .slice(this.tailStart)
      .flatMap((it) => (it.kind === "user" ? [it.text] : []));
  }

  /** The running turn took in the ``count`` oldest queued messages at the
   *  item at ``index`` (a tool call): they join the transcript right
   *  after it, as the backend's history keeps them, owned by ``runId``,
   *  and their notes go. */
  takeQueued(count: number, index: number, runId: string): ChatTranscript {
    if (count <= 0) return this;
    const start = this.tailStart;
    const tail = this.items.slice(start);
    const taken: ChatItem[] = [];
    const left: ChatItem[] = [];
    let users = 0;
    for (const it of tail) {
      if (it.kind === "user") users++;
      if (users > count) left.push(it);
      else if (it.kind === "user") taken.push({ ...it, queued: undefined, runId: runId || undefined });
    }
    const main = this.items.slice(0, start);
    return this.with([...main.slice(0, index + 1), ...taken, ...main.slice(index + 1), ...left]);
  }

  /** The backend queued a message this view sent as a run: its bubble
   *  ``itemId`` moves to the end of the queued tail, with its note. */
  requeue(itemId: number, note: string): ChatTranscript {
    const at = this.items.findIndex((it) => it.id === itemId && it.kind === "user" && !it.queued);
    const item = this.items[at];
    if (item?.kind !== "user") return this;
    const queued: UserItem = { ...item, queued: true, runId: undefined, startedAt: undefined };
    const rest = this.with([...this.items.slice(0, at), ...this.items.slice(at + 1)]);
    return rest.with([...rest.items, queued, { ...this.factory.info(note), queued: true }]);
  }

  /** The user message that started run ``runId``: the first it owns (a
   *  message the run took in while working is owned by it too). */
  runOwner(runId: string): ItemAt<UserItem> | null {
    const index = this.items.findIndex((it) => it.kind === "user" && it.runId === runId);
    const item = this.items[index];
    return item?.kind === "user" ? { index, item } : null;
  }

  /** No run is in flight any more: whatever is still queued is an
   *  ordinary message, and the notes go. */
  settleQueued(): ChatTranscript {
    if (!this.hasQueued) return this;
    const start = this.tailStart;
    const settled = this.items
      .slice(start)
      .filter((it) => it.kind === "user")
      .map((it) => ({ ...it, queued: undefined }) as ChatItem);
    return this.with([...this.items.slice(0, start), ...settled]);
  }

  /** Stream text into the open bubble of its kind, or open one. */
  appendText(text: string, thinking: boolean): ChatTranscript {
    if (!text) return this;
    const at = this.tailStart - 1;
    const last = this.items[at];
    if (thinking && last?.kind === "thinking") {
      return this.replaceAt(at, { ...last, text: last.text + text });
    }
    if (!thinking && last?.kind === "assistant") {
      return this.replaceAt(at, { ...last, text: last.text + text });
    }
    return this.append(thinking ? this.factory.thinking(text) : this.factory.assistant(text));
  }

  /** The BE persisted ``runId``: its user messages can be truncated
   *  server-side. */
  markRunPersisted(runId: string): ChatTranscript {
    let next: ChatTranscript = this;
    this.items.forEach((item, index) => {
      if (item.kind === "user" && item.runId === runId && !item.persisted)
        next = next.replaceAt(index, { ...item, persisted: true });
    });
    return next;
  }

  /** Stamp the latest turn's assistant bubble, walking past the tool,
   *  thinking and agent items a stream can end on. */
  markInterrupted(reason: AssistantInterrupted): ChatTranscript {
    const hit = this.lastWhere((it) => it.kind === "assistant", true);
    if (!hit || hit.item.kind !== "assistant" || hit.item.interrupted === reason) return this;
    return this.replaceAt(hit.index, { ...hit.item, interrupted: reason });
  }

  /** The user message that started the run ``itemId`` belongs to. */
  precedingUserOf(itemId: number): UserItem | undefined {
    const target = this.lastWhere((it) => it.id === itemId);
    if (!target) return undefined;
    for (let i = target.index - 1; i >= 0; i--) {
      const it = this.items[i];
      if (it.kind === "user") return it;
    }
    return undefined;
  }

  /** The assistant text that closes the turn the ``stats`` item at
   *  ``index`` belongs to — what its copy-response button copies.
   *  Stops at the turn's user message. */
  assistantTextForStats(index: number): string | undefined {
    if (this.items[index]?.kind !== "stats") return undefined;
    for (let i = index - 1; i >= 0; i--) {
      const it = this.items[i];
      if (it.kind === "user") return undefined;
      if (it.kind === "assistant") return it.text;
    }
    return undefined;
  }

  /** Replace a run's billed input with the real session size. */
  correctStats(runId: string, contextTokens: number): ChatTranscript {
    if (!this.items.some((it) => it.kind === "stats" && it.runId === runId)) return this;
    return this.with(
      this.items.map((it) =>
        it.kind === "stats" && it.runId === runId
          ? { ...it, inputTokens: contextTokens, corrected: true }
          : it,
      ),
    );
  }

  applyServerMessage(msg: ServerMessage): ChatTranscript {
    return new ServerMessageReducer(this).apply(msg);
  }

  /** The card for a run ``run_workflow`` just started — unless its
   *  first event got here first and already opened it. */
  startWorkflow(name: string, workflowRunId: string): ChatTranscript {
    const open = this.items.some(
      (it) => it.kind === "workflow" && it.run.workflowRunId === workflowRunId,
    );
    return open ? this : this.append(this.factory.workflow(name, workflowRunId));
  }

  /** Fold into the run's card, opening one when this is the first
   *  event seen for it (a reload can race the optimistic card). */
  applyWorkflowEvent(ev: WorkflowEvent): ChatTranscript {
    const at = this.items.findIndex(
      (it) => it.kind === "workflow" && it.run.workflowRunId === ev.workflow_run_id,
    );
    const card = at >= 0 ? this.items[at] : this.factory.workflow(ev.name, ev.workflow_run_id, ev.ts);
    if (card.kind !== "workflow") return this;
    const next = { ...card, run: new WorkflowRunModel(card.run).apply(ev).state };
    return at >= 0 ? this.replaceAt(at, next) : this.append(next);
  }

  /** Fold into the card the envelope names, or the last active card
   *  when it names none; otherwise open a card. A card is live while its
   *  events arrive, and a nested spawn's card sits under its parent's. */
  applyOrchestrateEvent(envelope: OrchestrateEventEnvelope): ChatTranscript {
    const ids = this.factory.ids;
    const hit = this.orchestrateCard(envelope.cardId);
    if (!hit) {
      const tree = OrchestrateAgentTree.empty(ids).apply(envelope.event);
      const card = this.factory.orchestrate(envelope.cardId, tree);
      return this.append(card).placedUnderParent(card.id);
    }
    const tree = OrchestrateAgentTree.of(hit.item, ids);
    const next = tree.apply(envelope.event);
    if (next === tree) return this;
    const card = { ...hit.item, agents: next.agents, order: next.order, streaming: true };
    return this.replaceAt(hit.index, card).placedUnderParent(card.id);
  }

  /** The agents ``paths`` name wait on an approval: each one's form
   *  shows it, on whichever card it is. */
  pauseAgents(paths: readonly string[]): ChatTranscript {
    const ids = this.factory.ids;
    let next: ChatTranscript = this;
    this.items.forEach((item, index) => {
      if (item.kind !== "orchestrate") return;
      const tree = OrchestrateAgentTree.of(item, ids);
      const paused = paths.reduce((t, path) => t.pausedAt(path), tree);
      if (paused !== tree) next = next.replaceAt(index, { ...item, agents: paused.agents, order: paused.order });
    });
    return next;
  }

  /** The card with item id ``cardItemId``, under its parent's card. */
  private placedUnderParent(cardItemId: number): ChatTranscript {
    const items = new NestedCardPlacement(this.items).place(cardItemId);
    return items === this.items ? this : this.with(items);
  }

  replaceAt(index: number, item: ChatItem): ChatTranscript {
    const items = this.items.slice();
    items[index] = item;
    return this.with(items);
  }

  /** At the end, or above the queued tail for anything but a queued
   *  message or note. */
  append(item: ChatItem): ChatTranscript {
    const start = this.tailStart;
    if (isQueued(item) || start === this.items.length) return this.with([...this.items, item]);
    return this.insertAt(start, item);
  }

  insertAt(index: number, item: ChatItem): ChatTranscript {
    return this.with([...this.items.slice(0, index), item, ...this.items.slice(index)]);
  }

  /** The last item matching ``pred``. With ``stopAtUser`` the search
   *  ends at the first user message that does not match: the latest
   *  turn only. The queued tail is not searched: nothing has run there. */
  lastWhere<T extends ChatItem>(
    pred: (it: ChatItem) => it is T,
    stopAtUser?: boolean,
  ): ItemAt<T> | null;
  lastWhere(pred: (it: ChatItem) => boolean, stopAtUser?: boolean): ItemAt<ChatItem> | null;
  lastWhere(pred: (it: ChatItem) => boolean, stopAtUser = false): ItemAt<ChatItem> | null {
    for (let index = this.tailStart - 1; index >= 0; index--) {
      const item = this.items[index];
      if (pred(item)) return { index, item };
      if (stopAtUser && item.kind === "user") return null;
    }
    return null;
  }

  private orchestrateCard(cardId: string): ItemAt<OrchestrateItem> | null {
    const ids = this.factory.ids;
    if (!cardId) {
      return this.lastWhere(
        (it): it is OrchestrateItem =>
          it.kind === "orchestrate" && OrchestrateAgentTree.of(it, ids).isActive(),
      );
    }
    const index = this.items.findIndex((it) => it.kind === "orchestrate" && it.cardId === cardId);
    const item = this.items[index];
    return item?.kind === "orchestrate" ? { index, item } : null;
  }

  private with(items: ChatItem[]): ChatTranscript {
    return new ChatTranscript(items, this.factory);
  }
}
