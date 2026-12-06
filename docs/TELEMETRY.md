# Telemetry to the organisation's own collector

An organisation that runs its own OpenTelemetry collector — the one its
Grafana, Tempo or Jaeger reads — can see the igni app there: how long a
person waits for a run, an RPC, a command or an approval, how long a page
takes to load, which errors the window throws, and how long the desktop
app takes to bring its backend up. Each request the window times carries
its trace to the backend, so a click and everything igni and igni server
do for it are one trace.

It goes to that collector and nowhere else. Ignite Ember receives none of
it, and there is no default address.

## Off unless the organisation turns it on

The app has no telemetry setting of its own. An administrator names the
collector once, for igni: `telemetry.otlp` in the managed settings or the
group's policy pack, or the standard `OTEL_EXPORTER_OTLP_ENDPOINT` the
backend is started with (igni-core's `docs/CONFIGURATION.md`,
"OpenTelemetry"). The backend then says in its status whether the
organisation collects telemetry (`status_update.telemetry.enabled`: a
collector is named and igni may reach it). Until it says so:

- nothing is recorded, held or sent, no timer runs and no listener is
  attached;
- no message carries a `traceparent`: the wire is what it always was.

An igni that does not report `telemetry` in its status is the same as one
that reports it off. igni-core reports it, and takes `telemetry_export`,
from 1.0.19 on; the app and igni-core are released together.

## Where the spans go

The window never reaches the collector. It hands its spans to the backend
it is already connected to, in batches, as OTLP/JSON
(`rpc_request` `telemetry_export`, its args an `ExportTraceServiceRequest`),
and the backend exports them with its own pipeline, to the collector, with
the collector's credentials, under the managed setting's rules — under
`air_gapped`, only to a collector inside the network. So:

- the desktop webview's content security policy, which allows only the
  loopback backend, needs no change, and neither does a browser's;
- no collector address or credential is ever in the window;
- on the Cloud side the spans go to the VM's igni, which exports them to
  the group's collector, as everything else on the Cloud side does.

The window hands over what it holds every 5 seconds, or at once when 64
spans are waiting. It holds at most 512; past that the oldest are dropped.
The `telemetry_export` RPC is never timed itself. An igni that refuses
`telemetry_export` three times in a row is not asked again until its status
turns telemetry off and on. Turning telemetry off drops what is held.

`telemetry_export` is window-only: an extension's page or a program on an
approver token is refused it.

## What igni does with them

igni treats the window's spans like its own before it exports them:

- every string value is redacted (credentials become `[redacted]`, a URL
  keeps its scheme, host and port) and cut to 256 characters;
- the resource keeps `service.name`, `service.version` and
  `igni.app.host` from the window, on top of igni's own resource (its
  deployment environment);
- without `capture_content` (the default) a span keeps only the
  attributes igni's own spans may keep — every attribute in the table
  below is one — and only its `exception` events: the run's `first_event`
  event reaches the collector only with `capture_content`, while
  `igni.time_to_first_event_ms` always does;
- a batch of more than 512 spans, or one past 3,000 spans a minute from
  every window together, is dropped whole;
- while igni has no collector it answers `exporting: false` and drops the
  batch.

## What the window records

| Span | When | Attributes |
|---|---|---|
| `run` | a message, from sending it to its first event and its end | `igni.time_to_first_event_ms`, `igni.frames`, a `first_event` event; `igni.ended_by` = `abort` when the window aborted it; `error.type` = `error` (an `error` frame) or `run_error` (the run failed: a 429, a dropped model connection), or the connection's failure |
| `rpc <method>` | each RPC, to its answer | `rpc.system` = `igni`, `rpc.method`; `error.type` = the backend's code (`refused`, …), `timeout`, `disconnected` or `connection_moved` |
| `command` | a slash command, to its result | `igni.command` = its name (`/model`), nothing typed after it, or `other` |
| `approval` | answering approval requests, to the resumed run's end | `igni.approval.decisions` |
| `page load` | the window's page, once | `igni.page.load_ms`, `igni.page.dom_content_loaded_ms`, `igni.page.navigation` |
| `uncaught error` | an uncaught error or unhandled rejection | `exception.type`, `igni.error.source`, `code.filepath` (the script's file name), `code.lineno`, `code.column` |
| `desktop backend start` | the desktop app starting its backend: at launch, on Restart Backend, after a crash, on Reinstall Backend | `igni.desktop.trigger` (`launch`, `restart`, `crash`, `reinstall`); `error.type` = the shell's kind of failure (`BackendExited`) |

`run`, `rpc <method>`, `command` and `approval` are client spans; the
rest are internal. A failed span has status error and a word in
`error.type`: the backend's code, `timeout`, `disconnected`,
`connection_moved`, `error` or `run_error`. A run or approval that ends
with a `run_error` frame is failed like one that ends with an `error`
frame; the frame's text is never recorded.

The resource is `service.name` = `igni-app` and `igni.app.host` =
`desktop` or `web`.

**What is never recorded:** a message, a prompt, a file, a path, a URL, a
command's arguments or an error's text. A failure is a word. The script
URL an error names is cut to its file name, because the window's URL
carries its session token.

The desktop shell exports nothing itself: before the backend is up there
is no collector it may reach. It keeps each backend start
(`src-tauri/src/shell_spans.rs`), and the window takes them
(`igni_take_shell_spans`) once it is up and the backend has said the
organisation collects telemetry. A window that never takes them leaves at
most 32 in memory, the oldest dropped first.

## The trace through igni

Each message that starts a span carries it as `traceparent` (W3C Trace
Context) beside its own fields: `rpc_request`, `user_message`, `command`
and `hitl_response_batch`. The backend continues the trace from it, so
its spans for the run or the RPC — and, through it, igni server's and an
extension's — are children of the window's.

On the desktop, connecting to the Cloud is one trace too. The switch to
Cloud, the banner's **Retry** and its **Sign in** are each a
`cloud connect` span (a client span; `igni.cloud.trigger` = `switch`,
`retry` or `sign_in`; `error.type` = `refused` when the shell refused it).
The window hands its `traceparent` to the shell's command, and the shell
sends it, as a header, on the calls that action makes of igni server
(`/v1/me/cloud`, the events owner) and of the Fleet gateway (`/v1/me`,
`/v1/sign-in`, and the `/v1/connect` upgrade of every window that
reconnects in the next minute). The gateway continues it, so its connect,
the VM's wake and the node calls are children of the window's span. The
shell checks the value is W3C's format and drops it otherwise; it has no
OpenTelemetry of its own and sends nothing while the organisation does
not collect telemetry. A switch reloads the window onto the other side,
so the window hands the span over at once rather than with the next
batch.

## On the desktop

The desktop app installs its backend as `igni-core[decisions,otel]`, so the
exporter is there when an organisation's managed settings name a
collector; without one, nothing of it runs. An air-gapped install's
package mirror carries the `otel` extra's wheels too
(`runtime_python`, `clients/tauri/README.md`).

## The code

- `clients/web/src/telemetry/` — the spans, the batches, the watchers
  (page load, errors, the desktop shell) and the hook that follows the
  backend's status.
- `clients/web/src/protocol/client.ts` — the run, RPC, command and
  approval spans, and the `traceparent` on their messages.
- `clients/tauri/src-tauri/src/shell_spans.rs` — the desktop's backend
  starts.
- `clients/web/src/lib/host.ts` and
  `clients/tauri/src-tauri/src/cloud/trace.rs` — the `cloud connect` span
  and the `traceparent` the shell carries to igni server and the gateway.
