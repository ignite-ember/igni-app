/**
 * Every card and panel the gallery has of the chat, at a phone's width:
 * each as wide as the chat gives it, nothing past the edge, and nothing
 * smaller than a finger. The screens' own specs only reach the states a
 * person walks into; this is all of them.
 */

import { expect, test } from "../fixtures/embed";
import { sideways, SLOW, smallTargets } from "./phone";

const tap = (project: string) => (project === "pixel" ? 48 : 44);
const PARTS = 4;

/** The desktop's own, which a phone never shows: it has Files, Terminal and
 *  a file's page of its own (`src/mobile/PhoneFiles.tsx`), and a sign-in
 *  screen in place of the wall. And a demo's own player. */
const DESKTOP = /^(FileNavigator|FileViewer|SideDock|SignInWall|LiveTeamRun)/;
/** What the gallery pins in a box of its own, which cuts it; checked where
 *  it opens instead: the trust alert (screens.ts), a toast (cards.spec.ts). */
const ELSEWHERE = /^(WorkspaceTrustDialog|Toasts — one per category)/;

for (const section of ["conversation", "overlays"]) {
  for (let part = 0; part < PARTS; part++) {
    test(`the gallery's ${section}, ${part + 1} of ${PARTS}, fits a phone and a finger`, async ({ page }, info) => {
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await page.goto("/?demo=gallery&theme=light");
      const items = page.locator(`[data-gallery-section=${section}] [data-gallery-item]`);
      await items.first().waitFor({ timeout: 30_000 * SLOW });
      // One at a time, mid-screen, as wide as the chat's own rows.
      await page.addStyleTag({
        content: `
          .gallery-top, .gallery-toc, .gallery-section-head, .gallery-group-title, .gallery-caption { display: none !important; }
          .gallery-body, .gallery-section { padding: 0 !important; width: 100vw !important; }
          .gallery-group, .gallery-group-body { display: block !important; margin: 0 !important; width: 100vw; }
          .gallery-item { display: none !important; }
          .gallery-item.on { display: block !important; width: 100vw; }
          .gallery-item-stage { display: block !important; box-sizing: border-box; width: 100vw; padding: 60px 0 !important; border: 0 !important; }
          .gallery-item *:has(> .chat-row) { display: block !important; }`,
      });
      const names = await items.evaluateAll((els) => els.map((e) => e.getAttribute("data-gallery-item")!));
      const found: string[] = [];
      for (let i = part; i < names.length; i += PARTS) {
        if (DESKTOP.test(names[i]) || ELSEWHERE.test(names[i])) continue;
        await page.evaluate(
          ([section, i]) => {
            document.querySelector(".gallery-item.on")?.classList.remove("on");
            document
              .querySelectorAll(`[data-gallery-section=${section}] [data-gallery-item]`)
              [i as number].classList.add("on");
            scrollTo(0, 0);
          },
          [section, i] as const,
        );
        // Shown for the first time here, a card measures itself and settles:
        // what is wrong has to stay wrong.
        let problems: string[] = [];
        for (const wait of [120, 300, 700, 2_000]) {
          await page.waitForTimeout(wait);
          problems = [...(await sideways(page)), ...(await smallTargets(page, tap(info.project.name), true))];
          if (!problems.length) break;
        }
        found.push(...problems.map((problem) => `${names[i]}: ${problem}`));
      }
      expect(found, found.join("\n")).toEqual([]);
    });
  }
}
