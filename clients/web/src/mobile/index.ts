/**
 * igni mobile's one way in. Shared code (the desktop's and the web's too)
 * imports igni mobile from here and from nowhere else in this folder
 * (`isolation.test.ts`).
 *
 * Only the mobile build sees this file. The desktop and web builds get
 * `desktop.ts` in its place (`build.ts`): the same names, each one off,
 * empty or a no-op. So nothing in this folder, its stylesheet included,
 * is in a desktop or web bundle, and a change here cannot reach either.
 */
import phoneCss from "@ignite-ember/ui-phone/phone.css?inline";
import mobileCss from "./mobile.css?inline";
import { watchScrollingCode } from "./codeFocus";
import { watchLongPress } from "./longPress";
import { watchStepStrips } from "./stepStrip";
import { startSession } from "./session";
import { startLock } from "./appLock";
import { startDevice } from "./device";
import { startApprovals } from "./approvals";
import { startPush } from "./push";
import { watchHaptics } from "./haptics";
import { loadAndroidMono } from "./androidFont";
import { startManaged } from "./managed";
import { isIosApp, isMobileApp, phonePlatform, stampMobileApp } from "./mobileApp";
import { startOpening } from "./opening";
import { watchSafeStrip } from "./safeStrip";
import { watchTextSize } from "./textSize";

export { isMobileApp } from "./mobileApp";
export { usePhoneLayout, useSplitLayout } from "./phoneLayout";
export { useSplitPane, type WorkTab } from "./splitPane";
export { useChatsSwipe, useSwipeBack } from "./chatsSwipe";
export { useInnerBack, useNativeBack } from "./nativeBack";
export { useToastsOverComposer } from "./toastsOverComposer";
export { useKeyboardInset } from "./keyboardInset";
export { exactRows, useRowsAhead } from "./rowsAhead";
export { useOpensAtEnd } from "./opensAtEnd";
export { stopFling } from "./fling";
export { useStaleRunSettles } from "./staleRun";
export { useKeyboardDismiss } from "./keyboardDismiss";
export { useStatusWidgets } from "./statusWidgets";
export { PhoneTabBar, type PhoneTab, type ExtensionTab } from "./PhoneTabBar";
export { useDockedExtension, type Dock, type DockedExtension } from "./dock";
export { IosScreen, IosSearchField, IosSegmented, NavButton } from "./Ios";
export { PhoneFiles } from "./PhoneFiles";
export { PhoneArtifact } from "./PhoneArtifact";
export { PhoneDirectoryPicker } from "./PhoneDirectoryPicker";
export { PhoneCat } from "./PhoneCat";
export { PhoneTaskForm } from "./PhoneTaskForm";
export { PhoneExtensionSettings } from "./PhoneExtensionSettings";
export { phoneConfirm } from "./PhoneConfirm";
export { PhoneInstallPlugin } from "./PhoneInstallPlugin";
export { PhoneMarketplaces } from "./PhoneMarketplaces";
export { PhoneDiagram } from "./PhoneDiagram";
export { usePinchZoom } from "./pinchZoom";
export { OpeningMark } from "./OpeningMark";
export { PhoneSectionLinks, phoneLinkIcon, phoneLinkLabel, type SectionLink } from "./sidebarLinks";
export { PhoneSpaces } from "./PhoneSpaces";
export { NewChatIcon } from "./NewChatIcon";
export { PhoneTrustBody } from "./PhoneTrust";
export { PhoneApproval } from "./PhoneApproval";
export { PhoneApprovalsInbox } from "./PhoneApprovals";
export { isAskNotice, useAskArrivals } from "./askNotices";
export { mobileWsProtocols, mobileWsUrl, phoneSignOut } from "./session";
export { phoneSpeech } from "./speech";
export { SignInGate } from "./PhoneSignIn";
export { PhoneServerChip, PhoneServerRow, PhoneSettingsSheet } from "./PhoneSettings";

let sheet: HTMLStyleElement | null = null;

/** Mark the document as igni mobile's and add its stylesheet, last in
 *  the head so that it comes after theme.css, before the first render. */
export function bootMobile(doc: Document = document): void {
  if (!isMobileApp()) return;
  stampMobileApp(doc);
  sheet = doc.createElement("style");
  sheet.dataset.igniMobile = "";
  // The phone controls' own styles (igni-sdk's ui-phone) first, so that
  // igni mobile's own rules after them win where both set something.
  sheet.textContent = `${phoneCss}\n${mobileCss}`;
  doc.head.append(sheet);
  watchSafeStrip(doc);
  // The text at the size picked in iOS's Settings (textSize.ts).
  if (isIosApp(doc.defaultView ?? window)) watchTextSize(doc);
  startOpening(doc);
  // What the organization's MDM set (src/mobile/managed.ts).
  startManaged(doc);
  // The kept sign-in, from the Keychain or the Keystore (session.ts).
  startSession();
  // Face ID, Touch ID or the passcode; the fingerprint, face or screen
  // lock on Android, before anyone sees igni (appLock.ts).
  void startLock(doc.defaultView ?? window);
  // The phone's signing keys, registered once signed in (APP-5).
  void startDevice(doc.defaultView ?? window);
  // The asks waiting on the person in DocChain, for the Inbox (APP-7).
  startApprovals(doc.defaultView ?? window);
  // Pushes for those asks, and deciding them from the notification (APP-12).
  void startPush(doc.defaultView ?? window);
  // A code block wider than the phone takes a tab stop (codeFocus.ts).
  watchScrollingCode(doc);
  // A held finger does what hover and right-click do (longPress.ts).
  const platform = phonePlatform(doc.defaultView ?? window);
  watchLongPress(doc, { sendContextMenu: platform === "ios" });
  // Key controls tap under the finger (haptics.ts); after the holds, so
  // the click that ends one taps nothing.
  watchHaptics(doc);
  // Android's own monospace is from 2009: igni brings Roboto Mono (androidFont.ts).
  if (platform === "android") loadAndroidMono(doc);
  // A task's step markers are one tap target together.
  watchStepStrips(doc);
}

// An edit to the stylesheet shows at once, in the simulator too, without
// reloading the app.
if (import.meta.hot) {
  import.meta.hot.accept("./mobile.css?inline", (next) => {
    if (sheet && next) sheet.textContent = `${phoneCss}\n${(next as unknown as { default: string }).default}`;
  });
}
