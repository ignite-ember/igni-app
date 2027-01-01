import { createContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import type { PageRoute } from "../chat/pageStack";
import { useSwipeBack, useInnerBack, usePhoneLayout } from "../mobile";
import { FadeScroll } from "./page/FadeScroll";
import { isTerminalKey } from "./terminal/terminalKeys";

export interface PageContextValue {
  trail: readonly PageRoute[];
  onCrumb: (index: number) => void;
  onBack: () => void;
  onClose: () => void;
  /** igni mobile: kept under the chat, out of sight, while another tab
   *  shows (the docked extension's page, App). Never set elsewhere. */
  parked?: boolean;
}

/**
 * Set when the subtree is being rendered as a page rather than a modal.
 *
 * `panels/Drawer` reads it and delegates here. That indirection is what
 * kept the conversion to one edit instead of nine: every panel keeps
 * its own `title`, `headerExtras` and `toolbar`, and only the frame
 * around them changes.
 */
export const PageContext = createContext<PageContextValue | null>(null);

/**
 * Depth the panel owns, handed up so the trail can show it.
 *
 * `labels` are the crumbs below the destination — `["acme-tools"]`
 * under Plugins. `onTruncate(i)` asks the panel to make level `i` the
 * deepest; `-1` means back to its own root.
 *
 * A prop rather than a context, because the panel renders the
 * `Drawer` that renders this shell — it is the shell's parent, so a
 * provider down here would be invisible to it. (It was, and driving
 * the real thing is what showed it: the title changed and the trail
 * did not.)
 */
export interface PanelLevels {
  labels: string[];
  onTruncate: (index: number) => void;
}

export function PageShell({
  trail,
  levels,
  title,
  headerExtras,
  toolbar,
  titleInBody,
  selfScrolling,
  onCrumb,
  onBack,
  onClose,
  parked,
  children,
}: {
  /** Breadcrumbs, root first. The last entry is this page. */
  trail: readonly PageRoute[];
  /** Falls back to the last crumb's label when not given. */
  title?: ReactNode;
  /** Between the title and the close button — inline search, status
   *  pills. Same slot `Drawer` offers. */
  headerExtras?: ReactNode;
  /** Row under the header. Fixed with it: the list scrolls and fades
   *  under both. Same slot `Drawer` offers. */
  toolbar?: ReactNode;
  /** The body opens with its own heading, so this bar must not draw
   *  one too. See where it is read, below. */
  titleInBody?: boolean;
  /** The body is a frame that scrolls itself (an extension's page). */
  selfScrolling?: boolean;
  /** Depth inside the rendered panel, if it has any. */
  levels?: PanelLevels;
  /** A crumb was clicked: truncate to `index`. */
  onCrumb: (index: number) => void;
  /** Back one level. At the root this is the same as `onClose`. */
  onBack: () => void;
  /** Leave the pages and return to the chat. */
  onClose: () => void;
  /** igni mobile: kept, hidden, under the chat or another tab, so its
   *  tab goes back to it as it was (the docked extension's, App). Out of
   *  reach meanwhile: no swipe, back button, Esc or header title of its
   *  own. Never set on the desktop or the web. */
  parked?: boolean;
  children: ReactNode;
}) {
  // Depth the rendered panel owns — `PluginsPanel` opening a
  // plugin — so there is one trail
  // rather than the chrome's and the panel's stacked on top of it.
  const panelCrumbs = levels?.labels ?? [];

  // Back goes up one *crumb*, wherever that crumb came from: out of a
  // plugin before out of Plugins. Without this, Esc inside a
  // plugin would leave the destination entirely and skip the level
  // the user was actually in.
  const back = () => {
    if (panelCrumbs.length) levels?.onTruncate(panelCrumbs.length - 2);
    else onBack();
  };

  // igni mobile draws no trail: a swipe right goes back a level, as iOS
  // pops a pushed screen, and from a page's top level back to the chat it
  // was opened over (`back` is `onClose` there); a swipe on the chat then
  // shows the chats. Android's back button goes back a level too, before
  // it closes the page.
  const phone = usePhoneLayout();
  const hasLevelAbove = panelCrumbs.length > 0 || trail.length > 1;
  useSwipeBack(phone && !parked, back, trail.length + panelCrumbs.length);
  useInnerBack(() => {
    if (parked || !phone || !hasLevelAbove) return false;
    back();
    return true;
  });

  // Esc pops one level rather than dumping you all the way out — with
  // a trail, "back" and "close" stopped being the same thing.
  //
  // Capture phase and `stopPropagation` for the reason `Drawer`
  // documents: the app-level Esc cancels the running turn, and it must
  // not also fire while a page is open. The overlay check is the same
  // deal — a file preview sits on top and owns Esc while it is there,
  // and so does an open overflow menu: this listener is on the capture
  // phase, so without the check it would navigate away before the menu
  // ever saw the key that was meant to close it.
  //
  // Every overlay has to be in that list, which is the cost of
  // catching the key first. The notifications panel was not, and the
  // symptom was not "Escape does nothing" — it was Escape closing
  // the *page underneath* while the panel stayed open, because this
  // handler ran, navigated, and swallowed the key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (parked || e.key !== "Escape" || isTerminalKey(e)) return;
      if (
        document.querySelector(
          ".file-preview, .modal-overlay, .overflow-list, .notify-panel, .files-menu, .ios-sheet-overlay",
        )
      )
        return;
      e.stopPropagation();
      back();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // `back` closes over the current levels; re-bind when they change.
  }, [onBack, levels, panelCrumbs.length, parked]);

  const here = trail[trail.length - 1];
  const leaf = panelCrumbs.length ? panelCrumbs[panelCrumbs.length - 1] : here?.label;

  // The breadcrumb renders into the header's slot when one exists (a page
  // over the chat), so the trail sits beside the sidebar toggle; it falls
  // back to inline (a modal, or a test that renders no header).
  const [crumbSlot, setCrumbSlot] = useState<HTMLElement | null>(null);
  // igni mobile draws a page's title in the header's own row (AppHeader).
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setTitleSlot(phone ? document.getElementById("app-header-title") : null);
  }, [phone]);
  useEffect(() => {
    setCrumbSlot(document.getElementById("app-header-crumbs"));
  }, []);

  const crumbs = (
    <nav className="page-crumbs" aria-label="Breadcrumb">
        <button className="page-crumb" onClick={onClose}>
          Chat
        </button>
        {trail.map((route, i) => {
          // A destination is only the last crumb when the panel inside
          // it is at its own root. With panel depth below it, clicking
          // it means "back to the top of this destination", which only
          // the panel can do.
          const lastRoute = i === trail.length - 1;
          const last = lastRoute && !panelCrumbs.length;
          return (
            <span key={`${route.kind}-${i}`} className="page-crumb-group">
              <span className="page-crumb-sep" aria-hidden="true">
                /
              </span>
              {last ? (
                <span className="page-crumb current" aria-current="page">
                  {route.label}
                </span>
              ) : (
                <button
                  className="page-crumb"
                  onClick={() => (lastRoute ? levels?.onTruncate(-1) : onCrumb(i))}
                >
                  {route.label}
                </button>
              )}
            </span>
          );
        })}
        {panelCrumbs.map((label, i) => {
          const last = i === panelCrumbs.length - 1;
          return (
            <span key={`level-${i}`} className="page-crumb-group">
              <span className="page-crumb-sep" aria-hidden="true">
                /
              </span>
              {/* ``title`` on both: these are document names, which
                  are the one crumb that can be any length and so the
                  one that gets cut. The whole of it stays a hover
                  away. */}
              {last ? (
                <span
                  className="page-crumb page-crumb-name current"
                  aria-current="page"
                  title={label}
                >
                  {label}
                </span>
              ) : (
                <button
                  className="page-crumb page-crumb-name"
                  title={label}
                  onClick={() => levels?.onTruncate(i)}
                >
                  {label}
                </button>
              )}
            </span>
          );
        })}
    </nav>
  );

  const titleEl = titleInBody ? null : <h1 className="page-title">{title ?? leaf}</h1>;
  const titleHere = !titleInBody && !titleSlot;
  const head =
    titleHere || headerExtras ? (
      <div className="page-head">
        {titleHere ? titleEl : null}
        {headerExtras ? (
          <div className="page-head-extras">{headerExtras}</div>
        ) : (
          <div className="header-spacer" />
        )}
      </div>
    ) : null;
  const chrome =
    head || toolbar ? (
      <>
        {head}
        {toolbar && <div className="page-toolbar">{toolbar}</div>}
      </>
    ) : undefined;

  return (
    <section
      className="page"
      aria-label={here?.label ?? "Page"}
      data-parked={parked ? "" : undefined}
      inert={parked || undefined}
    >
      {/* The swipe back has a button too, for VoiceOver, Switch Control and
          a keyboard: unseen, and first on the page. */}
      {phone && !parked && (
        <button type="button" className="ui-visually-hidden" onClick={back}>
          Back
        </button>
      )}
      {parked ? null : crumbSlot ? createPortal(crumbs, crumbSlot) : crumbs}
      {!parked && titleSlot && titleEl ? createPortal(titleEl, titleSlot) : null}

      {/* A page whose body opens with its own heading — a document —
          would otherwise show its name twice: once in this bar, and
          again four lines below it. The trail above still says where
          you are, so the bar is not carrying that on its own. With
          the title gone and no actions left, it holds nothing, and a
          rule across an empty row is just a rule. */}
      {/* The page's title is the window's level-one heading while the
          page is open: the conversation behind it, which holds the
          chat's own <h1>, is hidden (``.main--paged``), so with an <h2>
          here assistive technology found no <h1> at all (R683). A body
          that carries its own title still gets one, out of sight. */}
      {/* The header row — title, tabs, search, filter, sort, actions —
          and the toolbar are the scroller's fixed chrome: they stay put
          and the list fades out under them. Without either, the body
          scrolls up under the app header like the chat. FadeScroll
          owns all of it, so no page decides how it scrolls. */}
      {titleInBody && <h1 className="sr-only">{title ?? leaf}</h1>}
      <FadeScroll chrome={chrome} className="page-body" selfScrolling={selfScrolling}>
        <div className="page-measure">{children}</div>
      </FadeScroll>
    </section>
  );
}
