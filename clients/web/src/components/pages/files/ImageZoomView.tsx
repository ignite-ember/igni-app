/**
 * An image in the viewer, zoomable: the picture at the scale that fits
 * the panel, with the controls Apple's Preview has — zoom out, the level,
 * zoom in and a fit — over its top right corner.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { ExpandIcon, NamedIcon } from "../../Icons";
import { Button } from "../../page/Button";
import { ImageZoom, type ImageZoomView, type Point, type ZoomOutcome } from "./ImageZoom";
import { ScrollTween } from "./scrollTween";
import "./ImageZoomView.css";

/** How long a zoom takes to glide into place. */
const ZOOM_MS = 140;

/** How much of a wheel notch zooms, so a trackpad and a mouse wheel
 *  both feel right. */
const WHEEL_GAIN = 0.0015;

/** Whether the person asked for less motion than the zoom's glide. */
function reducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/** A drag of the picture across the pane. */
interface Drag {
  pointerId: number;
  x: number;
  y: number;
  left: number;
  top: number;
}

export function ImageZoomView({ src, alt }: { src: string; alt: string }) {
  const zoom = useRef(new ImageZoom()).current;
  const tween = useRef(new ScrollTween()).current;
  const paneRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [view, setView] = useState<ImageZoomView>(zoom.view);

  /** Draw a zoom: the new picture, and the pane scrolled to where the
   *  zoom was about. */
  const apply = useCallback(
    (outcome: ZoomOutcome) => {
      setView(outcome.view);
      const el = paneRef.current;
      if (!el) return;
      tween.start(el, outcome.scroll, reducedMotion() ? 0 : ZOOM_MS);
    },
    [tween],
  );

  /** Zoom by a factor, about the pointer when there is one and about the
   *  middle of the pane otherwise. */
  const zoomBy = useCallback(
    (factor: number, anchor?: Point) => {
      const el = paneRef.current;
      if (!el) return;
      const scroll = { x: el.scrollLeft, y: el.scrollTop };
      apply(zoom.zoomBy(factor, anchor ?? zoom.centre(), scroll));
    },
    [apply, zoom],
  );

  /** The next level up, about the middle of the pane. */
  const zoomIn = useCallback(() => {
    const el = paneRef.current;
    if (!el) return;
    apply(zoom.zoomIn(zoom.centre(), { x: el.scrollLeft, y: el.scrollTop }));
  }, [apply, zoom]);

  /** The next level down, about the middle of the pane. */
  const zoomOut = useCallback(() => {
    const el = paneRef.current;
    if (!el) return;
    apply(zoom.zoomOut(zoom.centre(), { x: el.scrollLeft, y: el.scrollTop }));
  }, [apply, zoom]);

  /** Draw the picture at the scale that fits the pane. */
  const fit = useCallback(() => {
    const el = paneRef.current;
    if (!el) return;
    apply(zoom.fit({ x: el.scrollLeft, y: el.scrollTop }));
  }, [apply, zoom]);

  // The pane's size decides the fit scale, so it is measured as the pane
  // is laid out and again whenever it changes.
  useEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    const measure = () => {
      zoom.setPanelSize(el.clientWidth, el.clientHeight);
      setView(zoom.view);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [zoom]);

  // Another file: the picture starts again at the scale that fits.
  useEffect(() => {
    zoom.reset();
    setView(zoom.view);
    const el = paneRef.current;
    if (el) {
      el.scrollLeft = 0;
      el.scrollTop = 0;
    }
  }, [src, zoom]);

  useEffect(() => () => tween.cancel(), [tween]);

  // A wheel with the zoom key zooms the picture about the pointer; a
  // plain wheel scrolls the pane.
  useEffect(() => {
    const el = paneRef.current;
    if (!el) return undefined;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomBy(Math.exp(-event.deltaY * WHEEL_GAIN), {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomBy]);

  // The zoom keys: with the command or control key, and on their own
  // when nothing is being typed into.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      const mod = event.metaKey || event.ctrlKey;
      const plus = event.key === "+" || event.key === "=" || event.key === "Add";
      const minus = event.key === "-" || event.key === "Subtract";
      if (mod && event.key === "0") {
        event.preventDefault();
        fit();
        return;
      }
      if (mod && plus) {
        event.preventDefault();
        zoomIn();
        return;
      }
      if (mod && minus) {
        event.preventDefault();
        zoomOut();
        return;
      }
      if (mod || typing) return;
      if (plus) {
        event.preventDefault();
        zoomIn();
      } else if (minus) {
        event.preventDefault();
        zoomOut();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [fit, zoomIn, zoomOut]);

  const onLoad = (event: React.SyntheticEvent<HTMLImageElement>) => {
    const img = event.currentTarget;
    zoom.setImageSize(img.naturalWidth, img.naturalHeight);
    setView(zoom.view);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !view.pannable) return;
    const el = paneRef.current;
    if (!el) return;
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: el.scrollLeft,
      top: el.scrollTop,
    };
    el.setPointerCapture?.(event.pointerId);
    el.style.cursor = "grabbing";
    event.preventDefault();
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    const el = paneRef.current;
    if (!held || !el || held.pointerId !== event.pointerId) return;
    el.scrollLeft = held.left - (event.clientX - held.x);
    el.scrollTop = held.top - (event.clientY - held.y);
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    const el = paneRef.current;
    if (!el) return;
    el.releasePointerCapture?.(event.pointerId);
    el.style.cursor = "";
  };

  const onDoubleClick = () => {
    const el = paneRef.current;
    if (!el) return;
    apply(zoom.toggleFit({ x: el.scrollLeft, y: el.scrollTop }));
  };

  return (
    <div className={`files-zoom${view.pannable ? " is-pannable" : ""}`}>
      <div
        className="files-zoom-pane"
        ref={paneRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={onDoubleClick}
      >
        <div className="files-zoom-canvas" style={{ width: view.width, height: view.height }}>
          <img
            className="files-zoom-el"
            src={src}
            alt={alt}
            draggable={false}
            onLoad={onLoad}
            style={{ transform: `scale(${view.scale})` }}
          />
        </div>
      </div>
      <div className="files-zoom-bar" role="toolbar" aria-label="Image zoom">
        <Button variant="icon" size="sm" label="Zoom out" onClick={zoomOut}>
          <NamedIcon name="minus" size={14} />
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="files-zoom-level"
          label={view.fit ? "Fitted to the panel" : `${view.label}. Click to fit it to the panel`}
          onClick={fit}
        >
          {view.label}
        </Button>
        <Button variant="icon" size="sm" label="Zoom in" onClick={zoomIn}>
          <NamedIcon name="plus" size={14} />
        </Button>
        <Button variant="icon" size="sm" label="Fit the image to the panel" onClick={fit}>
          <ExpandIcon size={14} />
        </Button>
      </div>
    </div>
  );
}
