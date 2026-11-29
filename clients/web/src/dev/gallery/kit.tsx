/**
 * The gallery's own frame: a section, an item with its caption, and the
 * stages a component is drawn on. Nothing here is a product component —
 * it only lays the real ones out and says what each one is.
 */

import { Component, type CSSProperties, type ErrorInfo, type ReactNode } from "react";

/** One part of the catalogue: a heading and its items. */
export function GallerySection({
  id,
  title,
  lede,
  children,
}: {
  id: string;
  title: string;
  lede: string;
  children: ReactNode;
}) {
  return (
    <section className="gallery-section" id={id} aria-labelledby={`${id}-title`} data-gallery-section={id}>
      <header className="gallery-section-head">
        <h2 id={`${id}-title`}>{title}</h2>
        <p>{lede}</p>
      </header>
      {children}
    </section>
  );
}

/** A labelled run of items inside a section. */
export function GalleryGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="gallery-group">
      <h3 className="gallery-group-title">{title}</h3>
      <div className="gallery-group-body">{children}</div>
    </div>
  );
}

/** One component on the page: the thing itself, then its name and file. */
export function GalleryItem({
  name,
  path,
  oldLook = false,
  note,
  wide = false,
  children,
}: {
  /** What the component is called in the code. */
  name: string;
  /** Its file, from `clients/web/src/`. */
  path: string;
  /** Still the pre-redesign look (the audit's list). */
  oldLook?: boolean;
  /** One line about how it is drawn here, when that differs from the app. */
  note?: string;
  /** Takes the whole row. */
  wide?: boolean;
  children?: ReactNode;
}) {
  return (
    <figure className={`gallery-item${wide ? " gallery-item--wide" : ""}`} data-gallery-item={name}>
      <div className="gallery-item-stage">
        <ItemBoundary name={name}>{children}</ItemBoundary>
      </div>
      <figcaption className="gallery-caption">
        <span className="gallery-caption-name">{name}</span>
        <span className="gallery-caption-path">{path}</span>
        {oldLook && (
          <span className="gallery-old-look" title="Still the pre-redesign look">
            old look
          </span>
        )}
        {note && <span className="gallery-caption-note">{note}</span>}
      </figcaption>
    </figure>
  );
}

/**
 * A box that holds what normally covers the window — toasts, sheets,
 * modals. Its transform makes it the containing block of their
 * `position: fixed`, so they draw inside it instead of over the page.
 */
export function OverlayStage({
  height,
  children,
  style,
}: {
  height: number;
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <div className="gallery-overlay-stage" style={{ height, ...style }}>
      {children}
    </div>
  );
}

/** The app's window at a fixed size: a shell with a main column, so a
 *  page or the chrome lays out the way it does in the app. */
export function WindowStage({
  height,
  children,
  paged = false,
}: {
  height: number;
  children: ReactNode;
  paged?: boolean;
}) {
  return (
    <OverlayStage height={height}>
      <div className="shell">
        <div className={`main${paged ? " main--paged" : ""}`}>{children}</div>
      </div>
    </OverlayStage>
  );
}

/** A component that throws shows its error in its own box, so one broken
 *  item cannot blank the catalogue. */
class ItemBoundary extends Component<{ name: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.warn(`[gallery] ${this.props.name} failed to render`, error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <p className="gallery-render-error" role="alert">
          {this.props.name} could not render here: {this.state.error.message}
        </p>
      );
    }
    return this.props.children;
  }
}
