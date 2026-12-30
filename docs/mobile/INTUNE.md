# Deploying igni mobile with Microsoft Intune

This guide installs igni on your iPhones, iPads and Android phones through
Intune, and configures it from Intune. igni doesn't use the Intune App SDK,
so its configuration reaches devices enrolled in Intune only: use the
**Managed devices** policy type throughout, not Managed apps.

You need:

- iOS and iPadOS: Intune's Apple MDM push certificate set up, and devices
  enrolled.
- Android: Intune connected to Managed Google Play, and devices enrolled in
  Android Enterprise.
- Your igni server's https address, for the `oidcIssuer` key. Your igni
  administrator has it.
- The template for each platform: [`mdm/ios-app-config.xml`](mdm/ios-app-config.xml)
  and [`mdm/android-app-config.json`](mdm/android-app-config.json). The keys
  are described in [MANAGED_CONFIGURATION.md](MANAGED_CONFIGURATION.md).
  igni locks every key you send, so send only what you set.

## iOS and iPadOS

### 1. Add igni

1. In the Intune admin center, go to **Apps** › **All Apps** › **Create**.
2. Under **App type**, choose **Store app** › **iOS store app**, then
   **Select**.
3. **Search the App Store** for igni, select it, and check the app
   information. Click **Next**.
4. Skip scope tags with **Next**. On **Assignments**, add your approvers'
   group under **Required**. Click **Next**, then **Create**.

### 2. Configure igni

1. Go to **Apps** › **Configuration** › **Create** › **Managed devices**.
2. On **Basics**, name the policy (for example, igni mobile), and set
   **Device enrollment type** to **Managed devices**, **Platform** to
   **iOS/iPadOS**, and **Targeted app** to igni. Click **Next**.
3. On **Settings**, set **Configuration settings format** to **Enter XML
   data**, and paste `ios-app-config.xml` with your addresses in it.
4. On **Assignments**, add the same group. Click **Next**, then **Create**.

Intune checks that the XML is well formed, not that igni knows its keys.
Keys are case sensitive. Write `&` in a value as `&amp;`, and don't use
`{{` or `}}`, which Intune keeps for its tokens.

You can use **Use configuration designer** instead: add each key with its
**Value type** (String, Boolean or Integer) and its value.

## Android

### 1. Add igni

1. In the Intune admin center, go to **Apps** › **All Apps** › **Create**.
2. Under **App type**, choose **Managed Google Play app**, then **Select**.
3. Search for igni, open it, and approve it. Then click **Sync**.
4. Open igni in **Apps** › **All Apps** and assign it to your approvers'
   group as **Required**.

### 2. Configure igni

1. Go to **Apps** › **Configuration** › **Create** › **Managed devices**.
2. On **Basics**, name the policy, and set **Platform** to **Android
   Enterprise** and **Targeted app** to igni. Click **Next**.
3. On **Settings**, set **Configuration settings format** to **Enter JSON
   data**, and paste `android-app-config.json` with your addresses in it.
   **Download JSON template** gives Intune's own starting point, with every
   key igni publishes to Google Play.
4. On **Assignments**, add the same group, then **Create**.

**Use configuration designer** works here too, with the settings igni
publishes to Google Play.

## Check it worked

- In Intune, for an iPhone or iPad: **Devices** › **All devices** › the
  device › **App configuration** shows the policy's status.
- On the phone, open igni, then the account menu › **Server**. Your settings
  are listed under **Set by Your Organization**, with no way to change them.
  A value igni couldn't use is listed separately, with the reason. igni
  also reports it as app feedback, for MDMs that read it.
- With `oidcIssuer` set, igni's sign-in goes straight to your igni server.

igni picks up a changed policy while it runs, or the next time it comes to
the front. A device gets the new policy at its next Intune check-in.

## If it didn't work

- **No settings in the Server sheet.** igni was probably installed before
  the device enrolled, or from the App Store by hand, so Intune doesn't
  manage it. Configuration only reaches an app Intune manages: delete igni
  and let Intune install it.
- **A setting is listed as not applied.** The Server sheet gives the reason,
  for example an address that isn't https. Fix the value in the policy.
- **Allow once and Reject don't appear on notifications.** They need
  `allowNotificationApprovals` set to `true`. Allow once is there for tier 1
  asks only.
