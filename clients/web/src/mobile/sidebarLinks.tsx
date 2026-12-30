/**
 * The chats panel's section links as igni mobile draws them, pinned in a
 * row of tiles at the panel's foot (mobile.css).
 *
 * - The documents extension still calls its page "Artifacts"; the product
 *   is DocChain now, and the phone says so. Every other link keeps its own
 *   label.
 * - igni's own links have icons. An extension's link shows the icon its
 *   manifest names (an SVG, which igni sends as a data: URL), drawn as a
 *   shape in the colour around it like igni's own; with none, the label's
 *   initials on a neutral glyph, as an MCP server's card does, rather than
 *   the same empty dot for every extension.
 * - The row holds four tiles at most, each wide enough for its whole label:
 *   never squeezed, never scrolled sideways. With five or more links (each
 *   extension may add one) the first three stay and the fourth is More,
 *   which opens a sheet listing every section by name, as iOS's tab bar
 *   hands its overflow to More.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IosList, IosRow } from "./Ios";

interface Link {
  kind: string;
  label: string;
  /** The manifest's icon as igni sent it: a `data:image/svg+xml` URL. */
  icon?: string;
}

/** An icon igni sent: an SVG, base64, nothing else. Only that is put in
 *  the style, so no other text reaches the CSS, and an SVG drawn as a mask
 *  runs no script and loads nothing. */
const ICON_URL = /^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+={0,2}$/;

/** igni's own links, which have icons of their own (Sidebar.tsx). */
const OWN = new Set(["plugins", "mcp", "extensions"]);

/** The most tiles the row holds; past it, the last becomes More. */
export const ROW_MAX = 4;

export function phoneLinkLabel(link: Link): string {
  return /^artifacts$/i.test(link.label.trim()) || /(^|\.)artifacts$/i.test(link.kind) ? "DocChain" : link.label;
}

/** Up to two letters for a label: its first two words' initials
 *  ("Oncall incidents" OI, "DocChain" DC), or a lone word's first two
 *  ("Shipyard" SH). */
export function initials(label: string): string {
  const words = label
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[\s._-]+/)
    .filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase();
}

/** The picture for an extension's link: its manifest's icon, or its
 *  initials; null for igni's own links, which have icons (Sidebar.tsx). */
export function phoneLinkIcon(link: Link): ReactNode {
  if (OWN.has(link.kind)) return null;
  if (link.icon && ICON_URL.test(link.icon)) {
    const style = { "--phone-link-icon": `url("${link.icon}")` } as CSSProperties;
    return <span className="phone-link-icon" style={style} />;
  }
  return <span className="phone-link-glyph">{initials(phoneLinkLabel(link))}</span>;
}

/** One section as the panel hands it over: its label as the phone says
 *  it, its picture, its unread count and whether it is the open page. */
export interface SectionLink {
  kind: string;
  label: string;
  icon: ReactNode;
  unread?: number;
  active: boolean;
}

/** The row's tiles: every link when four or fewer fit, else the first
 *  three and More. */
export function rowOf<T>(links: T[]): { shown: T[]; more: boolean } {
  return links.length <= ROW_MAX ? { shown: links, more: false } : { shown: links.slice(0, ROW_MAX - 1), more: true };
}

const badge = (n: number) => (n > 99 ? "99+" : String(n));

/** iOS's "ellipsis": three dots. */
function MoreIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="currentColor" style={{ display: "block" }}>
      <circle cx="5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="19" cy="12" r="2" />
    </svg>
  );
}

function Tile({
  label,
  icon,
  unread,
  active,
  onClick,
  expanded,
}: {
  label: string;
  icon: ReactNode;
  unread?: number;
  active: boolean;
  onClick: () => void;
  expanded?: boolean;
}) {
  return (
    <button
      type="button"
      className={`sidebar-link${active ? " active" : ""}`}
      aria-current={active ? "page" : undefined}
      aria-haspopup={expanded === undefined ? undefined : "dialog"}
      aria-expanded={expanded}
      aria-label={unread ? `${label}, ${unread} unread` : undefined}
      onClick={onClick}
    >
      <span className="sidebar-link-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="sidebar-link-label">{label}</span>
      {!!unread && (
        <span className="extension-badge" aria-hidden="true">
          {badge(unread)}
        </span>
      )}
    </button>
  );
}

export function PhoneSectionLinks({ links, onLink }: { links: SectionLink[]; onLink: (kind: string) => void }) {
  const [sheet, setSheet] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  if (!links.length) return null;
  const { shown, more } = rowOf(links);
  const hidden = links.slice(shown.length);
  const hiddenUnread = hidden.reduce((n, l) => n + (l.unread ?? 0), 0);
  return (
    <nav ref={navRef} className="sidebar-links" aria-label="Sections">
      {shown.map((l) => (
        <Tile key={l.kind} label={l.label} icon={l.icon} unread={l.unread} active={l.active} onClick={() => onLink(l.kind)} />
      ))}
      {more && (
        <Tile
          label="More"
          icon={<MoreIcon />}
          unread={hiddenUnread}
          active={hidden.some((l) => l.active)}
          expanded={sheet}
          onClick={() => setSheet(true)}
        />
      )}
      {sheet && (
        <SectionsSheet
          links={links}
          onPick={(kind) => {
            setSheet(false);
            onLink(kind);
          }}
          onClose={() => {
            setSheet(false);
            // Back to More, where the sheet came from.
            navRef.current?.querySelector<HTMLElement>("[aria-haspopup]")?.focus();
          }}
        />
      )}
    </nav>
  );
}

/** How far down, as a share of its height, a drag must take the sheet to
 *  dismiss it; a quick flick dismisses it from less. */
const DISMISS_SHARE = 0.3;
const FLICK_PX_PER_MS = 0.5;
const SLIDE_MS = 320;

/** Every section by name, in a sheet from the bottom: a grabber to drag
 *  it away, Done, and a tap outside to close it. */
function SectionsSheet({
  links,
  onPick,
  onClose,
}: {
  links: SectionLink[];
  onPick: (kind: string) => void;
  onClose: () => void;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  const leaving = useRef(false);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setShown(true));
    sheetRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") leave();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Slides out, then hands over. */
  const leave = (then: () => void = onClose) => {
    if (leaving.current) return;
    leaving.current = true;
    const sheet = sheetRef.current;
    if (sheet) sheet.style.transform = "";
    setShown(false);
    window.setTimeout(then, SLIDE_MS);
  };

  const drag = useRef<{ y0: number; t0: number; dy: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const list = sheetRef.current?.querySelector(".phone-sheet-body");
    // A drag inside the list scrolls it, unless the list is at its top.
    if (list && list.contains(e.target as Node) && list.scrollTop > 0) return;
    drag.current = { y0: e.touches[0].clientY, t0: performance.now(), dy: 0 };
  };
  const onTouchMove = (e: React.TouchEvent) => {
    const d = drag.current;
    const sheet = sheetRef.current;
    if (!d || !sheet) return;
    d.dy = Math.max(0, e.touches[0].clientY - d.y0);
    sheet.style.transition = "none";
    sheet.style.transform = `translateY(${d.dy}px)`;
  };
  const onTouchEnd = () => {
    const d = drag.current;
    const sheet = sheetRef.current;
    drag.current = null;
    if (!d || !sheet) return;
    sheet.style.transition = "";
    const fast = d.dy / Math.max(1, performance.now() - d.t0) > FLICK_PX_PER_MS;
    if (d.dy > sheet.offsetHeight * DISMISS_SHARE || (fast && d.dy > 24)) leave();
    else sheet.style.transform = "";
  };

  return createPortal(
    <div className={`phone-sheet-layer${shown ? " is-shown" : ""}`} onClick={() => leave()}>
      <div
        ref={sheetRef}
        className="phone-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Sections"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <div className="phone-sheet-grabber" aria-hidden="true" />
        <div className="phone-sheet-head">
          <h2 className="phone-sheet-title">Sections</h2>
          <button type="button" className="phone-sheet-done" onClick={() => leave()}>
            Done
          </button>
        </div>
        <div className="phone-sheet-body">
          <IosList icons>
            {links.map((l) => (
              <IosRow
                key={l.kind}
                icon={<span className="phone-sheet-icon">{l.icon}</span>}
                title={l.label}
                label={l.unread ? `${l.label}, ${l.unread} unread` : undefined}
                trailing={
                  <>
                    {!!l.unread && <span className="phone-sheet-badge">{badge(l.unread)}</span>}
                    {l.active && <span className="phone-sheet-current">Open</span>}
                  </>
                }
                chevron
                onClick={() => leave(() => onPick(l.kind))}
              />
            ))}
          </IosList>
        </div>
      </div>
    </div>,
    document.body,
  );
}
