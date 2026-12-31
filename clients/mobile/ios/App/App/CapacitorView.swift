import SwiftUI
import Capacitor
import WebKit

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        IgniBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/// The web view shows igni's background, the launch screen's colour
/// (`LaunchBackground`, light and dark), until the page draws over it:
/// not white. The page then opens on the same colour (src/mobile/opening.ts).
final class IgniBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        let background = UIColor(named: "LaunchBackground") ?? .systemBackground
        webView?.isOpaque = false
        webView?.backgroundColor = background
        webView?.scrollView.backgroundColor = background
        // First, so the page has what the organization's MDM set before
        // any of its code runs (src/mobile/managed.ts).
        bridge?.registerPluginInstance(IgniManagedPlugin())
        // The widgets' status comes from the page (src/mobile/statusWidgets.ts).
        bridge?.registerPluginInstance(IgniWidgetsPlugin())
        // Files' Quick Look for what the web view cannot show (src/mobile/quickLook.ts).
        bridge?.registerPluginInstance(IgniQuickLookPlugin())
        // Sign-in in Apple's sign-in sheet, kept in the Keychain (src/mobile/session.ts).
        bridge?.registerPluginInstance(IgniSignInPlugin())
        // Taps under the finger for key controls (src/mobile/haptics.ts).
        bridge?.registerPluginInstance(IgniHapticsPlugin())
        // igni's lock: Face ID, Touch ID or the passcode (src/mobile/appLock.ts).
        bridge?.registerPluginInstance(IgniLockPlugin())
        // The signing keys and App Attest (src/mobile/device.ts).
        bridge?.registerPluginInstance(IgniKeysPlugin())
        // Pushes and their Allow once and Reject (src/mobile/push.ts).
        bridge?.registerPluginInstance(IgniPushPlugin())
        // Dictation into the composer, on the phone alone (src/mobile/speech.ts).
        bridge?.registerPluginInstance(IgniSpeechPlugin())
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        keepClearOfWindowControls()
    }

    /// In an iPadOS window, the window's controls sit in its top-left corner,
    /// inside the plain safe area, and the page starts its titles at the safe
    /// area's top (`--safe-top`), so the controls would cover them. iOS's
    /// corner-adapted safe area clears them by moving down: add what it asks
    /// for beyond the plain one, so `env(safe-area-inset-top)` includes it.
    /// The window measures it, as this view's own safe area holds what is added.
    ///
    /// Only an iPad's windows have controls. Where the plain safe area has
    /// nothing at the top, the corner-adapted one still moves down, to clear
    /// the screen's rounded corners: an iPhone on its side, and the open
    /// iPhone Duo, whose clock runs down its side. There nothing is to be
    /// cleared but the corners, so nothing is added, and the chat's bar row
    /// stays where it is on full screen rather than rising to meet controls
    /// that aren't there.
    private func keepClearOfWindowControls() {
        guard #available(iOS 26.0, *), let window = view.window else { return }
        let plain = window.safeAreaInsets.top
        var extra: CGFloat = 0
        var beside: CGFloat = 0
        if traitCollection.userInterfaceIdiom == .pad {
            let adapted = window.edgeInsets(for: .safeArea(cornerAdaptation: .vertical)).top
            extra = max(0, adapted - plain)
            // How far in the controls reach, for a bar row level with
            // them: what the corner-adapted safe area asks for sideways.
            if extra > 0 {
                let side = window.edgeInsets(for: .safeArea(cornerAdaptation: .horizontal)).left
                beside = max(0, side - window.safeAreaInsets.left)
            }
        }
        if additionalSafeAreaInsets.top != extra {
            additionalSafeAreaInsets.top = extra
        }
        tellPage(controls: extra, middle: plain + extra / 2, beside: beside)
    }

    /// What the page last heard about the window's controls.
    private var told: String?

    /// The page's bar rows sit level with the controls, as a window's bar
    /// does (mobile.css, `[data-window-controls]`): it learns how tall the
    /// band they take is, where its middle is, and how far in from the
    /// window's leading edge they reach, now and from each load on.
    private func tellPage(controls extra: CGFloat, middle: CGFloat, beside: CGFloat) {
        let on = extra > 0
        let script = """
        (function () {
          var apply = function () {
            var root = document.documentElement;
            if (!root) return false;
            if (\(on)) {
              root.setAttribute("data-window-controls", "");
              root.style.setProperty("--window-controls-top", "\(extra)px");
              root.style.setProperty("--window-controls-mid", "\(middle)px");
              root.style.setProperty("--window-controls-left", "\(beside)px");
            } else {
              root.removeAttribute("data-window-controls");
              root.style.removeProperty("--window-controls-top");
              root.style.removeProperty("--window-controls-mid");
              root.style.removeProperty("--window-controls-left");
            }
            return true;
          };
          if (!apply()) document.addEventListener("readystatechange", apply, { once: true });
        })();
        """
        guard script != told, let webView else { return }
        told = script
        webView.configuration.userContentController.addUserScript(
            WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
        webView.evaluateJavaScript(script)
    }
}
