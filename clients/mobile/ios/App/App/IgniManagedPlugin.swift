import Capacitor
import Foundation
import UIKit
import WebKit

/// What the organization's MDM set for igni (`src/mobile/managed.ts`,
/// schema v1 in `src/mobile/managedConfig.ts`): iOS's managed app
/// configuration, the `com.apple.configuration.managed` dictionary an MDM
/// (Intune, Jamf, Workspace ONE) pushes with the app.
///
/// The page gets it before any of its code runs, as `window.__IGNI_MANAGED__`
/// from a document-start script, so its first connection already goes to the
/// organization's gateway. Each change the MDM makes adds a newer script
/// (the last one run wins, on the next load) and is sent to the page as
/// `change`. `report` writes what the page made of it to
/// `com.apple.feedback.managed`, where the MDM reads it back.
///
/// `blockScreenshots` is applied here: iOS lets no app stop a screenshot,
/// so igni covers itself with its launch colour in the app switcher and
/// while the screen is recorded or mirrored.
///
/// Try it in the simulator:
/// `xcrun simctl spawn booted defaults write sh.igni.mobile com.apple.configuration.managed -dict gatewayUrl https://fleet.example.com`
@objc(IgniManagedPlugin)
public class IgniManagedPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "IgniManagedPlugin"
    public let jsName = "IgniManaged"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "report", returnType: CAPPluginReturnPromise),
    ]

    static let configKey = "com.apple.configuration.managed"
    static let feedbackKey = "com.apple.feedback.managed"

    /// The configuration last handed to the page, as JSON.
    private var injected = ""
    private var cover: UIView?
    private var inactive = false

    /// What the MDM set now: the values JSON can carry (no dates or data).
    static func current() -> [String: Any] {
        let raw = UserDefaults.standard.dictionary(forKey: configKey) ?? [:]
        return raw.filter { JSONSerialization.isValidJSONObject([$0.value]) }
    }

    static func json(_ config: [String: Any]) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: config, options: [.sortedKeys]),
              let text = String(data: data, encoding: .utf8)
        else { return "{}" }
        return text
    }

    /// An MDM console may send a switch as a boolean, a number or text.
    static func flag(_ value: Any?) -> Bool {
        if let text = value as? String { return ["true", "1", "yes"].contains(text.lowercased()) }
        return (value as? NSNumber)?.boolValue ?? false
    }

    override public func load() {
        hand(Self.current())
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(changed), name: UserDefaults.didChangeNotification, object: nil)
        center.addObserver(self, selector: #selector(changed), name: UIApplication.willEnterForegroundNotification, object: nil)
        center.addObserver(self, selector: #selector(resigning), name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(active), name: UIApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(captured), name: UIScreen.capturedDidChangeNotification, object: nil)
    }

    /// Give the page `config` from its next load on; false if it already has it.
    @discardableResult
    private func hand(_ config: [String: Any]) -> Bool {
        let text = Self.json(config)
        guard text != injected else { return false }
        injected = text
        let script = WKUserScript(
            source: "window.__IGNI_MANAGED__ = \(text);",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        // Always on the main thread: load, and the hops in changed and read.
        bridge?.webView?.configuration.userContentController.addUserScript(script)
        return true
    }

    @objc private func changed() {
        DispatchQueue.main.async {
            let config = Self.current()
            if self.hand(config) {
                self.notifyListeners("change", data: ["config": config])
            }
            self.coverIfNeeded()
        }
    }

    @objc func read(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let config = Self.current()
            self.hand(config)
            self.coverIfNeeded()
            call.resolve(["config": config])
        }
    }

    /// What the page made of the configuration, for the MDM, with this
    /// build's version.
    @objc func report(_ call: CAPPluginCall) {
        var state = call.getObject("state") ?? [:]
        let info = Bundle.main.infoDictionary ?? [:]
        let version = info["CFBundleShortVersionString"] as? String ?? "?"
        let build = info["CFBundleVersion"] as? String ?? "?"
        state["appVersion"] = "\(version) (\(build))"
        state["reportedAt"] = ISO8601DateFormatter().string(from: Date())
        let plist = state.filter { $0.value is String || $0.value is NSNumber }
        UserDefaults.standard.set(plist, forKey: Self.feedbackKey)
        call.resolve()
    }

    // MARK: blockScreenshots

    private var blocking: Bool { Self.flag(Self.current()["blockScreenshots"]) }

    @objc private func resigning() {
        inactive = true
        coverIfNeeded()
    }

    @objc private func active() {
        inactive = false
        coverIfNeeded()
    }

    @objc private func captured() {
        DispatchQueue.main.async { self.coverIfNeeded() }
    }

    /// Covered while the app is in the switcher or the screen is recorded
    /// or mirrored, where the organization asked for it.
    private func coverIfNeeded() {
        let screen = bridge?.viewController?.view.window?.windowScene?.screen
        let show = blocking && (inactive || screen?.isCaptured == true)
        guard let window = bridge?.viewController?.view.window else { return }
        if show, cover == nil {
            let view = UIView(frame: window.bounds)
            view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.backgroundColor = UIColor(named: "LaunchBackground") ?? .systemBackground
            view.accessibilityLabel = "igni is hidden"
            window.addSubview(view)
            cover = view
        } else if !show, let view = cover {
            view.removeFromSuperview()
            cover = nil
        }
    }
}
