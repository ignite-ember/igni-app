import Capacitor
import UIKit

/// igni mobile's taps under the finger (src/mobile/haptics.ts): the page
/// says what happened, and this plays iOS's own feedback for it. iOS skips
/// them when System Haptics is off, and on devices without a Taptic Engine.
@objc(IgniHapticsPlugin)
public class IgniHapticsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "IgniHapticsPlugin"
    public let jsName = "IgniHaptics"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
    ]

    // Made once and kept prepared, so a tap plays without a delay.
    private lazy var light = UIImpactFeedbackGenerator(style: .light)
    private lazy var medium = UIImpactFeedbackGenerator(style: .medium)
    private lazy var rigid = UIImpactFeedbackGenerator(style: .rigid)
    private lazy var selection = UISelectionFeedbackGenerator()
    private lazy var notification = UINotificationFeedbackGenerator()

    @objc func play(_ call: CAPPluginCall) {
        let kind = call.getString("kind") ?? "tap"
        DispatchQueue.main.async {
            switch kind {
            case "select", "on", "off":
                self.selection.selectionChanged()
                self.selection.prepare()
            case "allow":
                self.notification.notificationOccurred(.success)
                self.notification.prepare()
            case "reject":
                self.notification.notificationOccurred(.warning)
                self.notification.prepare()
            case "stop":
                self.rigid.impactOccurred()
                self.rigid.prepare()
            case "press":
                self.medium.impactOccurred()
                self.medium.prepare()
            default:
                self.light.impactOccurred()
                self.light.prepare()
            }
            call.resolve()
        }
    }
}
