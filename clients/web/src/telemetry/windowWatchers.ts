/**
 * What the telemetry watches in the window while it is on: the page's
 * load, uncaught errors, and — on the desktop — the shell bringing its
 * backend up.
 *
 * An error is recorded by its type and the place in igni's own code it
 * was thrown (the script's file name, line and column). Its message is
 * not: it can quote what the person was working on. Neither is the
 * script's URL, whose query string carries the window's session token.
 */

import { SpanKind } from "./clientSpan";
import type { ClientTelemetry, TelemetryWatcher } from "./clientTelemetry";

/** The page's load, once per window: from navigation to the ``load`` event. */
export class PageLoadWatcher implements TelemetryWatcher {
  private recorded = false;

  constructor(private readonly perf: Pick<Performance, "getEntriesByType" | "timeOrigin"> = performance) {}

  start(telemetry: ClientTelemetry): void {
    if (this.recorded) return;
    const nav = this.perf.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (!nav || nav.loadEventEnd <= 0) return;
    this.recorded = true;
    const origin = this.perf.timeOrigin;
    telemetry
      .start(
        "page load",
        SpanKind.INTERNAL,
        {
          "igni.page.dom_content_loaded_ms": Math.round(nav.domContentLoadedEventEnd - nav.startTime),
          "igni.page.load_ms": Math.round(nav.loadEventEnd - nav.startTime),
          "igni.page.navigation": nav.type,
        },
        { startMs: origin + nav.startTime },
      )
      ?.end(origin + nav.loadEventEnd);
  }

  stop(): void {}
}

/** Uncaught errors and unhandled rejections, by type and place. */
export class ErrorWatcher implements TelemetryWatcher {
  private detach: (() => void) | null = null;

  constructor(private readonly target: Pick<Window, "addEventListener" | "removeEventListener"> = window) {}

  start(telemetry: ClientTelemetry): void {
    if (this.detach) return;
    const onError = (event: Event) => {
      const e = event as ErrorEvent;
      ErrorWatcher.record(telemetry, "window", e.error, {
        file: e.filename,
        line: e.lineno,
        column: e.colno,
      });
    };
    const onRejection = (event: Event) => {
      ErrorWatcher.record(telemetry, "promise", (event as PromiseRejectionEvent).reason, {});
    };
    this.target.addEventListener("error", onError);
    this.target.addEventListener("unhandledrejection", onRejection);
    this.detach = () => {
      this.target.removeEventListener("error", onError);
      this.target.removeEventListener("unhandledrejection", onRejection);
    };
  }

  stop(): void {
    this.detach?.();
    this.detach = null;
  }

  static record(
    telemetry: ClientTelemetry,
    source: "window" | "promise",
    error: unknown,
    where: { file?: string; line?: number; column?: number },
  ): void {
    const type = ErrorWatcher.typeOf(error);
    const attributes: Record<string, string | number> = {
      "exception.type": type,
      "igni.error.source": source,
    };
    const file = ErrorWatcher.fileName(where.file);
    if (file) attributes["code.filepath"] = file;
    if (where.line) attributes["code.lineno"] = where.line;
    if (where.column) attributes["code.column"] = where.column;
    const span = telemetry.start("uncaught error", SpanKind.INTERNAL, attributes);
    span?.event("exception", { "exception.type": type });
    span?.fail(type).end();
  }

  /** The error's constructor name — ``TypeError`` — or what kind of value was thrown. */
  static typeOf(error: unknown): string {
    if (error instanceof Error) return error.name || error.constructor.name || "Error";
    if (error === null || error === undefined) return "unknown";
    return typeof error;
  }

  /** ``index-3f2a.js`` from a script's URL: no scheme, host, path or query. */
  static fileName(url: string | undefined): string {
    if (!url) return "";
    const path = url.split(/[?#]/, 1)[0] ?? "";
    return path.slice(path.lastIndexOf("/") + 1);
  }
}

/** What the desktop shell hands over: each time it brought a backend up. */
export interface ShellBackendStart {
  /** ``launch``, ``restart`` (File › Restart Backend), ``crash`` (it died on its own) or ``reinstall``. */
  trigger: string;
  start_unix_ms: number;
  end_unix_ms: number;
  /** Why it failed, as the shell's word for it (``BackendExited``); null when it came up. */
  error_kind: string | null;
}

/** The desktop shell's backend starts, taken from the shell once the window is up. */
export class ShellWatcher implements TelemetryWatcher {
  constructor(private readonly take: () => Promise<unknown>) {}

  start(telemetry: ClientTelemetry): void {
    void this.take()
      .then((raw) => {
        for (const start of ShellWatcher.parse(raw)) {
          const span = telemetry.start(
            "desktop backend start",
            SpanKind.INTERNAL,
            { "igni.desktop.trigger": start.trigger },
            { startMs: start.start_unix_ms },
          );
          if (start.error_kind) span?.fail(start.error_kind);
          span?.end(start.end_unix_ms);
        }
      })
      .catch(() => undefined);
  }

  stop(): void {}

  /** The entries that have the shape the shell writes; anything else is skipped. */
  static parse(raw: unknown): ShellBackendStart[] {
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (e): e is ShellBackendStart =>
        typeof e === "object" &&
        e !== null &&
        typeof (e as ShellBackendStart).trigger === "string" &&
        Number.isFinite((e as ShellBackendStart).start_unix_ms) &&
        Number.isFinite((e as ShellBackendStart).end_unix_ms) &&
        ((e as ShellBackendStart).error_kind === null || typeof (e as ShellBackendStart).error_kind === "string"),
    );
  }
}
