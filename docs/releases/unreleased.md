# Unreleased

What is merged on main since the last release. At the release it moves into `docs/releases/v<version>.md`.

## What changed

### The window's spans reach the organisation's own collector (#196)

When an organisation names its own OpenTelemetry collector for igni
(`telemetry.otlp` in the managed settings or the group's policy pack, or
`OTEL_EXPORTER_OTLP_ENDPOINT`), the app times what a person waits for and
sends it there through the backend. Nothing goes anywhere without one, and
Ignite Ember receives none of it.

- **What is timed.** A run to its first event and its end, each RPC, a
  slash command, an approval, the page's load, an uncaught error by its
  type and place, and on the desktop each start of the backend (launch,
  Restart Backend, a crash, Reinstall Backend).
- **One trace.** The message that starts a run, an RPC, a command or an
  approval carries the span's `traceparent`, so igni's and igni server's
  spans are its children.
- **Through the backend.** The window hands its spans to igni
  (`telemetry_export`, OTLP/JSON, window-only) and igni exports them with
  its own pipeline, credentials and rules. No collector address or
  credential is ever in the window, and the content security policy is
  unchanged.
- **No content.** No message, prompt, file, path, URL, command argument or
  error text; a failure is a word.
- **The desktop installs `igni-core[decisions,otel]`.** A provisioned
  interpreter (`runtime_python`) needs the `otel` extra too, or igni
  exports nothing.

Needs the igni-core of the same release. [`docs/TELEMETRY.md`](../TELEMETRY.md)
says what each span carries.
