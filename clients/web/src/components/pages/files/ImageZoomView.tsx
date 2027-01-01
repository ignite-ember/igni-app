/**
 * An image in the viewer, zoomable: the picture at the scale that fits
 * the panel, with the controls Apple's Preview has — zoom out, the level,
 * zoom in and a fit — over its top right corner.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { usePinchZoom } from "../../../mobile";
import { ExpandIcon, NamedIcon } from "../../Icons";
import { Button } from "../../page/Button";
import { ImageZoom, type ImageZoomView, type Point, type ZoomOutcome } from "./ImageZoom";
import { ScrollTween } from "./scrollTween";
import "./ImageZoomView.css";

/** How long a zoom takes to glide into place. */
const ZOOM_MS = 140;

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
  const imgRef = useRef<HTMLImageElement>(null);
  const drag = useRef<Drag | null>(null);
  /** Where a wheel zoom put the pane, applied once the picture is its
   *  new size. */
  const pending = useRef<Point | null>(null);
  const [view, setView] = useState<ImageZoomView>(zoom.view);

  /** Whether the picture glides into a new scale (a button, a key) or
   *  follows a gesture at once (a wheel). */
  const glide = useCallback((on: boolean) => {
    imgRef.current?.classList.toggle("is-gliding", on);
  }, []);

  /** Draw a zoom: the new picture, and the pane scrolled to where the
   *  zoom was about. */
  const apply = useCallback(
    (outcome: ZoomOutcome) => {
      glide(true);
      setView(outcome.view);
      const el = paneRef.current;
      if (!el) return;
      tween.start(el, outcome.scroll, reducedMotion() ? 0 : ZOOM_MS);
    },
    [glide, tween],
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
  // plain wheel scrolls the pane. The picture follows the fingers: the
  // new scale and the new scroll are applied at once, with no glide to
  // wait for, so a pinch moves the picture as it happens.
  useEffect(() => {
    const el = paneRef.current;
    if (!el) return undefined;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      // A glide from an earlier step would fight this one.
      tween.cancel();
      glide(false);
      const rect = el.getBoundingClientRect();
      const outcome = zoom.zoomByWheel(
        event.deltaY,
        { x: event.clientX - rect.left, y: event.clientY - rect.top },
        { x: el.scrollLeft, y: el.scrollTop },
      );
      pending.current = outcome.scroll;
      // The picture is drawn in the same frame as the gesture, so it
      // moves with the fingers rather than a frame behind them.
      flushSync(() => setView(outcome.view));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [glide, tween, zoom]);

  // The pane goes where a wheel zoom put it, as soon as the picture is
  // its new size — the scroll cannot be set before that, or the pane
  // would not let it go that far.
  useLayoutEffect(() => {
    const el = paneRef.current;
    const to = pending.current;
    if (!el || !to) return;
    pending.current = null;
    el.scrollLeft = to.x;
    el.scrollTop = to.y;
  }, [view]);

  // Two fingers on igni mobile: under them at once, as a wheel zoom is.
  usePinchZoom(
    paneRef,
    zoom,
    (outcome) => {
      tween.cancel();
      glide(false);
      pending.current = outcome.scroll;
      flushSync(() => setView(outcome.view));
    },
    fit,
  );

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
            ref={imgRef}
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
