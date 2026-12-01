/**
 * Every component the app draws today, on one page (``?demo=gallery``,
 * see main.tsx): the real components with the demos' sample data,
 * grouped into sections under a sticky table of contents. Each item says
 * its name and file, and the ones still in the pre-redesign look carry a
 * quiet "old look" tag. A dev page only; nothing in the app links here.
 */

import { useEffect, useRef, useState, type ComponentType } from "react";

import { ThemeToggle } from "../components/ThemeToggle";
import { ChromeSection } from "./gallery/ChromeSection";
import { ConversationSection } from "./gallery/ConversationSection";
import { FoundationsSection } from "./gallery/FoundationsSection";
import { OverlaysSection } from "./gallery/OverlaysSection";
import { PagesSection } from "./gallery/PagesSection";
import { StatesSection } from "./gallery/StatesSection";
import "./gallery/gallery.css";

/** The sections, in page order. */
export const GALLERY_SECTIONS: { id: string; title: string; Section: ComponentType }[] = [
  { id: "foundations", title: "Foundations", Section: FoundationsSection },
  { id: "chrome", title: "Chrome", Section: ChromeSection },
  { id: "conversation", title: "Conversation", Section: ConversationSection },
  { id: "overlays", title: "Overlays", Section: OverlaysSection },
  { id: "pages", title: "Pages", Section: PagesSection },
  { id: "states", title: "States", Section: StatesSection },
];

const THEME_KEY = "ember:theme";

/** `&theme=light|dark` pins the theme before the first paint, the way
 *  the theme toggle stores it, so a screenshot can ask for one. */
function pinThemeFromUrl() {
  const theme = new URLSearchParams(window.location.search).get("theme");
  if (theme !== "light" && theme !== "dark") return;
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage blocked: the attribute below still applies it.
  }
  document.documentElement.dataset.theme = theme;
  delete document.documentElement.dataset.osPrefersLight;
}

/** How many items each section holds, counted from the page. */
function useItemCounts(root: React.RefObject<HTMLElement | null>): Record<string, number> {
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const next: Record<string, number> = {};
    for (const section of el.querySelectorAll<HTMLElement>("[data-gallery-section]")) {
      next[section.dataset.gallerySection ?? ""] = section.querySelectorAll("[data-gallery-item]").length;
    }
    setCounts(next);
  }, [root]);
  return counts;
}

/**
 * Some components take focus when they mount (the interrupted banner, so
 * a keyboard user lands on its actions), which scrolls the page to them. The gallery opens at its top,
 * or at the section the address names.
 */
function useScrollBackToTop() {
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      (document.activeElement as HTMLElement | null)?.blur?.();
      const target = window.location.hash ? document.getElementById(decodeURIComponent(window.location.hash.slice(1))) : null;
      if (target) target.scrollIntoView();
      else window.scrollTo(0, 0);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
}

/** The document scrolls while the gallery is up: the app locks it. */
function useDocumentScroll() {
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add("gallery-scrolls");
    return () => html.classList.remove("gallery-scrolls");
  }, []);
}

export function ComponentGallery() {
  const [themePinned] = useState(() => {
    pinThemeFromUrl();
    return true;
  });
  const body = useRef<HTMLDivElement>(null);
  const counts = useItemCounts(body);
  useDocumentScroll();
  useScrollBackToTop();
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <div className="gallery-root" data-theme-pinned={themePinned}>
      <header className="gallery-top">
        <div>
          <h1>igni · component gallery</h1>
          <p>
            Every component the app uses today, drawn by the real code with the demos' sample data. Each
            item names its component and file; the ones still in the old look say so.
            {total > 0 && ` ${total} items.`}
          </p>
        </div>
        <div className="gallery-top-tools">
          <span>Theme</span>
          <ThemeToggle />
        </div>
      </header>
      <nav className="gallery-toc" aria-label="Sections">
        <ol>
          {GALLERY_SECTIONS.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`}>
                {s.title}
                {counts[s.id] !== undefined && <span className="gallery-toc-count">{counts[s.id]}</span>}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      <main className="gallery-body" ref={body}>
        {GALLERY_SECTIONS.map(({ id, Section }) => (
          <Section key={id} />
        ))}
      </main>
    </div>
  );
}
