/**
 * Helpers for igni mobile's specs (APP-8): open the phone build against
 * this test's fixture backend, swipe, check a screen for sideways
 * scrolling, and scan it with axe.
 *
 * The `iphone` and `pixel` projects (playwright.config.ts) load these
 * specs from the mobile dev server, where `src/mobile` is built in.
 */

import AxeBuilder from "@axe-core/playwright";
import { expect, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { signedInStatus, type FixtureBackend } from "../fixtures/backend";

/** playwright.config.ts's factor for slow machines (CI's container under
 *  emulation sets 6); a wait given here in full is scaled by it too. */
export const SLOW = Number(process.env.IGNI_E2E_TIMEOUT_FACTOR ?? 1);

export const READY = /Message (Ember|igni)/;

/** The chats the fixture phone has; the first is the one open. */
export const PHONE_CHATS = [
  { session_id: "test-session-001", name: "Why does the build fail?" },
  { session_id: "s2", name: "Trace the billing flow end to end" },
  { session_id: "s3", name: "Add tests for auth/middleware.py" },
];

/** A paused call, as igni-core sends it, for the approval screen. */
export const PAUSED = {
  type: "run_paused",
  run_id: "run-1",
  requirements: [
    {
      type: "hitl_request",
      requirement_id: "req-1",
      tool_name: "bash",
      friendly_name: "Run command",
      tool_args: { command: "rm -rf build && npm run build" },
      details: "Rebuild the site from a clean folder",
      agent_path: [],
      editable: false,
    },
  ],
};

/**
 * Open igni mobile signed in, in a stated theme, and wait for the
 * composer. With reduced motion, as a person can set it: the opening
 * then holds no figure in the middle, and every screen is still.
 */
export async function openPhone(
  page: Page,
  backend: FixtureBackend,
  appUrl: string,
  theme: "light" | "dark" = "light",
): Promise<void> {
  // A phone that is set up: signed in, with a model, so the empty chat
  // shows its commands rather than the first-run note, and a few chats,
  // the one open among them.
  backend.onRpc("get_status", () => signedInStatus({ model_configured: true }));
  backend.onRpc("list_sessions", () => ({ sessions: PHONE_CHATS }));
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
  await page.addInitScript((t) => {
    try {
      localStorage.setItem("ember:theme", t);
    } catch {
      /* the theme then follows colorScheme */
    }
  }, theme);
  await page.goto(appUrl);
  // A cold dev server hands each fresh browser the app module by module;
  // with several workers at once the first connection can take a while.
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute("data-placeholder", READY, {
    timeout: 30_000 * SLOW,
  });
  // The opening hides the app until it ends (`opening.ts`), then the
  // root's `data-opening` goes.
  await expect(page.locator("html")).not.toHaveAttribute("data-opening", /./, { timeout: 10_000 * SLOW });
  await settle(page);
}

/** The stand-in igni server's address, and its sign-in's company. */
export const IGNI_SERVER = "https://igni.test";
export const WORK_EMAIL = "ada@acme.test";

/** What the app sent the stand-in igni server. */
export interface SignInSeen {
  authorize?: URL;
  token?: URLSearchParams;
}

/**
 * A stand-in igni server for the sign-in (APP-4). In a browser the app's
 * sign-in sheet is a popup; this server's sign-in page posts the callback
 * back, as igni server's Continue does on the phone, or closes, as a person
 * closing the sheet does. Its API answers the app, cross-origin, as a real
 * one would answer the app's native HTTP; `acme.test` publishes where it is.
 */
export async function igniServer(context: BrowserContext, opts: { closes?: boolean } = {}): Promise<SignInSeen> {
  const seen: SignInSeen = {};
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, accept, content-type",
  };
  await context.route("https://acme.test/.well-known/igni.json", (route) =>
    route.fulfill({ json: { api_url: IGNI_SERVER }, headers: cors }),
  );
  await context.route(`${IGNI_SERVER}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (url.pathname === "/v1/auth/oidc") {
      seen.authorize = url;
      const back = `sh.igni.mobile:/auth/callback?code=abc&state=${url.searchParams.get("state")}`;
      const script = opts.closes
        ? "window.close()"
        : `window.opener.postMessage({ type: "igni-sign-in", url: ${JSON.stringify(back)} }, "*")`;
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><title>Acme sign-in</title><script>${script}</script>`,
      });
    }
    if (url.pathname === "/v1/auth/oidc/token") {
      seen.token = new URLSearchParams(request.postData() ?? "");
      return route.fulfill({ json: { access_token: "tok", token_type: "Bearer", expires_in: 2_592_000 }, headers: cors });
    }
    if (url.pathname === "/v1/portal/me") {
      return route.fulfill({ json: { email: WORK_EMAIL, org_display_name: "Acme" }, headers: cors });
    }
    if (url.pathname === "/v1/me/cloud") {
      // No gateway: in a browser the fixture backend at `?ws=` stands in.
      return route.fulfill({
        json: { cloud: "unavailable", reason: "fleet_not_configured", gateway_url: null },
        headers: cors,
      });
    }
    return route.fulfill({ status: 404, headers: cors });
  });
  return seen;
}

/** The sign-in screen, as a phone with no session opens on it. */
export async function openSignIn(
  page: Page,
  backend: FixtureBackend,
  appUrl: string,
  theme: "light" | "dark" = "light",
): Promise<void> {
  backend.onRpc("get_status", () => signedInStatus({ model_configured: true }));
  backend.onRpc("list_sessions", () => ({ sessions: PHONE_CHATS }));
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
  await page.addInitScript((t) => {
    try {
      localStorage.setItem("ember:theme", t);
    } catch {
      /* the theme then follows colorScheme */
    }
  }, theme);
  // The dev server asks for sign-in with `sign_in` (`session.ts`).
  await page.goto(`${appUrl}&sign_in=1`);
  await expect(page.getByRole("heading", { name: "Sign in to igni" })).toBeVisible({ timeout: 30_000 * SLOW });
  await expect(page.locator("html")).not.toHaveAttribute("data-opening", /./, { timeout: 10_000 * SLOW });
  await settle(page);
}

/**
 * Wait out animations that end (a sheet sliding in measures mid-flight):
 * not endless ones (a spinner), nor ones driven by scrolling (the
 * approval's edge), which never finish on their own.
 */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => {
          const timing = a.effect?.getComputedTiming();
          return timing?.iterations !== Infinity && typeof timing?.duration === "number";
        })
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

/**
 * A one-finger horizontal swipe at height `y`, as touch events: the
 * phone's swipes listen for those, and Playwright has no gesture for
 * them.
 */
export async function swipe(page: Page, fromX: number, toX: number, y = 330): Promise<void> {
  const steps = 10;
  const path = Array.from({ length: steps + 1 }, (_, i) => ({ x: fromX + ((toX - fromX) * i) / steps, y, wait: 16 }));
  await touchPath(page, path);
}

/**
 * A finger held still on `target` past igni mobile's long-press, then
 * lifted. Android sends a `contextmenu` of its own on a long-press, so
 * on the `android` phone the hold sends one too, as the system would;
 * on iOS the app sends its own (src/mobile/longPress.ts).
 */
export async function hold(page: Page, target: Locator, android: boolean): Promise<void> {
  const box = await target.boundingBox();
  if (!box) throw new Error("nothing to hold: the target is not on screen");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await touchPath(page, [{ x, y, wait: HOLD_MS + 150 }], android ? { x, y } : undefined);
}

/** How long igni mobile waits before a touch is a hold (longPress.ts). */
const HOLD_MS = 500;

/**
 * One finger down at the first point, through the rest, and up at the
 * last, waiting `wait` ms after each; with `menuAt`, a `contextmenu` is
 * sent there before the finger lifts. Chromium builds real `Touch`
 * objects; WebKit's are not constructible off iOS, so there the events
 * carry touch-shaped points, which is all the handlers read.
 */
async function touchPath(
  page: Page,
  path: { x: number; y: number; wait: number }[],
  menuAt?: { x: number; y: number },
): Promise<void> {
  await page.evaluate(
    async ({ path, menuAt }) => {
      const target = document.elementFromPoint(path[0].x, path[0].y) ?? document.body;
      const point = (x: number, y: number) => {
        try {
          return new Touch({ identifier: 1, target, clientX: x, clientY: y, pageX: x, pageY: y });
        } catch {
          return { identifier: 1, target, clientX: x, clientY: y, pageX: x, pageY: y };
        }
      };
      const fire = (type: string, x: number, y: number) => {
        const p = point(x, y);
        const down = type === "touchend" ? [] : [p];
        let event: Event;
        try {
          event = new TouchEvent(type, {
            bubbles: true,
            cancelable: true,
            touches: down as Touch[],
            targetTouches: down as Touch[],
            changedTouches: [p as Touch],
          });
        } catch {
          event = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperties(event, {
            touches: { value: down },
            targetTouches: { value: down },
            changedTouches: { value: [p] },
          });
        }
        target.dispatchEvent(event);
      };
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      fire("touchstart", path[0].x, path[0].y);
      await wait(path[0].wait);
      for (const step of path.slice(1)) {
        fire("touchmove", step.x, step.y);
        await wait(step.wait);
      }
      if (menuAt) {
        target.dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: menuAt.x, clientY: menuAt.y, button: 2 }),
        );
      }
      const last = path[path.length - 1];
      fire("touchend", last.x, last.y);
    },
    { path, menuAt },
  );
}

/**
 * Two fingers on `target`, level with its middle, going from `from` to
 * `to` px apart.
 */
export async function pinch(target: Locator, from: number, to: number): Promise<void> {
  await target.evaluate(
    async (el, { from, to }) => {
      const box = el.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const fire = (type: string, apart: number) => {
        const points = [-1, 1].map((side, identifier) => ({
          identifier,
          target: el,
          clientX: x + (side * apart) / 2,
          clientY: y,
        }));
        const down = type === "touchend" ? [] : points;
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperties(event, {
          touches: { value: down },
          targetTouches: { value: down },
          changedTouches: { value: points },
        });
        el.dispatchEvent(event);
      };
      fire("touchstart", from);
      for (let i = 1; i <= 8; i++) {
        fire("touchmove", from + ((to - from) * i) / 8);
        await new Promise((r) => setTimeout(r, 16));
      }
      fire("touchend", to);
    },
    { from, to },
  );
}

/**
 * The chats, as a screen reader opens them: the toggle is a 1 px button
 * on the phone, where a swipe is the way in for everyone else.
 */
export async function openChats(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Show chats" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Hide chats" })).toHaveAttribute("aria-pressed", "true");
  await settle(page);
}

/**
 * The rows that swipe sideways by design, and nothing else: the empty
 * chat's commands (/agents, /skills, …), one line a person swipes, as
 * chosen on 2026-12-26 over a More chip.
 */
export const SWIPES = [".welcome-caps"];

/**
 * Everything on this screen that scrolls sideways or runs off its right
 * edge; empty when the screen fits the phone.
 *
 * - the page itself wider than the viewport;
 * - a container that scrolls sideways (a nav row, a list), except the
 *   ones whose content is code or a table, which keeps its lines, and
 *   {@link SWIPES}, the rows meant to be swiped;
 * - an element that starts on the screen and ends past its right edge,
 *   whether it shows past it or a container cuts it off there.
 *
 * Only what a person can see counts: an element wholly off the screen
 * (a page waiting to slide in), under another (the chat under Files), or
 * moved there on purpose (the chat peeking out beside the chats, a
 * transform) is left alone.
 */
export async function sideways(page: Page): Promise<string[]> {
  return page.evaluate((swipes) => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    const name = (el: Element) => {
      const cls = typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
      const label = el.getAttribute("aria-label") ?? (el.textContent ?? "").trim().slice(0, 30);
      return `<${el.tagName.toLowerCase()}${cls}>${label ? ` "${label}"` : ""}`;
    };
    const page = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    if (page > vw + 1) out.push(`the page is ${page}px wide on a ${vw}px screen`);

    const keepsLines = (el: Element) =>
      el.matches(["pre", "code", "table", ".xterm", ".xterm *", ...swipes].join(", ")) ||
      !!el.querySelector(":scope > pre, :scope > table, :scope > code");
    const shown = (el: Element) => {
      const s = getComputedStyle(el);
      return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) > 0;
    };
    // On top where it shows: the middle of its part on the screen hits it.
    const onTop = (el: Element, r: DOMRect) => {
      const x = (Math.max(r.left, 0) + Math.min(r.right, vw)) / 2;
      const y = (Math.max(r.top, 0) + Math.min(r.bottom, innerHeight)) / 2;
      const hit = document.elementFromPoint(x, y);
      return !!hit && (el === hit || el.contains(hit));
    };
    const moved = (el: Element) => {
      for (let a: Element | null = el; a && a !== document.body; a = a.parentElement) {
        if (getComputedStyle(a).transform !== "none") return true;
      }
      return false;
    };
    const inScroller = (el: Element) => {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const x = getComputedStyle(a).overflowX;
        if (x === "auto" || x === "scroll") return true;
      }
      return false;
    };
    for (const el of Array.from(document.body.querySelectorAll("*"))) {
      if (!shown(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.right <= 0 || r.left >= vw || r.bottom <= 0 || r.top >= innerHeight) continue;
      const s = getComputedStyle(el);
      if ((s.overflowX === "auto" || s.overflowX === "scroll") && el.scrollWidth > el.clientWidth + 1 && !keepsLines(el) && onTop(el, r)) {
        out.push(`${name(el)} scrolls sideways (${el.scrollWidth}px in ${el.clientWidth}px)`);
      }
      // Inside a scroller, the scroller is what to report.
      if (r.right > vw + 1 && r.left < vw - 1 && !inScroller(el) && !moved(el) && onTop(el, r)) {
        out.push(`${name(el)} runs ${Math.round(r.right - vw)}px past the right edge`);
      }
    }
    return out;
  }, SWIPES);
}

/** WCAG 2.0/2.1 A and AA, plus axe's best-practice set, as the desktop's scans. */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"];

/** axe's findings on this screen, one string each; empty when clean. */
export async function axeViolations(page: Page): Promise<string[]> {
  await settle(page);
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const measured = results.passes.reduce((n, p) => n + p.nodes.length, 0);
  expect(measured, "axe checked almost nothing").toBeGreaterThan(20);
  return results.violations.map(
    (v) =>
      `${v.id} (${v.impact}, ${v.nodes.length}×): ${v.help}\n` +
      v.nodes
        .slice(0, 5)
        .map((n) => `    ${n.target.join(" ")}\n      ${n.failureSummary?.split("\n")[1] ?? ""}`)
        .join("\n"),
  );
}

/** What a finger can press. */
const CONTROLS = [
  "a[href]",
  "button",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "summary",
  "[contenteditable=true]",
  ...["button", "link", "tab", "menuitem", "menuitemradio", "menuitemcheckbox", "option", "switch", "checkbox", "radio"].map(
    (r) => `[role=${r}]`,
  ),
].join(", ");

/**
 * The controls on this screen a finger can't reliably hit: for each one
 * shown, on top and not inline in text (WCAG's exception, a link in a
 * sentence), a point `size / 2` out from its centre, up, down, left and
 * right, has to land on the control itself. That is the area a tap
 * actually reaches, padding and any `::before` that widens it included,
 * and a neighbour too close takes the point. 44 pt is iOS's minimum and
 * 48 dp Android's (APP-9). Controls hidden for screen readers only (a
 * 1 px button) are left out: no finger is meant to find them. With
 * `whole`, so are those a bar covers part of on a scrolled page: a scroll
 * away, they are whole.
 */
export async function smallTargets(page: Page, size: number, whole = false): Promise<string[]> {
  return page.evaluate(
    ({ controls, size, whole }) => {
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const name = (el: Element) => {
        const label =
          el.getAttribute("aria-label") ||
          (el as HTMLElement).innerText?.trim().split("\n")[0] ||
          el.getAttribute("title") ||
          el.getAttribute("placeholder") ||
          "";
        const cls = typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/)[0]}` : "";
        return `${el.tagName.toLowerCase()}${cls}${label ? ` "${label.slice(0, 40)}"` : ""}`;
      };
      const hits = (el: Element, x: number, y: number) => {
        const at = document.elementFromPoint(x, y);
        if (!at) return false;
        if (el === at || el.contains(at)) return true;
        // A label passes its tap to the control it names.
        const label = at.closest("label");
        return !!label && (label.control === el || label.contains(el));
      };
      const out: string[] = [];
      for (const el of Array.from(document.querySelectorAll(controls))) {
        if (el.closest(".xterm, [aria-hidden=true], [inert]")) continue;
        if ((el as HTMLButtonElement).disabled) continue;
        // A control inside another is pressed through it.
        if (el.parentElement?.closest(controls)) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 2 || r.height <= 2) continue;
        if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue;
        if (whole && !el.closest(".app-header, .page-head, .phone-tabbar")) {
          // The page's tabs and search stay put under the header.
          const head = Math.max(
            ...Array.from(document.querySelectorAll(".app-header, .page-head"), (e) => e.getBoundingClientRect().bottom),
            0,
          );
          const foot = document.querySelector(".phone-tabbar")?.getBoundingClientRect().top ?? vh;
          if (r.top < head || r.bottom > foot) continue;
          // Nor one a list of its own has scrolled half out of sight.
          let list = el.parentElement;
          while (list && !/auto|scroll/.test(getComputedStyle(list).overflowY)) list = list.parentElement;
          const seen = list?.getBoundingClientRect();
          if (seen && list !== document.documentElement && (r.top < seen.top - 1 || r.bottom > seen.bottom + 1)) continue;
        }
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        if (!hits(el, Math.min(Math.max(cx, 1), vw - 1), Math.min(Math.max(cy, 1), vh - 1))) continue;
        // Inline in a sentence: exempt, as WCAG's target size is.
        if (el.matches("a") && el.closest("p, li, td, blockquote") && getComputedStyle(el).display === "inline") continue;
        // Half a pixel in from the edge's own: a box at a fraction of a
        // pixel is hit-tested rounded, and WebKit gives its last to the next.
        const half = size / 2 - 1.5;
        const points = [
          [cx, cy - half],
          [cx, cy + half],
          [cx - half, cy],
          [cx + half, cy],
        ].map(([x, y]) => [Math.min(Math.max(x, 1), vw - 1), Math.min(Math.max(y, 1), vh - 1)]);
        const missed = points.filter(([x, y]) => !hits(el, x, y));
        if (missed.length) {
          out.push(`${name(el)} is ${Math.round(r.width)}×${Math.round(r.height)}, under ${size}`);
        }
      }
      return out;
    },
    { controls: CONTROLS, size, whole },
  );
}

/**
 * The controls on this screen that only a hover shows: hidden now (no
 * box, no opacity or invisible) inside something that is shown, with a
 * `:hover` rule in the page's styles that would show them. A finger has
 * no hover, so they would never appear (APP-9).
 */
export async function hoverOnly(page: Page): Promise<string[]> {
  return page.evaluate((controls) => {
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const shown = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
    };
    const hidden = (el: Element) => {
      for (let n: Element | null = el; n; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (s.display === "none" || s.visibility === "hidden" || parseFloat(s.opacity) < 0.05) return true;
      }
      return false;
    };
    const split = (list: string) => {
      const parts: string[] = [];
      let depth = 0;
      let start = 0;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c === "(") depth++;
        else if (c === ")") depth--;
        else if (c === "," && depth === 0) {
          parts.push(list.slice(start, i).trim());
          start = i + 1;
        }
      }
      parts.push(list.slice(start).trim());
      return parts;
    };
    // Whether holding `over` shows `control`, read with transitions off so
    // the style is where it ends up rather than where it starts.
    const heldShows = (over: Element, control: Element) => {
      const still = document.createElement("style");
      still.textContent = "*, *::before, *::after { transition: none !important; }";
      document.head.append(still);
      const had = over.hasAttribute("data-held");
      over.setAttribute("data-held", "");
      const shows = !hidden(control);
      if (!had) over.removeAttribute("data-held");
      still.remove();
      return shows;
    };
    const reveals = (style: CSSStyleDeclaration) =>
      ["opacity", "visibility", "display"].some((p) => style.getPropertyValue(p) !== "");
    const rules: CSSStyleRule[] = [];
    const walk = (list: CSSRuleList) => {
      for (const rule of Array.from(list)) {
        if (rule instanceof CSSStyleRule) {
          if (rule.selectorText.includes(":hover") && reveals(rule.style)) rules.push(rule);
        } else if ("cssRules" in rule) {
          walk((rule as CSSGroupingRule).cssRules);
        }
      }
    };
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        walk(sheet.cssRules);
      } catch {
        // A stylesheet from another origin can't be read; igni has none.
      }
    }
    const out = new Set<string>();
    for (const rule of rules) {
      for (const sel of split(rule.selectorText)) {
        if (!sel.includes(":hover") || /:not\([^)]*:hover/.test(sel)) continue;
        const i = sel.indexOf(":hover");
        // The element hovered: the selector up to the compound with :hover.
        const host = sel.slice(0, i).replace(/:hover/g, "") || "*";
        const target = sel.replace(/:hover/g, "");
        let found: Element[];
        try {
          found = Array.from(document.querySelectorAll(target));
        } catch {
          continue;
        }
        for (const el of found) {
          const control = el.matches(controls) ? el : el.querySelector(controls);
          if (!control || !hidden(control)) continue;
          let over: Element | null = null;
          try {
            over = el.closest(host.trim().split(/\s+/).pop()!.replace(/[>+~]$/, "") || "*");
          } catch {
            over = null;
          }
          if (!over || hidden(over) || !shown(over)) continue;
          // Shown by a hold instead (src/mobile/longPress.ts): reachable.
          if (heldShows(over, control)) continue;
          const label =
            control.getAttribute("aria-label") || control.getAttribute("title") || (control as HTMLElement).innerText?.trim() || "";
          out.add(`${control.tagName.toLowerCase()} "${label.slice(0, 40)}" shows only on hover (${sel})`);
        }
      }
    }
    return [...out];
  }, CONTROLS);
}
