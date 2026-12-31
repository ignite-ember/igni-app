/** Inline SVG icons — UI chrome never uses emoji glyphs. */

import igniIconUrl from "../assets/igni-icon.svg";
import type { CategoryKey } from "../notifications/category";

interface IconProps {
  size?: number;
}

const strokeProps = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

function Svg({ size = 16, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0 }}
      {...strokeProps}
    >
      {children}
    </svg>
  );
}

/** Brand mark — the igni cat on its coral tile, same artwork as the favicon. */
export function FlameIcon({ size = 16 }: IconProps) {
  return (
    <img
      src={igniIconUrl}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0 }}
    />
  );
}

export function FolderIcon({ size = 13 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M1.8 4.2c0-.7.5-1.2 1.2-1.2h2.6l1.5 1.6h5.9c.7 0 1.2.5 1.2 1.2v6c0 .7-.5 1.2-1.2 1.2H3c-.7 0-1.2-.5-1.2-1.2v-7.6z" />
    </Svg>
  );
}

/** A terminal window with a prompt: the header's terminal button. */
export function TerminalIcon({ size = 13 }: IconProps) {
  return (
    <Svg size={size}>
      <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="1.2" />
      <path d="M4.6 6.2l2 1.8-2 1.8M8.4 10.2h3" />
    </Svg>
  );
}

export function CloudIcon({ size = 13 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4.5 12.5a3 3 0 0 1-.4-5.97 4 4 0 0 1 7.82.97h.33a2.5 2.5 0 0 1 0 5h-7.75z" />
    </Svg>
  );
}

export function MenuIcon({ size = 16 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
    </Svg>
  );
}

/** A speech bubble: the phone tab bar's way back to the open chat. */
export function ChatBubbleIcon({ size = 16 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8l-3 2.5v-2.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z" />
    </Svg>
  );
}

/** Sidebar toggle: a window with a left pane. The pane is filled when
 *  the sidebar is open and hollow when it is closed, so the one glyph
 *  shows both states (Lucide "panel-left"). */
export function PanelLeftIcon({ size = 16, open = false }: IconProps & { open?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M9 3v18" />
      {open && <rect x="4" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none" />}
    </svg>
  );
}

export function CloseIcon({ size = 14 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </Svg>
  );
}

export function PencilIcon({ size = 12 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M9.8 2.7l3.5 3.5L5.5 14H2v-3.5l7.8-7.8zM8.5 4l3.5 3.5" />
    </Svg>
  );
}

export function ArrowUpIcon({ size = 14 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M8 13V3M3.8 7.2L8 3l4.2 4.2" />
    </Svg>
  );
}

export function MicIcon({ size = 15 }: IconProps) {
  return (
    <Svg size={size}>
      <rect x="5.75" y="1.75" width="4.5" height="7.5" rx="2.25" />
      <path d="M3.25 7.25a4.75 4.75 0 0 0 9.5 0M8 12v2.25" />
    </Svg>
  );
}

export function StopIcon({ size = 12 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0 }}
    >
      <rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" />
    </svg>
  );
}

/* ── Status glyphs (run / phase / agent state) ────────────────
   Each is a small SVG that takes ``currentColor`` so the
   colour comes from the host element. Filled (not stroked)
   for visual weight parity with the team-progress card's
   agent status dot. */

/** Down to the latest: a stroked arrow, the chat's scroll-to-latest. */
export function ArrowDownIcon({ size = 16 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0, fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }}
    >
      <path d="M8 3v9.5M3.8 8.3L8 12.5l4.2-4.2" />
    </svg>
  );
}

export function CheckIcon({ size = 10 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0, fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }}
    >
      <path d="M3 8.5l3.2 3.2L13 4.8" />
    </svg>
  );
}

/** A padlock: something a policy locks. */
export function LockIcon({ size = 10 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ display: "inline-block", flexShrink: 0, stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round", fill: "none" }}
    >
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

export function XIcon({ size = 10 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0, stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", fill: "none" }}
    >
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

export function CircleIcon({ size = 8, filled = false }: IconProps & { filled?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0, fill: filled ? "currentColor" : "none", stroke: "currentColor", strokeWidth: 2 }}
    >
      <circle cx="8" cy="8" r="5" />
    </svg>
  );
}

export function CancelIcon({ size = 10 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0, fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }}
    >
      <circle cx="8" cy="8" r="5.5" />
      <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" />
    </svg>
  );
}

export function ClockIcon({ size = 10 }: IconProps) {
  return (
    <Svg size={size}>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5.2V8l1.8 1.5" />
    </Svg>
  );
}

/** Pick the right status icon for a workflow run / phase / agent
 *  status string. The host element controls the colour via
 *  ``currentColor``. Returns ``null`` for unknown statuses so
 *  callers can render a fallback dot. */
export function StatusIcon({
  status,
  size = 10,
}: {
  status: "running" | "completed" | "failed" | "cancelled" | "timeout" | string;
  size?: number;
}) {
  switch (status) {
    case "running":
      return <CircleIcon size={size} filled />;
    case "completed":
      return <CheckIcon size={size} />;
    case "failed":
      return <XIcon size={size} />;
    case "cancelled":
      return <CancelIcon size={size} />;
    case "timeout":
      return <ClockIcon size={size} />;
    default:
      return <CircleIcon size={size} />;
  }
}

/** Right-pointing chevron; rotate via the host element (e.g.
 * `.tool-chevron.open`) or the `down` prop. */
export function ChevronIcon({
  size = 10,
  down = false,
  up = false,
}: IconProps & { down?: boolean; up?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{
        display: "block",
        flexShrink: 0,
        transform: down ? "rotate(90deg)" : up ? "rotate(-90deg)" : undefined,
      }}
      {...strokeProps}
      strokeWidth={2}
    >
      <path d="M5.5 2.8L10.7 8l-5.2 5.2" />
    </svg>
  );
}

/* The icons below came out of the old chat-item renderer with their
 * artwork unchanged, so the visual baselines hold. ``CopiedCheckIcon``,
 * ``StopSquareIcon`` and ``EditPenIcon`` duplicate ``CheckIcon``,
 * ``StopIcon`` and ``PencilIcon`` at other sizes and strokes; folding
 * them together changes pixels and waits for a snapshot update. */

/** Two stacked sheets: "copy to clipboard". */
export function CopyIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="4" width="8.5" height="9.5" rx="1.5" />
      <path d="M3 11.5V3a1 1 0 0 1 1-1h7.5" />
    </svg>
  );
}

/** The tick a copy button shows once the text is on the clipboard. */
export function CopiedCheckIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

/** ``< >``: a pasted code snippet. */
export function CodeBracketIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path
        d="M5.5 4L2.5 8L5.5 12M10.5 4L13.5 8L10.5 12"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}

/** Circular arrow: "retry". */
export function RetryIcon() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 16 16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ display: "inline-block", verticalAlign: "middle" }}
    >
      <path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9" />
      <path d="M2.2 2.5v3h3" />
    </svg>
  );
}

/** Filled square: "stop", on the team and agent Stop buttons. */
export function StopSquareIcon() {
  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 10 10"
      aria-hidden="true"
      style={{ display: "inline-block", verticalAlign: "middle" }}
    >
      <rect x="1.5" y="1.5" width="7" height="7" rx="1" fill="currentColor" />
    </svg>
  );
}

/** Pen: "edit this message". */
export function EditPenIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11.4 2.6l2 2L5.5 12.5l-3 0.5 0.5-3z" />
    </svg>
  );
}

/** Bin: "delete". */
export function TrashIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 4.5h10M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M4.5 4.5l.7 8.4a1 1 0 0 0 1 .9h3.6a1 1 0 0 0 1-.9l.7-8.4M7 7.5v4M9 7.5v4" />
    </svg>
  );
}

/** Cog: "settings", "manage". */
export function GearIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" aria-hidden="true">
      <path
        d="M8 5.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8z"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <path
        d="M13.5 8a5.6 5.6 0 0 0-.09-1.01l1.36-1.06-1.4-2.42-1.6.65a5.6 5.6 0 0 0-1.75-1.01L9.7.5h-2.8l-.32 1.65a5.6 5.6 0 0 0-1.75 1.01l-1.6-.65-1.4 2.42L3.19 6.99A5.6 5.6 0 0 0 3.1 8c0 .34.03.68.09 1.01L1.83 10.07l1.4 2.42 1.6-.65a5.6 5.6 0 0 0 1.75 1.01l.32 1.65h2.8l.32-1.65a5.6 5.6 0 0 0 1.75-1.01l1.6.65 1.4-2.42-1.36-1.06c.06-.33.09-.67.09-1.01z"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SearchIcon({ size = 14 }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="none" aria-hidden="true">
      <circle cx="7" cy="7" r="4.4" stroke="currentColor" strokeWidth="1.3" />
      <path d="M10.3 10.3 14 14" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function FilterIcon({ size = 14 }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="none" aria-hidden="true">
      <path
        d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function SortIcon({ size = 14 }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="none" aria-hidden="true">
      <path
        d="M4.5 13V4M2.5 6l2-2 2 2"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M11.5 3v9M9.5 10l2 2 2-2"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Plugins — the classic puzzle piece (Lucide "puzzle"). */
export function PuzzleIcon({ size = 15 }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682a2.414 2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474 2.5 2.5 0 1 1-3.014-3.015 1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682a2.414 2.414 0 0 1 3.414 0z" />
    </svg>
  );
}

/** The official Model Context Protocol mark, monochrome via currentColor
 *  (paths from modelcontextprotocol.io's logo). */
export function McpIcon({ size = 15 }: IconProps) {
  return (
    <svg viewBox="0 0 180 180" width={size} height={size} fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="12" strokeLinecap="round" fill="none">
        <path d="M23.5996 85.2532L86.2021 22.6507C94.8457 14.0071 108.86 14.0071 117.503 22.6507C126.147 31.2942 126.147 45.3083 117.503 53.9519L70.2254 101.23" />
        <path d="M70.8789 100.578L117.504 53.952C126.148 45.3083 140.163 45.3083 148.806 53.952L149.132 54.278C157.776 62.9216 157.776 76.9357 149.132 85.5792L92.5139 142.198C89.6327 145.079 89.6327 149.75 92.5139 152.631L104.14 164.257" />
        <path d="M101.853 38.3013L55.553 84.6011C46.9094 93.2447 46.9094 107.258 55.553 115.902C64.1966 124.546 78.2106 124.546 86.8543 115.902L133.154 69.6025" />
      </g>
    </svg>
  );
}

/** Extensions — a base block with an added block (Lucide "blocks"). */
export function BlocksIcon({ size = 15 }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10 22V7a1 1 0 0 0-1-1H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5a1 1 0 0 0-1-1H2" />
      <rect x="14" y="2" width="8" height="8" rx="1" />
    </svg>
  );
}

export function RefreshIcon({ size = 14 }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="none" aria-hidden="true">
      <path
        d="M13 8a5 5 0 1 1-1.46-3.54"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <path d="M13 2.5V5h-2.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Artwork the json-render catalog's ``Icon`` (and the icon slots on
 *  ``Button``) can name. The visualizer agent picks the name, so an
 *  unknown one falls back to ``info``. The ``triangle*`` and ``dot``
 *  glyphs mark a ``Metric`` delta's direction. */
export const NAMED_ICON_PATHS: Record<string, string> = {
  check: "M4 8l3 3 5-6",
  x: "M4 4l8 8M12 4l-8 8",
  info: "M8 5v3M8 11h.01M2 8a6 6 0 1 0 12 0 6 6 0 0 0-12 0",
  warning: "M8 3l6 10H2L8 3zM8 7v3M8 11h.01",
  chevron: "M4 6l4 4 4-4",
  chevronUp: "M4 10l4-4 4 4",
  chevronRight: "M6 4l4 4-4 4",
  star: "M8 2l1.8 3.7 4 .6-2.9 2.9.7 4L8 11.3l-3.6 1.9.7-4L2.2 6.3l4-.6z",
  plus: "M8 3v10M3 8h10",
  minus: "M3 8h10",
  arrowUp: "M8 3l4 4H10v6H6V7H4z",
  arrowDown: "M8 13l-4-4h2V3h4v6h2z",
  triangleUp: "M8 4l5 8H3z",
  triangleDown: "M8 12L3 4h10z",
  dot: "M6.5 8a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0",
};

export function NamedIcon({ name, size = 14 }: IconProps & { name: string }) {
  return (
    <Svg size={size}>
      <path d={NAMED_ICON_PATHS[name] ?? NAMED_ICON_PATHS.info} />
    </Svg>
  );
}

/** A notice's severity, as a small ringed mark. Its own artwork rather
 *  than {@link NamedIcon}'s, whose names the visualizer agent picks from. */
const SEVERITY_PATHS: Record<"info" | "success" | "warning" | "error", string> = {
  info: "M8 7.5V11M8 5h.01M2 8a6 6 0 1 0 12 0 6 6 0 0 0-12 0",
  success: "M5.5 8.2l1.7 1.7 3.3-3.6M2 8a6 6 0 1 0 12 0 6 6 0 0 0-12 0",
  warning: "M8 2.8l5.6 9.7H2.4L8 2.8zM8 6.8v2.6M8 11h.01",
  error: "M6.2 6.2l3.6 3.6M9.8 6.2l-3.6 3.6M2 8a6 6 0 1 0 12 0 6 6 0 0 0-12 0",
};

export function SeverityIcon({
  severity,
  size = 16,
}: IconProps & { severity: keyof typeof SEVERITY_PATHS }) {
  return (
    <Svg size={size}>
      <path d={SEVERITY_PATHS[severity]} />
    </Svg>
  );
}

/** A notification category's mark, all on the 16px grid at the set's
 *  1.6 stroke so they read as one family in their badges. */
const CATEGORY_PATHS: Record<CategoryKey, string> = {
  // A shield with a raised mark: something waits on you.
  approval: "M8 1.9l4.9 1.9v3.9c0 3-2.1 5.2-4.9 6.4-2.8-1.2-4.9-3.4-4.9-6.4V3.8zM8 5.3v3.1M8 10.7h.01",
  // A triangle with a mark: something went wrong.
  failed: "M8 2.6l5.7 9.9H2.3L8 2.6zM8 6.6v2.7M8 11h.01",
  // A ringed tick: something finished.
  done: "M5.4 8.2l1.8 1.8 3.4-3.7M2 8a6 6 0 1 0 12 0 6 6 0 0 0-12 0",
  // A clock: it ran on its own time.
  background: "M8 4.8V8l2.1 1.4M2 8a6 6 0 1 0 12 0 6 6 0 0 0-12 0",
  // A speech bubble: somebody said something.
  people: "M3 3h10c.6 0 1 .4 1 1v6c0 .6-.4 1-1 1H8l-3 2.4V11H3c-.6 0-1-.4-1-1V4c0-.6.4-1 1-1zM5.2 6.2h5.6M5.2 8.2h3.4",
  // An arrow rising out of a ring: a new version.
  update: "M8 10.8V5.2M5.6 7.4L8 5l2.4 2.4M2 8a6 6 0 1 0 12 0 6 6 0 0 0-12 0",
  // Two blocks, one added: an extension.
  extension: "M2.5 6.5h4v7h-4zM6.5 9.5h4v4h-4zM9.5 2.5h4v4h-4z",
  // An arrow coming round again: a request being retried.
  connection: "M13.2 8a5.2 5.2 0 1 1-1.6-3.75M13.2 2.6v3.1h-3.1",
  // A bell: igni telling you something.
  notice: "M4.2 10.8V7.3a3.8 3.8 0 0 1 7.6 0v3.5l1.2 1.4H3zM6.7 14h2.6",
};

export function CategoryIcon({ category, size = 16 }: IconProps & { category: CategoryKey }) {
  return (
    <Svg size={size}>
      <path d={CATEGORY_PATHS[category]} />
    </Svg>
  );
}

/** A document — a file in the tree, and the "open file" affordance. */
export function FileIcon({ size = 13 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M9 1.8H4.2c-.66 0-1.2.54-1.2 1.2v10c0 .66.54 1.2 1.2 1.2h7.6c.66 0 1.2-.54 1.2-1.2V5z" />
      <path d="M9 1.8V5h3.2" />
    </Svg>
  );
}

/** Three dots — the overflow ("more") menu. */
export function MoreIcon({ size = 16 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4 8h.01M8 8h.01M12 8h.01" />
    </Svg>
  );
}

/** A small up arrow for "go up one folder". */
export function LevelUpIcon({ size = 14 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M8 12.5V4M4.5 7.5 8 4l3.5 3.5" />
    </Svg>
  );
}

/** A bulleted list with a nested row — the file-tree toggle. */
export function ListTreeIcon({ size = 15 }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 4h7.5M8.5 8h5M8.5 12h5" />
        <path d="M3 3.5v3.2c0 .55.45 1 1 1h1.5M4 10v1.5c0 .55.45 1 1 1h1.5" />
        <circle cx="3" cy="3" r="0.6" fill="currentColor" stroke="none" />
      </g>
    </svg>
  );
}

/** Four corner brackets — expand the viewer to full screen; the inward
 *  form restores it to the split. */
export function ExpandIcon({ size = 14, full = false }: IconProps & { full?: boolean }) {
  return (
    <Svg size={size}>
      {full ? (
        <>
          <path d="M7 4v3H4" />
          <path d="M9 4v3h3" />
          <path d="M7 12V9H4" />
          <path d="M9 12V9h3" />
        </>
      ) : (
        <>
          <path d="M4 7V4h3" />
          <path d="M12 7V4h-3" />
          <path d="M4 9v3h3" />
          <path d="M12 9v3h-3" />
        </>
      )}
    </Svg>
  );
}

/** A prompt chevron and cursor: a shell command. */
export function CommandIcon({ size = 12 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M3 4.5l3.5 3.5L3 11.5" />
      <path d="M8.5 12h4.5" />
    </Svg>
  );
}

/** A thought bubble: the model thinking. */
export function ThoughtIcon({ size = 12 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M8 2.5c3 0 5.3 1.9 5.3 4.3S11 11 8 11c-.6 0-1.2-.1-1.7-.2L3.5 12.5l.7-2.6C3.3 9.1 2.7 8 2.7 6.8 2.7 4.4 5 2.5 8 2.5z" />
    </Svg>
  );
}

/** A globe: a page fetched from the web. */
export function GlobeIcon({ size = 12 }: IconProps) {
  return (
    <Svg size={size}>
      <circle cx="8" cy="8" r="5.6" />
      <path d="M2.4 8h11.2M8 2.4c1.6 1.6 2.3 3.5 2.3 5.6S9.6 12 8 13.6C6.4 12 5.7 10.1 5.7 8S6.4 4 8 2.4z" />
    </Svg>
  );
}

/** A head and shoulders: a sub-agent. */
export function AgentIcon({ size = 12 }: IconProps) {
  return (
    <Svg size={size}>
      <circle cx="8" cy="5.5" r="2.6" />
      <path d="M3 13.5c.6-2.4 2.6-3.9 5-3.9s4.4 1.5 5 3.9" />
    </Svg>
  );
}

/** A plug: a tool from an MCP server or an extension. */
export function PlugIcon({ size = 12 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M6 2.5v3M10 2.5v3" />
      <path d="M4.5 5.5h7v2.2a3.5 3.5 0 0 1-7 0z" />
      <path d="M8 11.2v2.3" />
    </Svg>
  );
}

/** A wrench: any other tool. */
export function WrenchIcon({ size = 12 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M10.3 2.6a3.2 3.2 0 0 0-3.9 4.1L2.7 10.4a1.3 1.3 0 0 0 1.9 1.9l3.7-3.7a3.2 3.2 0 0 0 4.1-3.9l-1.9 1.9-1.6-.4-.4-1.6z" />
    </Svg>
  );
}
