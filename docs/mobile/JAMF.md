# Deploying igni mobile with Jamf Pro

This guide installs igni on your iPhones and iPads through Jamf Pro, and
configures it with managed app configuration. Jamf Pro manages Apple
devices only. For Android phones, use another MDM, such as
[Intune](INTUNE.md).

You need:

- Jamf Pro with your devices enrolled.
- If your organization gets igni's licenses through Apple Business Manager's
  Apps and Books, a volume purchasing location in Jamf Pro.
- Your igni server's https address, for the `oidcIssuer` key. Your igni
  administrator has it.
- The template [`mdm/ios-app-config.xml`](mdm/ios-app-config.xml). The keys
  are described in [MANAGED_CONFIGURATION.md](MANAGED_CONFIGURATION.md).
  igni locks every key you send, so send only what you set.

## 1. Add igni

1. In Jamf Pro, click **Devices** in the sidebar, then **Mobile Device
   Apps**, then **New**.
2. Select **App Store app or apps purchased in volume**, then **Next**.
3. Under **Browse**, enter igni, choose your App Store country or region,
   click **Next**, then **Add** beside igni.
4. On the **General** pane, set **Distribution Method** to **Install
   Automatically/Prompt Users to Install**, and select **Make App Managed
   when possible**. The **App Configuration** tab appears only with that
   selected.
5. If you license igni through Apps and Books: under **Managed
   Distribution**, on **Device Assignments**, select **Assign Content
   Purchased in Volume** and your purchasing location.

## 2. Configure igni

1. Open the **App Configuration** tab.
2. Paste `ios-app-config.xml` with your addresses in it: the `<dict>` and
   everything inside it, without a `<plist>` around it.
3. Keys are case sensitive. Write `&` in a value as `&amp;`.

Instead of editing the template, you can fill in a form: open
[`mdm/specfile.xml`](mdm/specfile.xml) in Jamf's
[AppConfig Generator](https://appconfig.jamfresearch.com/generator) and copy
the dictionary it makes. Leave fields empty unless you set them. Checkboxes
start at igni's own defaults, but a checkbox that's sent locks its setting.

## 3. Scope and save

1. On the **Scope** tab, add the devices or users who approve agents' work.
2. Click **Save**.

Try it on one device before scoping it widely.

## Check it worked

- On the phone, open igni, then the account menu › **Server**. Your settings
  are listed under **Set by Your Organization**, with no way to change them.
  A value igni couldn't use is listed separately, with the reason, and igni
  reports it in `com.apple.feedback.managed`.
- With `oidcIssuer` set, igni's sign-in goes straight to your igni server.

igni picks up a changed configuration while it runs, or the next time it
comes to the front.

## If it didn't work

- **No settings in the Server sheet.** Jamf Pro sends the configuration only
  to an app it manages. If igni was installed by hand before the device
  enrolled, delete it and let Jamf Pro install it.
- **No App Configuration tab.** Select **Make App Managed when possible** on
  the General pane.
- **A setting is listed as not applied.** The Server sheet gives the reason,
  for example an address that isn't https. Fix the value and save.
- **Allow once and Reject don't appear on notifications.** They need
  `allowNotificationApprovals` set to `true`. Allow once is there for tier 1
  asks only.
