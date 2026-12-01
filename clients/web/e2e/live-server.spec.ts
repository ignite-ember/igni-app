/**
 * The app against a real igni server, over the network.
 *
 * Every other browser spec in this suite talks to a backend in the
 * same process tree: `fixtures/live-be.ts` spawns igni-core, and the
 * model it drives is `scripts/e2e/scripted_model.py`, started by the
 * fixture itself. igni-server's own suite covers the server alone.
 * The path in between — the app, over a network, signing in to the
 * organisation's server, and that server routing the model — had never
 * run. It is the path a person walks, and it is the one nobody had
 * walked.
 *
 * The server here is igni-server itself, started by the server
 * repository's own script (`tools/app-e2e-stack.sh`), with the
 * journey's stub model wired in as its inference backend: no model key
 * anywhere, and the same seam igni-server's own free-base journey
 * uses for the same reason.
 *
 * The sign-in is the app's real one, not a shortcut. The app opens on
 * the sign-in wall with nothing signed in, the address is confirmed,
 * and igni opens the deployment's own portal, where a browser signs in
 * and comes back with a one-time code. The token the app ends up
 * holding is the server's, and the model the app talks to is routed
 * through the server's chat proxy.
 *
 * Run it locally (`make e2e-live-server` from the repository root does the same):
 *
 *     git clone https://github.com/ignite-ember/igni-server.git ../igni-server
 *     (cd ../igni-server && uv sync && cd portal && npm ci)
 *     cd clients/web && npx playwright test live-server.spec
 *
 * The fixture starts the server (`tools/app-e2e-stack.sh up` and `seed`
 * in the server checkout: Postgres and Redis in Docker, then the API, the
 * portal and the stub model on loopback) and stops it again afterwards,
 * removing every temp directory it made. Without Docker, point the script at a
 * running Postgres and Redis with IGNI_APP_E2E_ENV_FILE (see the server's
 * README). With a stack already up and seeded, IGNI_LIVE_SERVER=1 reuses it.
 *
 * It needs an igni-server checkout beside this repository (or
 * IGNI_SERVER_DIR pointing at one), with its venv and the portal's
 * dependencies installed — the script says so if either is missing.
 * Without a server checkout these tests skip, with a tag that says so
 * (`reporters/skips.ts`); that is a limitation of the machine, not a
 * pass.
 */

import { expect, type BrowserContext, type Locator, type Page } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";

import { assistantSaid, connected, send } from "./fixtures/chat";
import { test, type LiveServer } from "./fixtures/live-server";

/** What the server's stub model answers. */
const STUB_REPLY = "STUB-REPLY: hello from the e2e stub model";

/**
 * The address of the deployment's sign-in page, once it has settled.
 *
 * The sign-in dialog streams its progress, and the address of the
 * sign-in page is in it. It is not the first one to arrive: the
 * browser build runs under React's StrictMode, which mounts every
 * effect twice, so the sign-in starts, is superseded, and starts
 * again — each with its own callback on the backend, and the earlier
 * one cancelled. The dialog shows the address of the sign-in that is
 * still running, but only once the second has said so.
 *
 * So this reads the address until it stops changing. Reading the
 * first one that appears sends the browser to a callback that has
 * already been closed, and the sign-in dies of a connection refused.
 */
async function signInUrlOf(dialog: Locator): Promise<string> {
  let previous = "";
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const text = await dialog.innerText();
    const url = text.match(/https?:\/\/\S+\/cli-auth\?port=\d+/)?.[0] ?? "";
    if (url && url === previous) return url;
    previous = url;
    await dialog.page().waitForTimeout(250);
  }
  const text = await dialog.innerText();
  throw new Error(
    `the sign-in dialog did not name the deployment's sign-in page:\n${text}`,
  );
}

/**
 * Sign in, the way a person does.
 *
 * The wall asks for an address, the address is confirmed, and igni
 * opens the deployment's own sign-in page — which the backend names in
 * the dialog, because the browser it would open is not this browser.
 * The portal signs the person in and hands igni a one-time code, which
 * igni exchanges for the token the app then holds.
 */
async function signIn(
  page: Page,
  context: BrowserContext,
  server: LiveServer,
): Promise<void> {
  await page.getByLabel("Work email").fill(server.seed.email);
  await page.getByRole("button", { name: "Continue" }).click();

  // Nothing is published for this address, so the wall offers a field
  // for it instead. That is the honest path for an address nobody
  // published a record for.
  const address = page.getByLabel("igni server address");
  await expect(address).toBeVisible({ timeout: 30_000 });
  await address.fill(server.apiUrl);
  await page.getByRole("button", { name: "Connect" }).click();

  // The wall names the server it is about to sign in to.
  await expect(page.locator(".wall")).toContainText("127.0.0.1", {
    timeout: 30_000,
  });
  await page
    .locator(".wall")
    .getByRole("button", { name: "Sign in", exact: true })
    .click();

  // The dialog streams the sign-in's progress, and the address of the
  // deployment's sign-in page is in it.
  const progress = page.locator(".overlay--over-wall .dialog-sub");
  await expect(progress).toContainText("go to:", { timeout: 30_000 });
  const signInUrl = await signInUrlOf(progress);

  // The browser signs in on the deployment's own page.
  const portal = await context.newPage();
  try {
    await portal.goto(signInUrl);
    await portal.getByLabel("Email address").fill(server.seed.email);
    await portal.getByLabel("Password").fill(server.seed.password);
    await portal.getByRole("button", { name: "Sign in", exact: true }).click();
    // The portal hands the one-time code back to igni's own callback,
    // which is on the loopback address the sign-in URL named.
    await portal.waitForURL(/callback/, { timeout: 30_000 });
    // The portal hands the one-time code back to igni's own callback
    // and the app is signed in.
    await expect(page.locator(".wall")).toHaveCount(0, { timeout: 60_000 });
  } finally {
    await portal.close();
  }
  await connected(page);
}

/** The token the sign-in left on disk, and the account the server sees. */
async function accountOnServer(
  server: LiveServer,
  credentialsPath: string,
): Promise<{ email: string; org: string; name: string }> {
  const credentials = JSON.parse(
    fs.readFileSync(credentialsPath, "utf8"),
  ) as { access_token: string };
  const answer = await fetch(`${server.apiUrl}/v1/portal/me`, {
    headers: { Authorization: `Bearer ${credentials.access_token}` },
  });
  expect(answer.status, "the server refused the token the app signed in with").toBe(200);
  const me = (await answer.json()) as {
    email: string;
    org_display_name: string;
    full_name: string;
  };
  return { email: me.email, org: me.org_display_name, name: me.full_name };
}

test.describe.configure({ mode: "serial", timeout: 240_000 });

test(
  "the app signs in to a real igni server, and the answer comes back through it",
  { tag: "@needs-server" },
  async ({ page, context, liveServer, liveBackend }) => {
    await page.goto(`/?ws=${encodeURIComponent(liveBackend.wsUrl)}`);

    // The app opens signed out: nothing has been signed in to, and the
    // wall is what a person would see.
    await expect(page.getByLabel("Work email")).toBeVisible({ timeout: 60_000 });

    await signIn(page, context, liveServer);

    // The token the app holds is the server's: the server recognises
    // it, and says who it belongs to. This is the whole claim of the
    // test — the app is talking to a real deployment, not to a stub
    // that happens to answer.
    const account = await accountOnServer(
      liveServer,
      path.join(liveBackend.home, ".igni", "credentials.json"),
    );
    expect(account.email).toBe(liveServer.seed.email);
    expect(account.org).toBe(liveServer.seed.org_display_name);

    // A message, and the answer. The backend is this test's own, so the
    // transcript is empty to begin with.
    await send(page, "hello from the app");
    await assistantSaid(page, STUB_REPLY, 120_000);

    // The stub only ever sees what the server forwards it, so a line in
    // its log is the proof that the exchange went through the server's
    // chat proxy rather than around it.
    const forwarded = liveServer.forwarded().join("\n");
    expect(forwarded, "the server forwarded nothing to the model").toContain(
      "chat/completions",
    );
    expect(forwarded).toContain("hello from the app");

    // And the server recorded it: the organisation's usage counts the
    // request, which is what the server bills and what an administrator
    // reads.
    const usage = await fetch(`${liveServer.apiUrl}/v1/portal/usage?scope=team`, {
      headers: {
        Authorization: `Bearer ${liveServer.seed.access_token}`,
      },
    });
    expect(usage.status).toBe(200);
    const counted = (await usage.json()) as { total_requests: number };
    expect(
      counted.total_requests,
      "the server recorded no request for this exchange",
    ).toBeGreaterThan(0);
  },
);

test(
  "the conversation is still there after the app is reloaded",
  { tag: "@needs-server" },
  async ({ page, context, liveServer, liveBackend }) => {
    await page.goto(`/?ws=${encodeURIComponent(liveBackend.wsUrl)}`);
    await expect(page.getByLabel("Work email")).toBeVisible({ timeout: 60_000 });
    await signIn(page, context, liveServer);

    const question = "a question that has to survive a reload";
    await send(page, question);
    await assistantSaid(page, STUB_REPLY, 120_000);

    // The same window, reopened: the conversation is the backend's, and
    // it is still there.
    await page.reload();
    await connected(page);
    await expect(page.locator(".msg-user").filter({ hasText: question })).toHaveCount(
      1,
      { timeout: 60_000 },
    );
    await expect(
      page.locator(".msg-assistant").filter({ hasText: STUB_REPLY }),
    ).toHaveCount(1, { timeout: 60_000 });
  },
);

test(
  "a second window, signed in to the same server, follows the same conversation",
  { tag: "@needs-server" },
  async ({ page, context, liveServer, liveBackend }) => {
    await page.goto(`/?ws=${encodeURIComponent(liveBackend.wsUrl)}`);
    await expect(page.getByLabel("Work email")).toBeVisible({ timeout: 60_000 });
    await signIn(page, context, liveServer);

    const question = "a question two windows can both see";
    await send(page, question);
    await assistantSaid(page, STUB_REPLY, 120_000);

    // A second window of the same browser profile: the same window
    // model, the same session, and the same account — because both are
    // signed in to the same server.
    const other = await context.newPage();
    try {
      await other.goto(`/?ws=${encodeURIComponent(liveBackend.wsUrl)}`);
      await connected(other);
      await expect(
        other.locator(".msg-user").filter({ hasText: question }),
      ).toHaveCount(1, { timeout: 60_000 });
    } finally {
      await other.close();
    }
  },
);
