/**
 * IgniClient — WebSocket protocol client for the igni backend.
 *
 * Responsibilities:
 *  - connect/reconnect to `python -m igni_core.backend --ws-port N`
 *  - correlate request/response pairs and streams via the `id` field
 *    ({@link ReplyCorrelator})
 *  - fan out uncorrelated events (status updates, push notifications)
 *  - the protocol messages igni's UI sends (runs, commands, HITL, …)
 *
 * Where to connect, and with which token, is {@link resolveWsUrl} and
 * {@link resolveWsToken}. The named RPCs (`search_chat`, `run_shell`, …)
 * and their typed answers are {@link BackendCalls}, reached as `calls`.
 */

import { BackendCalls } from "./backendCalls";
import { ExtensionCaller } from "./extensionCaller";
import { fe, type ClientMessage, type HITLDecision } from "./clientMessages";
import type { ServerMessage } from "./messages";
import { ReplyCorrelator, type StreamHandler } from "./replyCorrelator";
import { RPC_TIMEOUT_MS, type RpcCaller } from "./rpcCaller";
import { TypingThrottle } from "./typingThrottle";
import { resolveWsToken, resolveWsUrl, wsProtocols } from "./wsEndpoint";
import { SpanKind, type ClientSpan } from "../telemetry/clientSpan";
import { ClientTelemetry } from "../telemetry/clientTelemetry";

/**
 * An RPC the cloud gateway answered while it moved this window's session
 * to another node ("igni's connection was moved…"). Nothing failed: the
 * gateway reconnected behind the socket and the call can be made again
 * (design §4.3).
 */
export class ConnectionMovedError extends Error {
  readonly retryable = true;
  constructor(readonly detail: string) {
    super("igni's connection moved while this was in flight. Try again.");
    this.name = "ConnectionMovedError";
  }

  /** Whether an RPC error is the gateway's "moved" answer. */
  static matches(error: string): boolean {
    return /connection was moved/i.test(error);
  }
}

/** An RPC igni answered with an error: the sentence as the message, and
 *  the word a caller can branch on as ``code`` (``null`` from an older
 *  igni that sends none). */
export class RpcError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
  ) {
    super(message);
  }
}

export type ConnectionState =
  | "connecting"
  | "connected"
  | "disconnected"
  /** Displaced by a newer tab (close 1008); no auto-reconnect. */
  | "replaced";

export class IgniClient implements RpcCaller {
  private ws: WebSocket | null = null;
  private closed = false;
  private readonly replies = new ReplyCorrelator();
  /** Uncorrelated event listeners (status updates, pushes, HITL...). */
  private readonly eventListeners = new Set<StreamHandler>();
  private readonly stateListeners = new Set<(s: ConnectionState) => void>();
  private reconnectDelay = 500;
  /** The pending reconnect, cancelled by close() so a closed client opens no socket. */
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** Per-client counter behind {@link nextId}. */
  private idSeq = 0;
  private readonly typing = new TypingThrottle((text) => {
    try {
      this.send(fe.typing(text, this.clientId));
    } catch {
      /* disconnected — drafts are best-effort */
    }
  });

  /** The named backend calls, with typed answers. */
  readonly calls = new BackendCalls(this);

  /** This view's id from the BE's Welcome; used to skip our own echoes. */
  clientId = "";

  /** Bound session: stamped on outgoing messages, filters incoming events. Empty = BE default. */
  sessionId = "";

  /** How many times this client has become `connected`, counting each
   *  resync on the same socket (a second `welcome`). A frame keyed by it
   *  remounts after a node move, as after a reconnect. */
  generation = 0;

  /** Whether the current socket has had its `welcome`. */
  private welcomed = false;

  /** The window's telemetry (``telemetry/``): while it is on, a run, an
   *  RPC, a command and an approval are each a span, and the message
   *  that starts it carries the span's ``traceparent``. Off by default. */
  telemetry: ClientTelemetry | null = null;

  constructor(
    private readonly url: string = resolveWsUrl(),
    private readonly token: string = resolveWsToken(),
  ) {}

  connect(): void {
    this.cancelReconnect(); // a queued retry would open a second socket
    this.closed = false; // StrictMode remounts after close()
    // Drop the old socket first, or it can take the BE's single-client slot.
    const old = this.ws;
    if (old) {
      old.onopen = old.onmessage = old.onclose = old.onerror = null;
      try {
        old.close();
      } catch {
        /* already closed */
      }
    }

    this.emitState("connecting");
    const protocols = wsProtocols(this.token);
    const ws = protocols
      ? new WebSocket(this.url, protocols)
      : new WebSocket(this.url);
    this.ws = ws;
    // Handlers ignore events from a replaced socket.
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.reconnectDelay = 500;
      this.welcomed = false;
      this.emitState("connected");
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.dispatch(JSON.parse(ev.data as string) as ServerMessage);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.replies.failAll(new Error("connection closed"));
      // 1008: another tab took the slot; reconnecting would start a war.
      if (ev.code === 1008) {
        this.closed = true;
        this.emitState("replaced");
        return;
      }
      this.emitState("disconnected");
      if (!this.closed) {
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.connect();
        }, this.reconnectDelay);
        this.reconnectDelay = Math.min(this.reconnectDelay * 2, 5_000);
      }
    };
    ws.onerror = () => {
      // onclose follows; reconnect handled there.
    };
  }

  close(): void {
    this.closed = true;
    this.cancelReconnect();
    this.ws?.close();
  }

  onEvent(fn: StreamHandler): () => void {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }

  onStateChange(fn: (s: ConnectionState) => void): () => void {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  }

  // ── Core flows ────────────────────────────────────────────────────

  /** Send a user message, streaming its run to `onMessage` until `stream_end`.
   *  `force` supersedes interrupted rows (the Retry action); `signal` ends
   *  the stream early, for a message the backend queued instead of running. */
  runMessage(
    text: string,
    onMessage: StreamHandler,
    fileContents?: Record<string, string>,
    options: { force?: boolean; signal?: AbortSignal } = {},
  ): Promise<void> {
    const id = this.nextId("run");
    const span = this.telemetry?.start("run", SpanKind.CLIENT) ?? null;
    return this.timedStream(
      span,
      this.traced(fe.userMessage(text, id, this.clientId, fileContents, options), span),
      id,
      onMessage,
      options.signal,
    );
  }

  /** Queue a message while a run is in flight. Fire-and-forget. */
  queueMessage(text: string): void {
    this.send(fe.queueMessage(text, this.clientId));
  }

  /** Broadcast the composer draft, throttled by {@link TypingThrottle}. */
  sendTyping(text: string): void {
    this.typing.push(text);
  }

  /** Execute a slash command; request/reply, resolves with the CommandResult. */
  handleCommand(text: string): Promise<ServerMessage> {
    const id = this.nextId("cmd");
    const span =
      this.telemetry?.start("command", SpanKind.CLIENT, { "igni.command": IgniClient.commandName(text) }) ??
      null;
    return this.timedRequest(span, this.traced(fe.command(text, id), span), id);
  }

  /** Resolve a batch of HITL requirements; streams the resumed run. */
  resolveHitlBatch(
    decisions: HITLDecision[],
    onMessage: StreamHandler,
  ): Promise<void> {
    const id = this.nextId("hitl");
    const span =
      this.telemetry?.start("approval", SpanKind.CLIENT, { "igni.approval.decisions": decisions.length }) ??
      null;
    return this.timedStream(span, this.traced(fe.hitlResponseBatch(decisions, id), span), id, onMessage);
  }

  cancel(): void {
    this.send(fe.cancel());
  }

  /** Switch model — request/reply, resolves with the BE's Info ack. */
  switchModel(modelName: string): Promise<ServerMessage> {
    const id = this.nextId("model");
    return this.request(fe.modelSwitch(modelName, id), id);
  }

  cancelLogin(): void {
    this.send(fe.cancelLogin());
  }

  mcpToggle(serverName: string, connect: boolean): Promise<ServerMessage> {
    const id = this.nextId("mcp");
    return this.request(fe.mcpToggle(serverName, connect, id), id);
  }

  /** Generic RPC correlated by id: an `rpc_response` resolves to its result, a typed
   *  reply as itself. `T` is unchecked; parse answers via {@link BackendCalls}. */
  async rpc<T = unknown>(
    method: string,
    args: Record<string, unknown> = {},
    timeoutMs: number = RPC_TIMEOUT_MS,
    /** Asking extension, omitted for igni's own UI; set via {@link asExtension}. */
    caller?: string,
  ): Promise<T> {
    const id = this.nextId("rpc");
    return this.rpcTo(id, fe.rpcRequest(method, args, id, caller), timeoutMs);
  }

  /** {@link rpc}, addressed to ``sessionId`` rather than the session this window is bound to. */
  async rpcInSession<T = unknown>(
    sessionId: string,
    method: string,
    args: Record<string, unknown> = {},
  ): Promise<T> {
    const id = this.nextId("rpc");
    const request = fe.rpcRequest(method, args, id);
    return this.rpcTo(id, sessionId ? { ...request, session_id: sessionId } : request, RPC_TIMEOUT_MS);
  }

  private async rpcTo<T>(id: string, request: ReturnType<typeof fe.rpcRequest>, timeoutMs: number): Promise<T> {
    const { method } = request;
    // The telemetry's own batches are never timed: each would make another.
    const span =
      method === ClientTelemetry.EXPORT_METHOD
        ? null
        : (this.telemetry?.start(`rpc ${method}`, SpanKind.CLIENT, {
            "rpc.system": "igni",
            "rpc.method": method,
          }) ?? null);
    const sent = this.traced(request, span);
    let reply: ServerMessage;
    try {
      reply = await this.replies.request(id, () => this.send(sent), timeoutMs, `RPC ${method} timed out`);
    } catch (e) {
      span?.fail(IgniClient.failureKind(e)).end();
      throw e;
    }
    if (reply.type !== "rpc_response") {
      span?.end();
      return reply as T;
    }
    if (reply.error) {
      span?.fail(reply.code || "error").end();
      if (ConnectionMovedError.matches(reply.error)) throw new ConnectionMovedError(reply.error);
      throw new RpcError(reply.error, reply.code ?? null);
    }
    span?.end();
    return reply.result as T;
  }

  /** This client speaking for one extension, so the BE can enforce its `permissions.rpc`. */
  asExtension(extensionId: string): ExtensionCaller {
    return new ExtensionCaller(this, extensionId);
  }

  // ── Internals ─────────────────────────────────────────────────────

  /** ``payload`` carrying ``span``'s ``traceparent``; as it is with no span. */
  private traced<P extends ClientMessage>(payload: P, span: ClientSpan | null): P {
    return span ? { ...payload, traceparent: span.traceparent() } : payload;
  }

  /** A request/reply, timed by ``span`` when there is one. */
  private async timedRequest(span: ClientSpan | null, payload: ClientMessage, id: string): Promise<ServerMessage> {
    try {
      const reply = await this.request(payload, id);
      if (reply.type === "error") span?.fail("error");
      return reply;
    } catch (e) {
      span?.fail(IgniClient.failureKind(e));
      throw e;
    } finally {
      span?.end();
    }
  }

  /** A stream, timed by ``span`` from the request to its first frame and its end. */
  private async timedStream(
    span: ClientSpan | null,
    payload: ClientMessage,
    id: string,
    onMessage: StreamHandler,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!span) return this.stream(payload, id, onMessage, signal);
    let frames = 0;
    const timed: StreamHandler = (msg) => {
      frames += 1;
      if (frames === 1) {
        span.event("first_event");
        span.set("igni.time_to_first_event_ms", Math.round(span.elapsedMs()));
      }
      const failure = IgniClient.streamFailureKind(msg);
      if (failure) span.fail(failure);
      onMessage(msg);
    };
    try {
      await this.stream(payload, id, timed, signal);
      span.set("igni.frames", frames);
      if (signal?.aborted) span.set("igni.ended_by", "abort");
    } catch (e) {
      span.fail(IgniClient.failureKind(e));
      throw e;
    } finally {
      span.end();
    }
  }

  /** A frame that fails its stream, as a word for ``error.type``; null for any other.
   *  A run that dies (a 429, a dropped model connection) ends with ``run_error``,
   *  whose ``error`` is text and so never recorded. */
  static streamFailureKind(msg: ServerMessage): string | null {
    if (msg.type === "error") return "error";
    if (msg.type === "run_error") return "run_error";
    return null;
  }

  /** A failure as a word for ``error.type``: never its own text. */
  static failureKind(e: unknown): string {
    if (e instanceof ConnectionMovedError) return "connection_moved";
    if (e instanceof RpcError) return e.code || "error";
    const message = e instanceof Error ? e.message : "";
    if (/timed out/.test(message)) return "timeout";
    if (/not connected|connection closed/.test(message)) return "disconnected";
    return "error";
  }

  /** ``/model`` from ``/model small``: the command's name and nothing typed after it. */
  static commandName(text: string): string {
    const match = /^\/[A-Za-z][\w-]{0,40}/.exec(text.trim());
    return match ? match[0] : "other";
  }

  private nextId(prefix: string): string {
    this.idSeq += 1;
    return `${prefix}-${Date.now().toString(36)}-${this.idSeq}`;
  }

  /** One-shot request/reply correlated by id. */
  private request(payload: ClientMessage, id: string): Promise<ServerMessage> {
    return this.replies.request(
      id,
      () => this.send(payload),
      RPC_TIMEOUT_MS,
      "request timed out",
    );
  }

  private stream(
    payload: ClientMessage,
    id: string,
    onMessage: StreamHandler,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.replies.stream(id, () => this.send(payload), onMessage, signal);
  }

  private send(payload: ClientMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("not connected to backend");
    }
    this.ws.send(JSON.stringify(this.routed(payload)));
  }

  /** A copy of ``payload`` stamped with the bound session unless it names one. */
  private routed(payload: ClientMessage): ClientMessage {
    if (payload.session_id || !this.sessionId) return payload;
    return { ...payload, session_id: this.sessionId };
  }

  private dispatch(msg: ServerMessage): void {
    if (msg.type === "welcome") {
      this.clientId = msg.client_id;
      // A second welcome on the same socket is a resync: the cloud
      // gateway moved the session to another node and reconnected behind
      // this socket, and igni greeted it with a new client id. The window
      // re-binds and hydrates exactly as on a new connection (§4.3).
      if (this.welcomed) this.emitState("connected");
      this.welcomed = true;
    }

    // Replies to our requests win over the session filter.
    if (this.replies.deliver(msg)) return;

    // Broadcasts from other sessions are dropped; unstamped ones pass.
    if (msg.session_id && this.sessionId && msg.session_id !== this.sessionId) {
      return;
    }

    for (const fn of this.eventListeners) fn(msg);
  }

  private cancelReconnect(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private emitState(s: ConnectionState): void {
    if (s === "connected") this.generation += 1;
    for (const fn of this.stateListeners) fn(s);
  }
}
