/**
 * Visual regression for igni mobile's main screens, on an iPhone and a
 * Pixel, in both themes (APP-8). The desktop's `app-visual.spec.ts`, for
 * the phone build.
 *
 * **Only the Linux baselines are committed**, made in CI's own container
 * by `scripts/baselines-linux.sh`; on a Mac these declare themselves
 * skipped and say which file is missing.
 *
 * At 1× pixels: the layout is the same at a phone's 3×, and the baselines
 * a ninth of the size. The clock is pinned and motion reduced, so nothing
 * on a screen moves between runs.
 */

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "../fixtures/embed";
import { openPhone, openSignIn } from "./phone";
import { PHONE_SCREENS } from "./screens";

const SNAPSHOTS = join(dirname(fileURLToPath(import.meta.url)), "visual.spec.ts-snapshots");

/** Fixed, so anything derived from the wall clock renders the same. */
const NOW = new Date("2026-09-03T12:00:00Z");

/** The screens worth a picture: each looks unlike the others. */
const PICTURED = ["chat", "conversation", "chats", "approval", "server", "task done", "artifact"];

test.use({ deviceScaleFactor: 1 });

for (const theme of ["light", "dark"] as const) {
  test.describe(`igni mobile visual, ${theme}`, () => {
    for (const screen of PHONE_SCREENS.filter((s) => PICTURED.includes(s.name))) {
      const snapshot = `${screen.name.replaceAll(" ", "-")}-${theme}`;

      test(`${screen.name} @ ${theme}`, { tag: "@needs-baseline" }, async ({ page, backend, appUrl }, info) => {
        const baseline = `${snapshot}-${info.project.name}-${process.platform}.png`;
        const generating = info.config.updateSnapshots !== "none";
        test.skip(
          !generating && !existsSync(join(SNAPSHOTS, baseline)),
          `no baseline for this platform: ${baseline} — see scripts/baselines-linux.sh`,
        );

        await page.clock.setFixedTime(NOW);
        await openPhone(page, backend, appUrl, theme);
        await screen.open(page, backend);

        await expect(page).toHaveScreenshot(`${snapshot}.png`, {
          maxDiffPixels: 100,
          animations: "disabled",
          caret: "hide",
        });
      });
    }

    // Before the app: the sign-in screen (APP-4).
    test(`sign in @ ${theme}`, { tag: "@needs-baseline" }, async ({ page, backend, appUrl }, info) => {
      const snapshot = `sign-in-${theme}`;
      const baseline = `${snapshot}-${info.project.name}-${process.platform}.png`;
      test.skip(
        info.config.updateSnapshots === "none" && !existsSync(join(SNAPSHOTS, baseline)),
        `no baseline for this platform: ${baseline} — see scripts/baselines-linux.sh`,
      );
      await openSignIn(page, backend, appUrl, theme);
      await expect(page).toHaveScreenshot(`${snapshot}.png`, {
        maxDiffPixels: 100,
        animations: "disabled",
        caret: "hide",
      });
    });
  });
}
