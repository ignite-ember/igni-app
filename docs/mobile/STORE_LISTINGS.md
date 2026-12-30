# igni mobile in the App Store and Google Play

A draft of igni mobile's store listings (APP-14), and what each store needs
before it takes the app. MDMs deploy an app from its store listing: Intune
and Jamf Pro search the App Store, and Intune approves Android apps from
Managed Google Play, which reads the app's managed configuration from its
`app_restrictions.xml`. Nothing here is submitted yet: submitting needs
Ignite Ember's Apple Developer and Google Play Console accounts.

## Public or private

| | Public listing | Private distribution |
|---|---|---|
| App Store | Anyone can find igni; any MDM deploys it by searching the App Store | A custom app, per organization: each customer sends its Apple Business Manager Organization ID, and gets igni under Custom Apps, then through its MDM with Apps and Books licenses |
| Google Play | Any Managed Google Play tenant can approve igni | A private app for each customer's Managed Google Play organization |
| Who it suits | Every customer at once | A customer that can't have igni listed publicly |

The public listing is simpler: igni does nothing until someone signs in to
an organization's igni server, and each new customer needs no step from
Ignite Ember. App Store Connect offers private distribution only before an
app is first approved, so this is decided before the first submission.

## Listing text

| Field | Text | Limit |
|---|---|---|
| Name (both stores) | igni | 30 |
| App Store subtitle | Approve your AI agents' work | 30 |
| App Store promotional text | When an AI agent needs a person's say, igni shows you the ask. Allow it once or reject it, signed with a key that never leaves your phone. | 170 |
| App Store keywords | ai agents,approvals,governance,enterprise,mdm,fleet,docchain,signing,automation | 100 |
| Google Play short description | Approve your organization's AI agents from your phone, with signed decisions. | 80 |
| Category | Business; Productivity second on the App Store | |
| Copyright | Ignite Ember | |

Description, for both stores:

> igni puts your organization's AI agents in your pocket. When an agent wants
> to do something that needs a person's approval, igni shows you the ask:
> the tool it wants to use and what it means to do. Allow it once or reject
> it, and igni signs your decision with a key that never leaves your phone,
> so your organization's ledger records who decided.
>
> - Approve or reject agents' asks, signed with your phone's hardware key
> - A notification for each ask, with Allow once and Reject where your
>   organization allows it
> - Your chats, tasks and artifacts from your igni workspace
> - Locked behind Face ID or your fingerprint
> - A Home Screen widget with what needs you; on iPhone, Lock Screen widgets
>   and a Live Activity while an agent works too
>
> igni works with your organization's igni server. IT teams deploy and
> configure it through Intune, Jamf or any MDM that supports managed app
> configuration.

## What each store needs

### Both

- **A way in for the reviewers.** igni shows only a sign-in screen without
  an organization's igni server. App Store Connect (App Review Information)
  and Play Console (App access) need a server address, an account, and
  steps: sign in, open the Inbox, allow a waiting ask.
- **A privacy policy URL** and **a support URL**.
- **Privacy answers**: App Store Connect's App Privacy and Play's Data
  safety form. What leaves the phone:
  - the person's sign-in, to their organization's igni server;
  - chats, tasks and files, to their organization's Fleet gateway;
  - decisions and their signatures, to their organization's DocChain;
  - the phone's public keys and attestation, to igni server;
  - the push token, to igni server, which hands igni's push relay only the
    organization and the ask's slug.
  Whether Ignite Ember "collects" any of it depends on who runs those
  servers: the customer, or Ignite Ember for igni cloud.
- **Screenshots** from the simulators, without demo data that looks like a
  real company.

### App Store

- Face ID's reason is set: "igni uses Face ID to unlock, so only you can
  open it."
- Export compliance: igni uses the system's encryption only (TLS, the
  Keychain, P-256 signing in the Secure Enclave). If that qualifies for the
  exemption, set `ITSAppUsesNonExemptEncryption` to `NO` in Info.plist.
- Push turned on for the App ID `sh.igni.mobile`, with the App Group
  `group.sh.igni.mobile` and the Keychain group `sh.igni.mobile.shared`, for
  the app, the widgets (`sh.igni.mobile.widgets`) and the notification
  service (`sh.igni.mobile.notifications`).
- The privacy manifests are in the app, the widgets and the notification
  service (`PrivacyInfo.xcprivacy`): no tracking, and why each reads
  UserDefaults. `NSPrivacyCollectedDataTypes` is left out until the privacy
  answers below are decided, and must then say the same as they do.
- A signing team in the Xcode project, which has none yet. Exporting for the
  App Store signs the push entitlement as `production`.
- iPhone screenshots at the 6.9-inch size, and iPad screenshots at the
  13-inch size, since igni runs on iPad. Check App Store Connect's current
  list.
- The age rating questionnaire.

### Google Play

- A 512 × 512 icon and a 1024 × 500 feature graphic.
- The content rating questionnaire and the target audience (adults).
- A signed release bundle (version 1.0, code 1 today).
- A Firebase project for igni's pushes: its `google-services.json` goes in
  `clients/mobile/android/app/`, and its service account key in igni's push
  relay. Without the file igni builds and runs, and gets no pushes.
- Data safety also names what Firebase Cloud Messaging handles: the push
  token, and each push's organization and ask ids.

## Open questions

- Is "igni" free as an App Store name?
- Public listing or private distribution?
- Which reviewer server and account? demo.igni.sh would need phone sign-in
  (SRV-3) and DocChain approvals (DC-2) deployed.
- The privacy policy and support URLs, and the privacy answers for igni
  cloud and for self-hosted servers.
- Does the export compliance exemption apply?
- The age rating: igni shows text that AI agents write.
