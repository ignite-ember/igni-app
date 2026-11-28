/**
 * UI sandbox for the file viewer's image (``?demo=image-zoom``, see
 * main.tsx): the picture at the scale that fits the panel, with the
 * zoom controls over it, so they can be seen and driven without a
 * backend.
 */

import { ImageZoomView } from "../components/pages/files/ImageZoomView";
import sampleUrl from "./fixtures/zoom-sample.png";

export function ImageZoomDemo() {
  return (
    <main
      style={{
        padding: 24,
        display: "grid",
        gap: 16,
        height: "100vh",
        boxSizing: "border-box",
      }}
    >
      <h1 style={{ margin: 0, fontSize: "var(--text-xl)" }}>Image viewer · zoom sandbox</h1>
      <section
        aria-label="Image"
        style={{
          display: "flex",
          minHeight: 0,
          height: 560,
          width: "100%",
          maxWidth: 980,
          margin: "0 auto",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)",
          overflow: "hidden",
        }}
      >
        <ImageZoomView src={sampleUrl} alt="Sample picture" />
      </section>
    </main>
  );
}
