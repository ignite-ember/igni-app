/**
 * igni mobile, as the desktop and web builds see it: nothing. `build.ts`
 * puts this file where `index.ts` would be in every build but the mobile
 * one, so a desktop or web bundle holds none of igni mobile's code or
 * styles. Each name `index.ts` exports is here, typed as it is there, and
 * off: the layout is never the phone's, the hooks do nothing, the
 * components draw nothing. `isolation.test.ts` holds the two to the same
 * names.
 */
import type * as Mobile from "./index";

const off = () => false;
const noop = () => {};
const nothing = () => null;

/** Typed as the mobile export it stands in for, which it is never
 *  rendered or called as anything but. */
function inert<T>(stand: unknown): T {
  return stand as T;
}

export const isMobileApp: typeof Mobile.isMobileApp = off;
export const usePhoneLayout: typeof Mobile.usePhoneLayout = off;
export const useRowsAhead: typeof Mobile.useRowsAhead = (_chat, _scroller, elsewhere) => elsewhere;
export const exactRows: typeof Mobile.exactRows = () => undefined;
export const useOpensAtEnd: typeof Mobile.useOpensAtEnd = () => {};
export const stopFling: typeof Mobile.stopFling = () => {};
export const useSplitLayout: typeof Mobile.useSplitLayout = off;
export const useSplitPane: typeof Mobile.useSplitPane = noop;
export type WorkTab = Mobile.WorkTab;
export const bootMobile: typeof Mobile.bootMobile = noop;
export const useChatsSwipe: typeof Mobile.useChatsSwipe = noop;
export const useSwipeBack: typeof Mobile.useSwipeBack = noop;
export const useInnerBack: typeof Mobile.useInnerBack = noop;
export const useNativeBack: typeof Mobile.useNativeBack = noop;
export const useToastsOverComposer: typeof Mobile.useToastsOverComposer = noop;
export const useKeyboardInset: typeof Mobile.useKeyboardInset = noop;
export const useStaleRunSettles: typeof Mobile.useStaleRunSettles = noop;
export const useKeyboardDismiss: typeof Mobile.useKeyboardDismiss = noop;
export const useStatusWidgets: typeof Mobile.useStatusWidgets = noop;
export const phoneLinkLabel: typeof Mobile.phoneLinkLabel = (link) => link.label;
export const phoneLinkIcon: typeof Mobile.phoneLinkIcon = nothing;
export const PhoneSectionLinks = inert<typeof Mobile.PhoneSectionLinks>(nothing);
export const PhoneSpaces = inert<typeof Mobile.PhoneSpaces>(nothing);
export type SectionLink = Mobile.SectionLink;
export const PhoneTabBar = inert<typeof Mobile.PhoneTabBar>(nothing);
export type ExtensionTab = Mobile.ExtensionTab;
export type Dock = Mobile.Dock;
export type DockedExtension = Mobile.DockedExtension;
export const useDockedExtension: typeof Mobile.useDockedExtension = nothing;
export const IosScreen = inert<typeof Mobile.IosScreen>(nothing);
export const IosSearchField = inert<typeof Mobile.IosSearchField>(nothing);
export const IosSegmented = inert<typeof Mobile.IosSegmented>(nothing);
export const NavButton = inert<typeof Mobile.NavButton>(nothing);
export const PhoneFiles = inert<typeof Mobile.PhoneFiles>(nothing);
export const PhoneArtifact = inert<typeof Mobile.PhoneArtifact>(nothing);
export const PhoneDirectoryPicker = inert<typeof Mobile.PhoneDirectoryPicker>(nothing);
export const PhoneCat = inert<typeof Mobile.PhoneCat>(nothing);
export const PhoneTaskForm = inert<typeof Mobile.PhoneTaskForm>(nothing);
export const PhoneExtensionSettings = inert<typeof Mobile.PhoneExtensionSettings>(nothing);
export const phoneConfirm = inert<typeof Mobile.phoneConfirm>(nothing);
export const PhoneInstallPlugin = inert<typeof Mobile.PhoneInstallPlugin>(nothing);
export const PhoneMarketplaces = inert<typeof Mobile.PhoneMarketplaces>(nothing);
export const PhoneDiagram = inert<typeof Mobile.PhoneDiagram>(nothing);
export const usePinchZoom: typeof Mobile.usePinchZoom = noop;
export const OpeningMark = inert<typeof Mobile.OpeningMark>(nothing);
export const NewChatIcon = inert<typeof Mobile.NewChatIcon>(nothing);
export const PhoneTrustBody = inert<typeof Mobile.PhoneTrustBody>(nothing);
export const PhoneApproval = inert<typeof Mobile.PhoneApproval>(nothing);
export const PhoneApprovalsInbox = inert<typeof Mobile.PhoneApprovalsInbox>(nothing);
export const isAskNotice: typeof Mobile.isAskNotice = off;
export const useAskArrivals: typeof Mobile.useAskArrivals = noop;
export const mobileWsUrl: typeof Mobile.mobileWsUrl = () => "";
export const mobileWsProtocols: typeof Mobile.mobileWsProtocols = () => undefined;
export const phoneSignOut: typeof Mobile.phoneSignOut = off;
export const phoneSpeech: typeof Mobile.phoneSpeech = nothing;
export const SignInGate: typeof Mobile.SignInGate = ({ children }) => children;
export const PhoneServerChip = inert<typeof Mobile.PhoneServerChip>(nothing);
export const PhoneServerRow = inert<typeof Mobile.PhoneServerRow>(nothing);
export const PhoneSettingsSheet = inert<typeof Mobile.PhoneSettingsSheet>(nothing);
