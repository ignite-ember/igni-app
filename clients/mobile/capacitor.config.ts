import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { CapacitorConfig } from "@capacitor/cli";

/** The app's id, from the one file every build reads it from. */
const appId = /^IGNI_APP_ID\s*=\s*(\S+)/m.exec(readFileSync(resolve(__dirname, "app.xcconfig"), "utf8"))![1];

/**
 * igni mobile's shell. It serves the web client's mobile build
 * (`clients/web`, `npm run build:mobile` there, into `dist-mobile/`: the
 * desktop and web builds hold none of the phone's code) from the app bundle, at a hostname of its own so
 * the Fleet gateway can tell the app's page from any other: it admits the
 * origins `capacitor://igni-mobile` (iOS) and `https://igni-mobile`
 * (Android) through `public.allowed_origins`, and refuses the rest.
 */
/**
 * For development only: load the web UI from a running Vite dev server
 * instead of the bundle, so an edit shows in the simulator at once. Run the
 * mobile dev server (`npm run dev:mobile` in `clients/web`), then e.g.
 * `IGNI_MOBILE_DEV_URL='http://localhost:5179/?ws=ws://127.0.0.1:8765' npx cap run ios`.
 * `cap sync` writes it into the native projects; sync again without it
 * before any build you hand out.
 */
const devUrl = process.env.IGNI_MOBILE_DEV_URL;

const config: CapacitorConfig = {
  appId,
  appName: "igni",
  webDir: "../web/dist-mobile",
  server: {
    hostname: "igni-mobile",
    iosScheme: "capacitor",
    androidScheme: "https",
    ...(devUrl ? { url: devUrl, cleartext: true } : {}),
  },
  ios: {
    // The web UI keeps clear of the notch and the home indicator itself
    // (`env(safe-area-inset-*)`); the web view spans the whole screen.
    contentInset: "never",
    // igni's own delegate takes notifications from launch on, holding an
    // action's completion until the page has sent the decision
    // (IgniPushPlugin.swift).
    handleApplicationNotifications: false,
  },
  plugins: {
    // iOS: the web view keeps its size and the web UI lifts the composer
    // by what the keyboard covers (`src/mobile/keyboardInset.ts`, from
    // `visualViewport`), as it does in a phone's browser. Android: the
    // window resizes for the keyboard (`adjustResize`), which this keeps
    // working while the app draws under the system bars.
    Keyboard: {
      resize: "none",
      resizeOnFullScreen: true,
    },
  },
};

export default config;
