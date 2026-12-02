/**
 * Each chat is its own workspace, in a real browser against the fixture
 * backend: the files open in the dock and the terminal tabs are the
 * chat's. Switching chat shows the other chat's; coming back shows what
 * was left there, its shell still running and redrawn. The fixture
 * keeps each window's workspace per session as igni-core does, and
 * plays each chat's shells by the session the call names.
 */

import type { Page } from "@playwright/test";

import { signedInStatus } from "./fixtures/backend";
import { expect, test, type FixtureBackend } from "./fixtures/embed";

const SHOTS = "shots/per-chat";

const SESSIONS = [
  { session_id: "chat-api", name: "Fix the API pagination", project_dir: "/tmp/test-project", updated_at: 1_700_000_200 },
  { session_id: "chat-docs", name: "Rewrite the install guide", project_dir: "/tmp/test-project", updated_at: 1_700_000_100 },
];

const FILES = ["README.md", "docs/install.md", "docs/upgrade.md", "src/api/pages.py", "src/api/routes.py", "tests/test_pages.py"];

const TEXT: Record<string, string> = {
  "README.md": "# Acme API\n\nA small service with paged endpoints.\n",
  "docs/install.md": "# Installing\n\n1. Download the release.\n2. Run `acme init`.\n3. Start the service.\n",
  "docs/upgrade.md": "# Upgrading\n\nStop the service, replace the binary, start it again.\n",
  "src/api/pages.py": "def page(items, size, cursor=None):\n    start = int(cursor or 0)\n    return items[start : start + size], start + size\n",
  "src/api/routes.py": "from src.api.pages import page\n\n\ndef list_orders(request):\n    return page(ORDERS, request.size, request.cursor)\n",
  "tests/test_pages.py": "def test_the_last_page_has_no_cursor():\n    assert page([1, 2, 3], 2, 2)[1] is None\n",
};

/** The fixture's shells, kept per chat as igni keeps them. */
function playShells(backend: FixtureBackend) {
  let n = 0;
  const running = new Map<string, { terminal_id: string; shell: string; cwd: string }[]>();
  const printed = new Map<string, string>();
  const chatOf = (envelope: Record<string, unknown>) => String(envelope.session_id ?? "");
  backend.onRpc("terminal_open", (_args, envelope) => {
    const chat = chatOf(envelope);
    const shell = { terminal_id: `${chat}-t${++n}`, shell: "/bin/zsh", cwd: "/tmp/test-project" };
    running.set(chat, [...(running.get(chat) ?? []), shell]);
    return shell;
  });
  backend.onRpc("terminal_list", (_args, envelope) => ({ terminals: running.get(chatOf(envelope)) ?? [] }));
  backend.onRpc("terminal_attach", (args, envelope) => {
    const found = (running.get(chatOf(envelope)) ?? []).find((t) => t.terminal_id === args.terminal_id);
    if (!found) throw new Error(`terminal_attach: no terminal '${String(args.terminal_id)}' is open in this chat`);
    return { ...found, scrollback: printed.get(found.terminal_id) ?? "" };
  });
  backend.onRpc("terminal_input", (args) => ({ terminal_id: args.terminal_id }));
  backend.onRpc("terminal_resize", (args) => ({ terminal_id: args.terminal_id }));
  backend.onRpc("terminal_close", (args) => ({ terminal_id: args.terminal_id }));
  const print = (terminalId: string, data: string) => {
    printed.set(terminalId, (printed.get(terminalId) ?? "") + data);
    backend.pushEvent({ type: "push_notification", channel: "terminal_output", payload: { terminal_id: terminalId, data } });
  };
  return { running, print };
}

function mock(backend: FixtureBackend) {
  backend.onRpc("get_status", () => signedInStatus({ model_configured: true }));
  backend.onRpc("list_sessions", () => ({ sessions: SESSIONS }));
  backend.onRpc("complete_files", () => ({ matches: FILES, total: FILES.length }));
  backend.onRpc("read_file", (args) => {
    const path = String(args.path);
    const contents = TEXT[path] ?? "";
    return { path, contents, size: contents.length, language: "" };
  });
  return playShells(backend);
}

async function openChat(page: Page, name: string) {
  await page.locator(".session-item", { hasText: name }).click();
  await expect(page.locator(".session-item.current")).toContainText(name);
}

async function openFile(page: Page, path: string) {
  const search = page.getByRole("textbox", { name: "Search files" });
  await search.fill(path);
  const name = path.slice(path.lastIndexOf("/") + 1);
  await page.locator(".files-nav").getByText(name, { exact: true }).click();
  await expect(activeFile(page)).toContainText(path.slice(path.lastIndexOf("/") + 1));
}

const activeFile = (page: Page) => page.locator('[aria-label="Open files"] .files-tab.is-active');
const fileTabs = (page: Page) => page.getByRole("tablist", { name: "Open files" }).getByRole("tab");
const terminalTabs = (page: Page) => page.getByRole("complementary").locator(".terminal-tab");

test.describe("each chat is its own workspace", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("two chats show their own files and terminals, and each comes back as it was left", async ({
    page,
    backend,
    appUrl,
  }) => {
    const shells = mock(backend);
    await page.goto(appUrl);
    await expect(page.locator(".composer-editable")).toBeVisible();

    // The first chat: two files and a terminal.
    await openChat(page, "Fix the API pagination");
    await page.getByRole("button", { name: "Files", exact: true }).click();
    await openFile(page, "src/api/pages.py");
    await openFile(page, "src/api/routes.py");
    await page.getByRole("button", { name: "Terminal", exact: true }).click();
    await expect.poll(() => shells.running.get("chat-api")?.length ?? 0).toBe(1);
    shells.print("chat-api-t1", "$ pytest tests/test_pages.py\r\n\x1b[32m3 passed\x1b[0m in 0.12s\r\n$ ");
    const dock = page.getByRole("complementary", { name: "Files and terminal" });
    await expect(dock.locator(".xterm-rows")).toContainText("3 passed");
    await expect(fileTabs(page)).toHaveText(["pages.py", "routes.py"]);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${SHOTS}/chat-api.png` });

    // The second chat: nothing open of its own yet.
    await openChat(page, "Rewrite the install guide");
    await expect(fileTabs(page)).toHaveCount(0);
    await expect(terminalTabs(page)).toHaveCount(0);
    await expect(dock.getByText("No terminals open.")).toBeVisible();
    await openFile(page, "docs/install.md");
    await dock.getByRole("button", { name: "New terminal" }).first().click();
    await expect.poll(() => shells.running.get("chat-docs")?.length ?? 0).toBe(1);
    shells.print("chat-docs-t2", "$ acme init --dry-run\r\nwould write acme.toml\r\n$ ");
    await expect(dock.locator(".xterm-rows")).toContainText("would write acme.toml");
    await expect(dock.locator(".xterm-rows")).not.toContainText("3 passed");
    await expect(fileTabs(page)).toHaveText(["install.md"]);
    // The first chat's shell runs on while this chat is shown.
    shells.print("chat-api-t1", "pytest -q\r\n\x1b[32m12 passed\x1b[0m\r\n$ ");
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${SHOTS}/chat-docs.png` });

    // Back to the first: its files, its terminal, and what it printed meanwhile.
    await openChat(page, "Fix the API pagination");
    await expect(fileTabs(page)).toHaveText(["pages.py", "routes.py"]);
    await expect(activeFile(page)).toContainText("routes.py");
    await expect(terminalTabs(page)).toHaveCount(1);
    await expect(dock.locator(".xterm-rows")).toContainText("12 passed");
    await expect(dock.locator(".xterm-rows")).not.toContainText("would write acme.toml");
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${SHOTS}/chat-api-again.png` });

    const closes = backend.received().filter((m) => m.type === "rpc_request" && m.method === "terminal_close");
    expect(closes).toEqual([]);
    // Every terminal call named its chat.
    const opens = backend.received().filter((m) => m.type === "rpc_request" && m.method === "terminal_open");
    expect(opens.map((m) => m.session_id)).toEqual(["chat-api", "chat-docs"]);
  });

  test("a reloaded window finds each chat's files and reattaches to its running shell", async ({
    page,
    backend,
    appUrl,
  }) => {
    const shells = mock(backend);
    await page.goto(appUrl);
    await openChat(page, "Fix the API pagination");
    await page.getByRole("button", { name: "Files", exact: true }).click();
    await openFile(page, "README.md");
    await page.getByRole("button", { name: "Terminal", exact: true }).click();
    await expect.poll(() => shells.running.get("chat-api")?.length ?? 0).toBe(1);
    shells.print("chat-api-t1", "$ make serve\r\nlistening on :8080\r\n");

    await page.reload();
    await expect(page.locator(".composer-editable")).toBeVisible();
    await expect(page.locator(".session-item.current")).toContainText("Fix the API pagination");
    if ((await page.getByRole("complementary").count()) === 0) {
      await page.getByRole("button", { name: "Files", exact: true }).click();
    }
    await expect(fileTabs(page)).toHaveText(["README.md"]);
    await page.getByRole("button", { name: "Terminal", exact: true }).click();
    const dock = page.getByRole("complementary", { name: "Files and terminal" });
    await expect(dock.locator(".xterm-rows")).toContainText("listening on :8080");
    expect(shells.running.get("chat-api")).toHaveLength(1);
  });
});
