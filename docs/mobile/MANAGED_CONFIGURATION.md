# igni mobile's managed configuration

igni mobile (iOS bundle and Android package `sh.igni.mobile`) takes its
settings from your MDM: managed app configuration on iOS and iPadOS, managed
configurations on Android. This page lists schema v1's keys. The setup
guides for [Intune](INTUNE.md) and [Jamf Pro](JAMF.md) say where to put them.

## Templates

| File | Use it for |
|---|---|
| [`mdm/ios-app-config.xml`](mdm/ios-app-config.xml) | iOS: Intune's **Enter XML data** and Jamf Pro's **App Configuration** tab. A plist `<dict>` |
| [`mdm/android-app-config.json`](mdm/android-app-config.json) | Android: Intune's **Enter JSON data** |
| [`mdm/specfile.xml`](mdm/specfile.xml) | iOS consoles that draw a form from an [AppConfig specfile](https://www.appconfig.org/ios.html): Workspace ONE, Ivanti, Jamf's AppConfig Generator |
| [`app_restrictions.xml`](../../clients/mobile/android/app/src/main/res/xml/app_restrictions.xml) | Android consoles read it from Google Play themselves, so there's nothing to upload |

Both paste-in templates set the same four keys: the igni server people sign
in to, approvals from notifications, a support address, and the schema
version. Replace the `example.com` addresses with yours, and add or remove
keys from the table below.

## Every key you send is locked

igni treats each key it receives as your organization's decision. The app
shows it in the Server sheet (account menu › Server) under **Set by Your
Organization**, and offers no way to change it. So send only the keys you
mean to set. For example, sending `requireBiometrics` as `true` stops people
from turning igni's lock off, though `true` is also the default.

Consoles that draw a form send every checkbox. The defaults in `specfile.xml`
and `app_restrictions.xml` are igni's own, so an untouched checkbox changes
nothing but locks the setting.

## Keys

| Key | Type | Default | What it does | In effect |
|---|---|---|---|---|
| `oidcIssuer` | https address | none | The igni server people sign in to. Set, igni's sign-in goes straight there and the server can't be changed. | Yes |
| `gatewayUrl` | https address | none | Your Fleet gateway, where it isn't the one igni server names at sign-in. Set, igni connects only there. | Yes |
| `allowUserGatewayChange` | boolean | `true` | Whether people may point igni at another gateway. Always `false` while `gatewayUrl` is set. | Yes |
| `tenantId` | text | none | Reserved: igni server picks the organization at sign-in. | Not yet |
| `oidcClientId` | text | none | Reserved: igni server names its own sign-in client. | Not yet |
| `pushMode` | `relay` or `none` | `relay` | `relay`: a notification for each ask, through your push relay, in [your own build](OWN_BUILD.md) of igni. igni's own app gets none. `none`, for air-gapped tenants: igni registers for no pushes and shows asks only while it is open. | Yes. Android needs a build with your Firebase project |
| `allowNotificationApprovals` | boolean | `false` | Adds Allow once and Reject to an ask's notification. Both need the phone unlocked. Allow signs tier 1 asks only; a higher tier needs Face ID or a fingerprint in igni. On Android igni comes to the front for the moment it takes to sign. | Yes |
| `requireBiometrics` | boolean | `true` | Keeps igni's lock on, so people can't turn it off. igni opens after Face ID, Touch ID, a fingerprint, or the phone's passcode or screen lock. | Yes |
| `blockScreenshots` | boolean | `false` | Android: blocks screenshots and recordings, and hides igni in recent apps. iOS lets no app stop a screenshot, so igni covers itself in the app switcher and in screen recordings. | Yes |
| `allowCopyOut` | boolean | `true` | `false` stops copying text out of igni, with a notice. | Yes |
| `offlineCacheMB` | whole number, 0 or more | `100` | Reserved: the cap on an encrypted read cache; `0` turns it off. | Not yet |
| `clientIdentity` | `none` or `managed` | `none` | Reserved: `managed` would present a client certificate your MDM installs, for mTLS. | Not yet |
| `supportUrl` | https, http or mailto address | none | Shown in igni's Server sheet, so people can find your help. | Yes |
| `configVersion` | whole number, 1 or more | `1` | The schema version. | Yes |

Booleans may also be sent as `"true"`, `"false"`, `"1"`, `"0"`, `"yes"` or
`"no"`, and numbers as text, since some consoles send everything as text.
igni ignores keys it doesn't know, so one configuration works across app
versions.

## Values igni can't use

A value igni can't read, such as an `http` address for `gatewayUrl`, isn't
applied. That setting keeps igni's default and is listed in the Server sheet
under the values igni couldn't use. igni also reports it back to your MDM:

- iOS: in `com.apple.feedback.managed`, for MDMs that read app feedback.
- Android: as a keyed app state for each value not applied, keyed by the
  setting's name, for consoles that read app states.

## When changes arrive

igni reads the configuration before its first screen draws, so the first
connection already goes to your gateway. While it runs, it picks up changes
your MDM pushes, and reads the configuration again whenever it comes back to
the front. A new `gatewayUrl` reconnects igni; other changes apply in place.
