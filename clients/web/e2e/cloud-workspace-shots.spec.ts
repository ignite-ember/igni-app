/**
 * Captures of the cloud side's workspace surfaces, in light and dark:
 * the composer dock's folder picker over the VM's folders, the attach
 * menu and the "Uploaded to your cloud workspace" toast, and a VM text
 * file and a VM image open in the viewer. The window is a cloud window
 * (`side=cloud`); the fixture backend plays the VM's igni. Tagged
 * @manual so CI never runs it.
 */

import { test, expect } from "./fixtures/embed";
import { signedInStatus, type FixtureBackend } from "./fixtures/backend";

const SHOTS = process.env.IGNI_SHOTS_DIR ?? "account-shots";
const WORKSPACE = "/home/igni/workspace";

const SNAP = {
  side: "cloud",
  state: "cloud_ready",
  reason: null,
  detail: null,
  credential_warning: false,
  mode: "local_and_cloud",
  cloud: "available",
  cloud_reason: null,
  switch_visible: true,
  chip_visible: true,
  can_use_local: true,
  can_use_cloud: true,
  backend_key: "cloud-0123456789ab",
  local_activity: { runs: 0, approvals: 0 },
  notice: null,
  vm: null,
  group_name: "Engineering",
  retry_in_ms: null,
};

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAABBklEQVR42u3RMQoAIQxFQY+11/H+YLWFWNlbLSwYEgbSPsQ/bc3XFb5mAsAOsAPsADvADrADDNgBdoCr3ejPxwMMGDBgwIABAyYH2AEGDBgwYMCAI4cGDBgwYMCAAQMGXAj4z7uAAQMGDBgwYMCAAQMGDBgwYMCAswJHtYABAwYMGDBgwIABAwYMGDBgwIAjgTN+GDBgwIABAwYMGHAh4KgWMGDAgAEDBgwYMGDAgAEDBgwYsKEBGxqwFrAWsBYwYMCADQ3Y0IC1d4GNBdhYgLWAtYC1gLWAtYABGwuwoQFrAWsBawFrAQM2FmBDA9YC1gLWAtYC1gIGbCzAWsBawFrAWsDas91Ux2tWZXfkdAAAAABJRU5ErkJggg==";
const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120" viewBox="0 0 160 120"><rect width="160" height="120" rx="14" fill="#EE6138"/><circle cx="58" cy="56" r="10" fill="#fff"/><circle cx="102" cy="56" r="10" fill="#fff"/><path d="M58 84q22 16 44 0" stroke="#fff" stroke-width="6" fill="none" stroke-linecap="round"/></svg>',
).toString("base64");

const FILES = ["src/billing.py", "README.md", "docs/logo.svg", "docs/chart.png"];

function vm(backend: FixtureBackend) {
  backend.onRpc("get_status", () => signedInStatus({ context_tokens: 42_000, max_context: 200_000 }));
  backend.onRpc("get_project_dir", () => WORKSPACE);
  backend.onRpc("list_sessions", () => ({ sessions: [{ session_id: "s1", name: "Trace the billing flow" }] }));
  backend.onRpc("attach_session", (args) => ({
    session_id: "test-session-001",
    project_dir: String(args.project_dir || WORKSPACE),
  }));
  backend.onRpc("list_dirs", (args) => {
    const path = String(args.path || WORKSPACE);
    return {
      path,
      parent: "/home/igni",
      dirs: path === WORKSPACE ? ["api", "billing", "docs", "web"] : [],
      home: "/home/igni",
      error: "",
    };
  });
  backend.onRpc("complete_files", () => ({ matches: FILES, total: FILES.length }));
  backend.onRpc("upload_attachment", (args) => ({
    path: `${WORKSPACE}/.igni/attachments/test-session-001/${String(args.filename)}`,
    size: 12,
  }));
  backend.onRpc("read_file", (args) => ({
    path: `${WORKSPACE}/${String(args.path)}`,
    contents:
      'def invoice_total(lines):\n    """Sum the invoice lines, tax included."""\n    return sum(line.amount * (1 + line.tax) for line in lines)\n',
    size: 120,
    language: "python",
  }));
  backend.onRpc("read_file_bytes", (args) =>
    String(args.path).endsWith(".svg")
      ? { path: String(args.path), data: SVG, size: SVG.length, media_type: "image/svg+xml" }
      : { path: String(args.path), data: PNG, size: PNG.length, media_type: "image/png" },
  );
}

async function boot(page: import("@playwright/test").Page, backend: FixtureBackend, appUrl: string, scheme: "light" | "dark") {
  vm(backend);
  await page.addInitScript((snap) => {
    (window as unknown as { __TAURI__: unknown }).__TAURI__ = {
      core: {
        invoke: async (cmd: string, args?: { method?: string }) => {
          if (cmd === "backend_state") return snap;
          if (cmd === "account_rpc" && args?.method === "get_status")
            return { cloud_email: "dev@acme.com", cloud_connected: true, cloud_org: "Acme" };
          if (cmd === "account_rpc") return { full_name: "Ada Lovelace" };
          return null;
        },
      },
    };
  }, SNAP);
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto(`${appUrl}&side=cloud&backend=cloud-0123456789ab`);
  await expect(page.locator(".composer-editable")).toBeVisible();
}

test.use({ viewport: { width: 1280, height: 860 } });

for (const scheme of ["light", "dark"] as const) {
  test(`cloud folder picker — ${scheme}`, { tag: "@manual" }, async ({ page, backend, appUrl }) => {
    await boot(page, backend, appUrl, scheme);
    await page.getByTitle(`Your cloud igni's workspace: ${WORKSPACE}`).click();
    await expect(page.getByRole("button", { name: /Open folder/ })).toBeVisible();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${SHOTS}/cloud-folder-menu-${scheme}.png` });
    await page.getByRole("button", { name: /Open folder/ }).click();
    await expect(page.locator(".dir-picker")).toBeVisible();
    await expect(page.locator(".dir-picker").getByText("billing")).toBeVisible();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${SHOTS}/cloud-folder-picker-${scheme}.png` });
    await page.locator(".dir-picker").getByText("billing").click();
    await page.getByRole("button", { name: "Use this folder" }).click();
    await expect(page.getByText(`Session locked to ${WORKSPACE}/billing`)).toBeVisible();
  });

  test(`cloud attachments — ${scheme}`, { tag: "@manual" }, async ({ page, backend, appUrl }) => {
    await boot(page, backend, appUrl, scheme);
    await page.locator(".attach-btn").click();
    await expect(page.getByRole("menuitem", { name: "Attach from your workspace…" })).toBeVisible();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${SHOTS}/cloud-attach-menu-${scheme}.png` });
    await page.keyboard.press("Escape");

    const chooser = page.waitForEvent("filechooser");
    await page.locator(".attach-btn").click();
    await page.getByRole("menuitem", { name: "Upload from this computer…" }).click();
    await (await chooser).setFiles({ name: "invoice-march.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 fake") });
    await expect(page.getByText("Uploaded to your cloud workspace")).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/cloud-upload-toast-${scheme}.png` });

    await page.locator(".attach-btn").click();
    await page.getByRole("menuitem", { name: "Attach from your workspace…" }).click();
    await expect(page.locator(".popup-item", { hasText: "src/billing.py" })).toBeVisible();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${SHOTS}/cloud-attach-from-workspace-${scheme}.png` });
  });

  test(`cloud file viewer — ${scheme}`, { tag: "@manual" }, async ({ page, backend, appUrl }) => {
    await boot(page, backend, appUrl, scheme);
    await page.getByRole("button", { name: "Files" }).click();
    const find = page.getByPlaceholder("Search files…");
    await find.fill("billing");
    await page.getByText("billing.py").first().click();
    await expect(page.getByText("Sum the invoice lines, tax included.")).toBeVisible();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${SHOTS}/cloud-viewer-text-${scheme}.png` });
    await find.fill("logo");
    await page.getByText("logo.svg").first().click();
    await expect(page.getByRole("img", { name: "docs/logo.svg" })).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/cloud-viewer-svg-${scheme}.png` });
    await find.fill("chart");
    await page.getByText("chart.png").first().click();
    await expect(page.getByRole("img", { name: "docs/chart.png" })).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/cloud-viewer-png-${scheme}.png` });
  });
}
