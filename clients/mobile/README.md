# igni mobile

The shared web UI (`clients/web`) in a [Capacitor](https://capacitorjs.com)
shell for iOS and Android. Below 600 px it lays itself out for a phone: a
bottom tab bar (Chat, Files, Terminal, Inbox), the list of chats under the
chat (swipe the chat right), full-screen sheets, safe areas and the keyboard.

The phone's code and styles live in `clients/web/src/mobile` and are built
on their own (`vite --mode mobile`). The desktop and web builds swap that
folder for an empty stand-in (`src/mobile/build.ts`), so they hold none of
it and a change made for the phone cannot reach them;
`src/mobile/isolation.test.ts` keeps it that way. Shared code reaches the
phone through `src/mobile/index.ts` alone.

## Run it

Needs Node 24, Xcode for iOS, and Android Studio (or a JDK 21 and the Android
SDK) for Android.

```sh
npm ci --prefix ../web
npm ci
npm run ios        # builds the web UI, copies it in, runs it in a simulator
npm run android    # the same on an Android emulator or device
```

`npm run sync` builds the web UI for the phone (`../web`, `npm run build:mobile`,
into `dist-mobile/`) and copies it into
both native projects; `npm run open:ios` and `npm run open:android` open them
in Xcode and Android Studio.

To see web UI edits in the simulator as you make them, point the shell at a
running mobile dev server (`npm run dev:mobile` in `../web`; open it in a
browser at a phone's width to preview the app without a simulator) and the
backend it should use. The address is written into the native projects, so run `npx cap sync`
without it before any build you hand out:

```sh
IGNI_MOBILE_DEV_URL='http://localhost:5179/?ws=ws://127.0.0.1:8765' npx cap run ios
```

On an Android emulator `localhost` and `127.0.0.1` are the emulator itself:
forward the dev server's port and the backend's to the computer first, and
the same address works there (`npx cap sync android` with it, then build):

```sh
adb reverse tcp:5179 tcp:5179
adb reverse tcp:8765 tcp:8765
```

## Which app it is

`app.xcconfig` holds the app's id and its Apple team, and everything reads
them from there: the iOS and Android projects, Capacitor and the web UI's
sign-in. An organization that builds igni under its own accounts changes that
file alone ([docs/mobile/OWN_BUILD.md](../../docs/mobile/OWN_BUILD.md)).

## Plugins

`@capacitor/app` (the Android back button) and `@capacitor/keyboard` (the
keyboard's height on iOS, `adjustResize` kept on Android). The web UI's
`src/mobile` imports `@capacitor/app` and `@capacitor/core` itself, so their versions in
`../web/package.json` must match the ones here: a mismatch builds, then fails
on the device.

## The origin the gateway sees

The app serves the web UI from its bundle at the hostname `igni-mobile`, so its
pages have the origins `capacitor://igni-mobile` (iOS) and
`https://igni-mobile` (Android). The Fleet gateway admits a page origin only if
`public.allowed_origins` lists it; add both to reach a gateway from the app.

## What is not here yet

- The Android back button is built (APP-3) but not yet tried on a device or an
  emulator; CI only builds it.
- Signing: the CI workflow (`.github/workflows/mobile.yml`) builds both
  platforms unsigned. Signed builds need the Apple team and the Android upload
  key.

The launch screens are igni's background alone, light or dark with the system
(`LaunchBackground` on iOS, `launch_background` on Android), and so is the
web view until the page draws; the page then opens on the same colour, the
cat coming in (`../web/src/mobile/opening.ts`).
