import Capacitor
import Foundation
import LocalAuthentication
import UIKit

/// igni mobile's lock (src/mobile/appLock.ts): Face ID, Touch ID or Optic ID,
/// with the passcode to fall back on, through LocalAuthentication. The page
/// decides when igni is locked. This asks the phone's owner, tells the page
/// when igni leaves and comes back, and for how long it was away (timed
/// here, since the page's timers stop in the background, by a clock that
/// keeps counting while the phone sleeps).
///
/// While the lock is on (`guard`), igni covers itself with its launch colour
/// as it leaves: in the app switcher, behind Control Center, and on its way
/// back, until the page has drawn its own cover and calls `reveal`. Its own
/// Face ID sheet is left uncovered, so the page's cover shows behind it.
///
/// Try it in the simulator: Features > Face ID > Enrolled, then Matching Face
/// (`xcrun simctl spawn booted notifyutil -p com.apple.BiometricKit_Sim.pearl.match`).
@objc(IgniLockPlugin)
public class IgniLockPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "IgniLockPlugin"
    public let jsName = "IgniLock"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unlock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "guard", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reveal", returnType: CAPPluginReturnPromise),
    ]

    /// Another of igni's own system sheets is up (the strong key's Face ID,
    /// IgniKeysPlugin): igni resigns active for it, but hasn't left.
    /// Main queue only.
    static var prompting = false

    // Read and written on the main queue only.
    private var guarding = false
    private var asking = false
    /// When igni went to the background; nil once the page has revealed it.
    private var awayAt: UInt64?
    private var cover: UIView?

    override public func load() {
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(resigning), name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(left), name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(returning), name: UIApplication.willEnterForegroundNotification, object: nil)
        center.addObserver(self, selector: #selector(active), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    @objc func status(_ call: CAPPluginCall) {
        call.resolve(["biometry": Self.biometry()])
    }

    /// How the phone unlocks: "none" with no passcode; "passcode" where
    /// biometrics aren't enrolled, or Face ID is turned off for igni.
    static func biometry() -> String {
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { return "none" }
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return "passcode" }
        switch context.biometryType {
        case .faceID: return "faceID"
        case .touchID: return "touchID"
        case .opticID: return "opticID"
        default: return "passcode"
        }
    }

    @objc func unlock(_ call: CAPPluginCall) {
        let reason = call.getString("reason") ?? "Unlock igni"
        DispatchQueue.main.async {
            // Set before the sheet makes igni resign active.
            self.asking = true
            LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { unlocked, error in
                DispatchQueue.main.async {
                    self.asking = false
                    if unlocked {
                        call.resolve(["unlocked": true])
                    } else {
                        call.resolve(["unlocked": false, "why": Self.why(error)])
                    }
                }
            }
        }
    }

    static func why(_ error: Error?) -> String {
        guard let code = (error as? LAError)?.code else { return "failed" }
        switch code {
        case .userCancel, .appCancel, .systemCancel, .userFallback: return "cancelled"
        case .passcodeNotSet, .biometryNotAvailable, .biometryNotEnrolled: return "unavailable"
        default: return "failed"
        }
    }

    @objc(guard:) func guardIgni(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async {
            self.guarding = on
            if !on { self.uncover() }
            call.resolve()
        }
    }

    @objc func reveal(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.awayAt = nil
            self.uncover()
            call.resolve()
        }
    }

    @objc private func resigning() {
        if guarding && !asking && !Self.prompting { coverUp() }
    }

    @objc private func left() {
        awayAt = clock_gettime_nsec_np(CLOCK_MONOTONIC)
        if guarding { coverUp() }
        notifyListeners("away", data: [:])
    }

    @objc private func returning() {
        guard let since = awayAt else { return }
        let ms = (clock_gettime_nsec_np(CLOCK_MONOTONIC) - since) / 1_000_000
        notifyListeners("back", data: ["awayMs": Int(ms)])
    }

    /// Only inactive (Control Center, a notification, a call's banner): igni
    /// never left, so there is nothing for the page to redraw first.
    @objc private func active() {
        if awayAt == nil { uncover() }
    }

    private func coverUp() {
        guard cover == nil, let window = bridge?.viewController?.view.window else { return }
        let view = UIView(frame: window.bounds)
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.backgroundColor = UIColor(named: "LaunchBackground") ?? .systemBackground
        view.accessibilityLabel = "igni is locked"
        window.addSubview(view)
        cover = view
    }

    private func uncover() {
        cover?.removeFromSuperview()
        cover = nil
    }
}
