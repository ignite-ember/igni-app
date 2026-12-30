/**
 * igni mobile's main screens, checked by axe on an iPhone and a Pixel,
 * in both themes (APP-8): WCAG 2.0/2.1 A and AA and axe's best practice,
 * the desktop window's gate (`app-shell-accessibility.spec.ts`).
 */

import { expect, test } from "../fixtures/embed";
import { axeViolations, openPhone } from "./phone";
import { PHONE_SCREENS } from "./screens";

for (const theme of ["light", "dark"] as const) {
  test.describe(`igni mobile, ${theme}`, () => {
    for (const screen of PHONE_SCREENS) {
      test(`${screen.name} has no axe violations`, async ({ page, backend, appUrl }) => {
        await openPhone(page, backend, appUrl, theme);
        await screen.open(page, backend);
        const found = await axeViolations(page);
        expect(found, found.join("\n\n")).toEqual([]);
      });
    }
  });
}
