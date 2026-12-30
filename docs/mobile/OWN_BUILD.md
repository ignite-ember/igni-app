# Your own build of igni mobile

igni's app from the App Store works with any organization's igni server:
sign-in, chats, files, and decisions signed on the phone. It gets **no
notifications**, so a person sees a waiting ask while igni is open.

Apple and Google push only for whoever signed an app, and Ignite Ember hosts
no service for its customers. An organization that wants notifications builds
the app under its own developer accounts and runs its own push relay. The app
is then the organization's: private to it, under its own app id.

This page covers iPhone and iPad. "Android" below says what differs there.

## What you need

- An **organization** account in the Apple Developer Program, and Apple
  Business Manager with your MDM connected to it.
- A Mac with Xcode, and Node 24.
- igni server 0.21.0 or later, and a host for the push relay with an HTTPS
  address your igni server can reach. The relay must reach
  `api.push.apple.com`.

## 1. Name the app

Choose an app id, such as `com.example.igni`: lower-case letters and digits in
dotted parts, each starting with a letter. It can't be changed later.

Set it in `clients/mobile/app.xcconfig`, with your Apple Team ID:

```
IGNI_APP_ID = com.example.igni
DEVELOPMENT_TEAM = ABCDE12345
```

Every part of the build reads that file.

## 2. Register it with Apple

In Certificates, Identifiers & Profiles, register these ids. Xcode's automatic
signing can do it for you.

| Id | For | Capabilities |
|---|---|---|
| `com.example.igni` | the app | Push Notifications, App Attest, App Groups, Keychain Sharing |
| `com.example.igni.widgets` | the widgets | App Groups |
| `com.example.igni.notifications` | the notification service | App Groups, Keychain Sharing |
| `group.com.example.igni` | the app group the three share | |

Then, under Keys, create one for Apple Push Notifications. Its `.p8` file
downloads once: put it straight on the relay's host.

## 3. Build and upload

With [igni-sdk](https://github.com/ignite-ember/igni-sdk) checked out beside
igni-app:

```sh
cd clients/mobile
npm ci --prefix ../web
npm ci
npm run sync
npm run open:ios
```

In Xcode, choose **Product › Archive**, then **Distribute App › App Store
Connect**. Raise the build number for each upload.

## 4. Release it to your organization alone

1. In App Store Connect, create the app with your app id.
2. Under **Pricing and Availability**, choose **private distribution** as a
   custom app, and add your Apple Business Manager Organization ID. Do this
   before the first review: an approved public app can't be made private.
3. Fill in the privacy answers, a privacy policy, screenshots, and a server
   and account for the reviewers. Apple reviews custom apps too.
4. After approval, the app is in Apple Business Manager. Assign it in your MDM
   as any other app, with igni's [managed configuration](MANAGED_CONFIGURATION.md).
   In the files under `mdm/`, replace `sh.igni.mobile` with your app id.

The privacy answers are yours. The app sends data to your servers, so what
you state depends on how you run them.

## 5. Run the push relay

The relay, `igni-push-relay`, comes from Ignite Ember. It keeps no data: it
gets an organization's id, an ask's id and the phones' push tokens, and never
what was asked. It is one small container, which you build from its code and
start with its `compose.yaml`; its README has every setting. For your build:

- `RELAY_APNS_TOPIC` is your app id;
- `RELAY_APNS_TEAM_ID`, `RELAY_APNS_KEY_ID` and `RELAY_APNS_KEY_FILE` are your
  team's and your key's;
- `docker run --rm igni-push-relay new-key <name>` makes the key igni server
  uses, and its line for the relay's `deployments.json`;
- a deployment may push 1000 phones a minute; `RELAY_PHONES_PER_MINUTE`
  changes that.

## 6. Point igni server at both

| Setting | Helm | Value |
|---|---|---|
| `MOBILE_APP_ID` | `mobile.appId` | your app id |
| `MOBILE_IOS_TEAM_ID` | `mobile.iosTeamId` | your Apple Team ID |
| `PUSH_RELAY_ENABLED` | `mobile.pushRelay.enabled` | `true` |
| `PUSH_RELAY_URL` | `mobile.pushRelay.url` | the relay's address |
| `PUSH_RELAY_KEY` | `secrets.pushRelayKey` | the key the relay made |

A server signs in one app. With your id set, igni's own app from the App Store
no longer signs in there.

## Updates

Each igni mobile release is a new build of yours: take the new code, keep
`app.xcconfig`, raise the build number, archive, upload, and wait for Apple's
review. Release it before the old one stops suiting your igni server.

## Android

- The app id is the same `IGNI_APP_ID`.
- Notifications need your own Firebase project: its `google-services.json`
  goes in `clients/mobile/android/app/`, and its service account key on the
  relay (`RELAY_FCM_SERVICE_ACCOUNT_FILE`).
- Upload the signed bundle as a private app in Managed Google Play, and set
  `MOBILE_ANDROID_CERT_FINGERPRINTS` to its signing certificate's SHA-256.
- Once you set the team id or the fingerprints, set both, or phones on the
  other platform can't sign in.

## Done for you

Ignite Ember can do all of this for an organization, and each update after it.
Everything stays in your accounts and on your servers:

| You | Ignite Ember |
|---|---|
| Own the Apple and Google accounts, and invite us with only the access needed to build and upload | Builds, signs and submits the app, and answers the store's review |
| Create the push key and put it on the relay's host yourselves, so we never hold it | Installs and configures the relay and igni server's settings |
| Approve each release, and own the app's privacy answers | Prepares each update and the MDM configuration |
| Remove our access when the work is done | |

Work that lets us see live data needs a data processing agreement first.
Write to hello@igni.sh.
