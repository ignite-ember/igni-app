/**
 * A diagram in the chat on a phone. The chat draws it at the chat's width,
 * where a wide one is too small to read, so a tap opens it over the whole
 * screen, to pinch and drag like a photo; Done, or Android's back, closes
 * it. It is the chat's own drawing, taken as it is, so it stays sharp at
 * any size.
 */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { ExpandIcon } from "../components/Icons";
import { ImageZoom, type Point, type ZoomOutcome } from "../components/pages/files/ImageZoom";
import { NavButton } from "./Ios";
import { useInnerBack } from "./nativeBack";
import { usePinchZoom } from "./pinchZoom";

export function PhoneDiagram({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<SVGSVGElement | null>(null);
  const show = () => setOpen(frame.current?.querySelector<SVGSVGElement>(".mermaid-diagram > div svg") ?? null);
  return (
    <div
      ref={frame}
      className="phone-diagram"
      onClick={(e) => {
        // The copy button keeps its own tap.
        if (!(e.target as Element).closest("button")) show();
      }}
    >
      {children}
      <button type="button" className="phone-diagram-open" aria-label="Open the diagram" onClick={show}>
        <ExpandIcon size={15} />
      </button>
      {open && createPortal(<DiagramScreen svg={open} onClose={() => setOpen(null)} />, document.body)}
    </div>
  );
}

/** The size a drawing was made at, from its own viewBox. */
export function drawnSize(svg: SVGSVGElement): { width: number; height: number } {
  const [, , width, height] = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  if (width > 0 && height > 0) return { width, height };
  const box = svg.getBoundingClientRect();
  return { width: box.width, height: box.height };
}

function DiagramScreen({ svg, onClose }: { svg: SVGSVGElement; onClose: () => void }) {
  const zoom = useRef(new ImageZoom()).current;
  const dialog = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const pending = useRef<Point | null>(null);
  const [view, setView] = useState(zoom.view);

  useInnerBack(() => {
    onClose();
    return true;
  });

  useLayoutEffect(() => {
    const el = pane.current;
    if (!el || !canvas.current) return undefined;
    const copy = svg.cloneNode(true) as SVGSVGElement;
    copy.removeAttribute("width");
    copy.removeAttribute("height");
    copy.removeAttribute("style");
    canvas.current.replaceChildren(copy);
    const size = drawnSize(svg);
    zoom.setImageSize(size.width, size.height);
    const measure = () => {
      zoom.setPanelSize(el.clientWidth, el.clientHeight);
      setView(zoom.view);
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [svg, zoom]);

  // The pane goes where the zoom put it once the drawing is its new size.
  useLayoutEffect(() => {
    const el = pane.current;
    const to = pending.current;
    if (!el || !to) return;
    pending.current = null;
    el.scrollLeft = to.x;
    el.scrollTop = to.y;
  }, [view]);

  const draw = (outcome: ZoomOutcome) => {
    pending.current = outcome.scroll;
    setView(outcome.view);
  };
  const scroll = (): Point => ({ x: pane.current?.scrollLeft ?? 0, y: pane.current?.scrollTop ?? 0 });
  usePinchZoom(pane, zoom, draw, () => draw(zoom.fit(scroll())));

  // The keyboard and VoiceOver go to the screen, and back where they were.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    return () => before?.focus?.();
  }, []);

  return (
    <div
      ref={dialog}
      className="phone-diagram-screen modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Diagram"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="phone-diagram-bar">
        <NavButton label="Zoom out" onClick={() => draw(zoom.zoomOut(zoom.centre(), scroll()))}>
          −
        </NavButton>
        <NavButton label="Zoom in" onClick={() => draw(zoom.zoomIn(zoom.centre(), scroll()))}>
          +
        </NavButton>
        <NavButton strong onClick={onClose}>
          Done
        </NavButton>
      </div>
      <div
        ref={pane}
        className="phone-diagram-pane"
        onDoubleClick={() => draw(zoom.toggleFit(scroll()))}
      >
        <div ref={canvas} className="phone-diagram-canvas" style={{ width: view.width, height: view.height }} />
      </div>
    </div>
  );
}
