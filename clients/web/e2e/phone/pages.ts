/**
 * igni's pages on a phone: each destination (agents, plugins, scheduled
 * tasks, …) and each thing's own page, filled as a person's would be. The
 * layout and touch checks walk this list as they do `PHONE_SCREENS`
 * (pages.spec.ts).
 *
 * What fills them is the gallery's own data (`src/dev`), read from the dev
 * server, so the pages here are the ones the gallery shows.
 */

import type { Page } from "@playwright/test";

import type { FixtureBackend } from "../fixtures/backend";
import { settle, SLOW } from "./phone";

export interface PhonePage {
  name: string;
  /** The route's kind and the page's title. */
  kind: string;
  label: string;
  /** From the page's top level on, if it is a page under it. */
  steps?: ((page: Page) => Promise<void>)[];
  /** What says the page is there. */
  shows: string | RegExp;
}

/** On the page itself: the chat's own cards stay in the document under it. */
const card =
  (text: string) =>
  (page: Page): Promise<void> =>
    page.locator(".page .entity-card", { hasText: text }).first().click({ position: { x: 90, y: 24 } });
const press =
  (selector: string, hasText?: string | RegExp) =>
  (page: Page): Promise<void> =>
    page.locator(`.page ${selector}, .app-header ${selector}`, hasText ? { hasText } : {}).first().click();

export const PHONE_PAGES: PhonePage[] = [
  { name: "agents", kind: "agents", label: "Agents", shows: "code-reviewer" },
  { name: "an agent", kind: "agents", label: "Agents", steps: [card("code-reviewer")], shows: "code-reviewer" },
  { name: "an unsaved agent", kind: "agents", label: "Agents", steps: [card("triage-bot")], shows: "triage-bot" },
  { name: "skills", kind: "skills", label: "Skills", shows: "/commit" },
  { name: "a skill", kind: "skills", label: "Skills", steps: [card("/commit")], shows: "/commit" },
  { name: "hooks", kind: "hooks", label: "Hooks", shows: /block-env/ },
  { name: "a hook", kind: "hooks", label: "Hooks", steps: [press(".hooks-row-link", "block-env")], shows: /block-env/ },
  { name: "mcp servers", kind: "mcp", label: "MCPs", shows: "github" },
  { name: "an mcp server", kind: "mcp", label: "MCPs", steps: [card("github")], shows: "github" },
  { name: "a failed mcp server", kind: "mcp", label: "MCPs", steps: [card("sentry")], shows: "sentry" },
  { name: "plugins", kind: "plugins", label: "Plugins", shows: "api-security-testing" },
  {
    name: "installed plugins",
    kind: "plugins",
    label: "Plugins",
    steps: [press(".page-tab", "Installed")],
    shows: "commit-helper",
  },
  {
    name: "marketplaces",
    kind: "plugins",
    label: "Plugins",
    steps: [press("[aria-label='Manage marketplaces']")],
    shows: "Refresh all",
  },
  { name: "a plugin", kind: "plugins", label: "Plugins", steps: [card("api-security-testing")], shows: "api-security-testing" },
  { name: "extensions", kind: "extensions", label: "Extensions", shows: "Figma" },
  { name: "an extension's settings", kind: "extensions", label: "Extensions", steps: [card("Figma")], shows: "Settings" },
  { name: "scheduled tasks", kind: "schedule", label: "Scheduled tasks", shows: /Nightly/ },
  { name: "a scheduled task", kind: "schedule", label: "Scheduled tasks", steps: [card("Nightly")], shows: /Nightly/ },
  {
    name: "a failed scheduled task",
    kind: "schedule",
    label: "Scheduled tasks",
    steps: [press(".page-tab", "Failed"), card("Rotate")],
    shows: /Rotate/,
  },
  {
    name: "a scheduled task being changed",
    kind: "schedule",
    label: "Scheduled tasks",
    steps: [card("Nightly"), press("button", "Edit")],
    shows: "Edit task",
  },
  {
    name: "a new scheduled task",
    kind: "schedule",
    label: "Scheduled tasks",
    steps: [press("[aria-label='Schedule a new task']")],
    shows: "Approvals",
  },
  { name: "background processes", kind: "watcher", label: "Watcher", shows: "npm run dev" },
  {
    name: "a process's output",
    kind: "watcher",
    label: "Watcher",
    steps: [press(".watcher-row-toggle", "npm run dev")],
    shows: /VITE v/,
  },
  { name: "a loop", kind: "loop", label: "Loop", shows: /stale TODOs/ },
  { name: "programs", kind: "programs", label: "Programs", shows: "Make an approver token" },
  { name: "workflows", kind: "workflows", label: "Workflows", shows: "refactor-to-standards" },
  {
    name: "a workflow",
    kind: "workflows",
    label: "Workflows",
    steps: [card("refactor-to-standards")],
    shows: "refactor-to-standards",
  },
  { name: "context", kind: "context", label: "Context", shows: /48/ },
  { name: "help", kind: "help", label: "Help", shows: "/compact" },
];

type Data = Record<string, unknown>;
let data: Promise<Data> | null = null;

/** The gallery's data, read once for this worker. */
async function galleryData(page: Page): Promise<Data> {
  data ??= (async () => {
    await page.goto("/?demo=gallery");
    return page.evaluate(async () => {
      const read = (path: string) => import(/* @vite-ignore */ path) as Promise<Record<string, unknown>>;
      const from = await Promise.all(
        ["gallery/PagesSection.tsx", "PanelsDemo.tsx", "PluginsCatalogDemo.tsx"].map((f) => read(`/src/dev/${f}`)),
      );
      return JSON.parse(JSON.stringify(Object.assign({}, ...from))) as Record<string, unknown>;
    });
  })();
  data.catch(() => {
    data = null;
  });
  return data;
}

/** Answer igni's reads with what fills the pages. Before the app opens. */
export async function fillPages(page: Page, backend: FixtureBackend): Promise<void> {
  const d = await galleryData(page);
  const plugin = {
    name: "commit-helper",
    root_path: "/Users/ada/.igni/plugins/commit-helper",
    skills: [{ name: "commit", description: "Stage and commit with a conventional message." }],
    agents: [{ name: "drafter", description: "Drafts a commit message." }],
    hooks: [{ event: "PreToolUse", count: 1 }],
    mcp_servers: [],
    tools: [],
    readme: "# commit-helper\n\nDrafts messages.\n\nRun `/commit` with your changes staged.",
  };
  const answers: Data = {
    get_agent_details: d.AGENTS,
    get_skill_details: d.SKILLS,
    get_skill_definitions: d.SKILLS,
    get_hooks_details: d.HOOKS,
    get_mcp_server_details: d.MCP_SERVERS,
    list_mcp_approvals: d.MCP_APPROVALS,
    ensure_mcp: {},
    get_plugin_details: d.INSTALLED_WIRE,
    get_marketplaces: d.CATALOG_WIRE,
    get_plugin_contents: plugin,
    preview_plugin: plugin,
    get_scheduled_tasks: d.TASKS,
    list_secret_names: { names: ["GITHUB_TOKEN", "STRIPE_WEBHOOK_SECRET"] },
    // Two of them run, so the chat's header has its badge.
    list_background_processes: d.PROCESSES,
    read_process_tail: {
      output:
        "  VITE v8.3.5  ready in 305 ms\n\n12:01:44 [vite] hmr update /src/components/panels/schedule/runs/TaskEditorWithALongName.tsx\n",
      is_running: true,
      exit_code: null,
    },
    list_workflows: d.WORKFLOWS,
    get_context_breakdown: { total: 48200, runs: 39800, floor: 8400 },
    loop_status: {
      active: true,
      prompt: "scan the repo for stale TODOs and propose a triage",
      paused: true,
      iteration_index: 2,
      iterations_remaining: 3,
      cap_explicit: true,
      announced_total: null,
    },
    list_extensions: { extensions: d.EXTENSIONS },
  };
  for (const [method, answer] of Object.entries(answers)) backend.onRpc(method, () => answer);
}

/** From the chat to one of {@link PHONE_PAGES}. */
export async function openPage(page: Page, backend: FixtureBackend, to: PhonePage): Promise<void> {
  const [window] = backend.windows.ids();
  backend.windows.extensionWrites(window, "route", [{ kind: to.kind, label: to.label }]);
  await page.locator(".main--paged").waitFor({ timeout: 10_000 * SLOW });
  for (const step of to.steps ?? []) await step(page);
  await page.locator(".page, .ios-sheet").getByText(to.shows).first().waitFor({ timeout: 10_000 * SLOW });
  await settle(page);
}

/** What of igni's own words is cut on the page: by an ellipsis or by a box
 *  that hides the rest. A title that says it runs on (`.header-title`) and
 *  a card's one-line summary, whole on its own page, are left out. */
export async function cutText(page: Page, root = ".page"): Promise<string[]> {
  return page.evaluate((root) => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll(`:is(${root}) *`))) {
      if (el.closest("[aria-hidden=true], select, textarea, input, .ui-visually-hidden, .entity-card-desc")) continue;
      if (!Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (r.width < 3 || r.height < 3 || s.visibility === "hidden") continue;
      const hides = s.overflowX === "hidden" || s.overflowX === "clip";
      if (hides && el.scrollWidth > el.clientWidth + 1) {
        out.push(`${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} "${el.textContent!.trim().slice(0, 50)}"`);
      }
    }
    return out;
  }, root);
}
