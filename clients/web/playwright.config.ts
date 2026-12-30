/**
 * Playwright config for end-to-end browser tests.
 *
 * Scope today: the ``?demo=team`` sandbox page (see
 * ``src/dev/OrchestrateDemo.tsx``). That page renders the chat
 * surface through the real components with hardcoded mock data,
 * so we can exercise every ChatItem kind, the HITL dialog flow,
 * and the orchestrate-card behaviour WITHOUT spawning a backend.
 *
 * The Vite dev server is auto-started for the test run via
 * ``webServer``; locally you'd otherwise have to ``npm run dev``
 * in another terminal. CI uses the same path.
 *
 * Backend-coupled flows (real chat send/receive, WS lifecycle,
 * file operations) need a fixture backend — separate suite when
 * we're ready.
 *
 * igni mobile (APP-8): the phone design exists only in the mobile build
 * (`vite --mode mobile`; the web build swaps `src/mobile` out), so it has
 * a dev server of its own, and `e2e/phone/` runs there on an iPhone
 * (WebKit) and a Pixel (Chromium). Those two projects run nothing else,
 * and Desktop Chrome runs none of `e2e/phone/`.
 */

import { defineConfig, devices } from "@playwright/test";

/**
 * Every timeout below, multiplied. 1 unless a run says otherwise —
 * CI does not. `scripts/baselines-linux.sh` sets it: there the browser
 * runs under amd64 emulation on an arm64 Mac, several times slower,
 * and the defaults timed tests out that were only slow (T18).
 */
const TIMEOUT_FACTOR = Number(process.env.IGNI_E2E_TIMEOUT_FACTOR ?? 1);

/** The specs for igni mobile, and the dev server that builds it. */
const PHONE_SPECS = /[\\/]e2e[\\/]phone[\\/].*\.spec\.ts$/;
const MOBILE_URL = "http://127.0.0.1:5181";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  // ``reporters/skips.ts`` is not optional decoration: without it a run
  // that skips every integration test still ends in "41 passed". F128.
  reporter: [
    [process.env.CI ? "github" : "list"],
    ["./e2e/reporters/skips.ts"],
    // CI's shards each write one, and the `Web E2E` job merges them.
    ...(process.env.IGNI_E2E_BLOB === "1" ? [["blob"] as ["blob"]] : []),
  ],
  timeout: 20_000 * TIMEOUT_FACTOR,
  // A missing baseline must never write itself. Playwright's default
  // ('missing') would have a runner *create* the baseline it has none
  // of and then pass — a visual suite that approves whatever it first
  // sees. Generating is deliberate: `--update-snapshots`. E5.
  updateSnapshots: 'none',
  expect: { timeout: 5_000 * TIMEOUT_FACTOR },

  use: {
    baseURL: "http://127.0.0.1:5179",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },

  projects: [
    {
      // The name is in every desktop baseline's file name; keep it.
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: PHONE_SPECS,
    },
    // The whole screen, not the presets' browser viewport: igni mobile
    // is an app, with no address bar or toolbar taking room from it.
    // A longer limit: each test opens the whole app, then a screen, on a
    // cold dev server shared with the other workers.
    {
      name: "iphone",
      use: { ...devices["iPhone 15"], viewport: devices["iPhone 15"].screen, baseURL: MOBILE_URL },
      testMatch: PHONE_SPECS,
      timeout: 60_000 * TIMEOUT_FACTOR,
    },
    {
      name: "pixel",
      use: { ...devices["Pixel 7"], viewport: devices["Pixel 7"].screen, baseURL: MOBILE_URL },
      testMatch: PHONE_SPECS,
      timeout: 60_000 * TIMEOUT_FACTOR,
    },
  ],

  webServer: [
    {
      command: "npm run dev -- --host 127.0.0.1 --port 5179 --strictPort",
      url: "http://127.0.0.1:5179",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000 * TIMEOUT_FACTOR,
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      command: "npm run dev:mobile -- --host 127.0.0.1 --port 5181 --strictPort",
      url: MOBILE_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000 * TIMEOUT_FACTOR,
      stdout: "ignore",
      stderr: "pipe",
    },
  ],
});
