/** The rows inside an opened MCP server: its tools, resources and prompts. */

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { BlocksIcon, FileIcon, WrenchIcon } from "../../Icons";
import { McpToolName, type McpPrompt, type McpResource } from "./mcpServer";

/** Two-line clamp for tool descriptions with a Show more / less toggle.
 *  Falls back to flat text when the content fits — we only render the
 *  toggle if the content was actually truncated. */
function ClampedText({ children }: { children: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Measure against the clamped state — if the natural height
    // exceeds the visible height we need the toggle.
    setOverflowing(el.scrollHeight - el.clientHeight > 1);
  }, [children]);

  return (
    <div className="mcp-tool-desc-wrap">
      <div
        ref={ref}
        className={`mcp-tool-desc ${expanded ? "expanded" : "clamped"}`}
      >
        {children}
      </div>
      {(overflowing || expanded) && (
        <button
          type="button"
          className="mcp-tool-more"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Show less" : "Show more…"}
        </button>
      )}
    </div>
  );
}

/**
 * One row of the detail-facts grid: a name and what it says.
 *
 * The kit's `DetailFacts` draws its label as plain text, but a tool's
 * name row also carries the server it came from and — when the tool is
 * hidden from the agent — a quiet marker. So the row is written out
 * here in the same markup rather than bent to fit, and the name sits
 * in the label column in mono, as a name should.
 */
function FactRow({
  name,
  chips,
  children,
}: {
  name: string;
  /** Beside the name: another server's prefix, the args, a marker. */
  chips?: ReactNode;
  children: ReactNode;
}) {
  return (
    <dl className="detail-facts mcp-tool-body">
      <div className="detail-fact">
        <dt className="mcp-tool-name">
          <code>{name}</code>
          {chips}
        </dt>
        <dd>{children}</dd>
      </div>
    </dl>
  );
}

export function ToolRow({
  name,
  server,
  description,
  disabled,
  onToggle,
}: {
  name: string;
  /** The server it belongs to, so its registry prefix can be split off. */
  server?: string;
  description?: string;
  disabled: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  const { short, prefix } = McpToolName.of(name, server);
  // The switch names the tool it acts on: a control that says which
  // thing it changes, not a bare verb.
  const target = disabled
    ? `Show ${short} to the agent`
    : `Hide ${short} from the agent`;
  return (
    <div className={`mcp-tool-row ${disabled ? "is-disabled" : ""}`}>
      <span className="entity-glyph" aria-hidden="true">
        <WrenchIcon size={12} />
      </span>
      <FactRow
        name={short}
        chips={
          <>
            {/* The card already names its server; repeat a prefix only when
                it is some other server's. */}
            {prefix && prefix !== server && <span className="mcp-tool-prefix">{prefix}</span>}
            {disabled && <span className="hero-chip">off</span>}
          </>
        }
      >
        {description ? <ClampedText>{description}</ClampedText> : null}
      </FactRow>
      <button
        type="button"
        role="switch"
        aria-checked={!disabled}
        aria-label={target}
        title={target}
        className="ui-switch"
        onClick={(e) => {
          e.stopPropagation();
          onToggle(disabled);
        }}
      />
    </div>
  );
}

export function ResourceRow({ resource }: { resource: McpResource }) {
  return (
    <div className="mcp-tool-row">
      <span className="entity-glyph" aria-hidden="true">
        <FileIcon size={13} />
      </span>
      <FactRow name={resource.label}>
        {resource.description ? <ClampedText>{resource.description}</ClampedText> : null}
        {resource.meta && <div className="mcp-tool-meta">{resource.meta}</div>}
      </FactRow>
    </div>
  );
}

export function PromptRow({ prompt }: { prompt: McpPrompt }) {
  return (
    <div className="mcp-tool-row">
      <span className="entity-glyph" aria-hidden="true">
        <BlocksIcon size={12} />
      </span>
      <FactRow
        name={prompt.name}
        chips={
          prompt.args.length > 0 ? (
            <span className="mcp-tool-args">({prompt.args.join(", ")})</span>
          ) : null
        }
      >
        {prompt.description ? <ClampedText>{prompt.description}</ClampedText> : null}
      </FactRow>
    </div>
  );
}
