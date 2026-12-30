import Capacitor
import Foundation
import UIKit
import UserNotifications

/// igni mobile's pushes (APP-12, src/mobile/push.ts). igni server's relay
/// (SRV-7, SRV-9) sends a push for each ask that waits on the person,
/// carrying only the organisation and the ask's DocChain slug:
///
///     { "aps": { "alert": { "title": "igni", "body": "An agent is waiting on you" },
///                "category": "igni.ask", "sound": "default", "mutable-content": 1 },
///       "igni": { "org": "acme", "slug": "ask_deploy" } }
///
/// Before iOS shows it, igni's notification service (`IgniNotifications`)
/// reads the ask from DocChain and names its tool, so the relay never sees
/// the content; a tier 2 ask then gets `igni.ask.strong`, with Reject only.
/// A tap opens the ask in igni. Where the organisation allows it
/// (`allowNotificationApprovals`, from the MDM), the notification also has
/// Allow once and Reject: igni wakes in the background, the page signs the
/// decision with the quick key (a tier 1 ask only, for Allow) and sends it,
/// and the notification is done. If it can't, igni says why in a
/// notification of its own, which opens the ask.
///
/// No notification repeats the Dynamic Island: an ask whose chat igni's
/// Live Activity waits on is covered by its card. A push for one comes in
/// quietly and without actions (the notification service), shows no banner
/// while igni is open, and the page takes away the notifications of covered
/// asks, and of asks decided anywhere, whenever igni runs (`settle`).
///
/// Try it in the simulator: `xcrun simctl push booted sh.igni.mobile ask.apns`.
@objc(IgniPushPlugin)
public class IgniPushPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "IgniPushPlugin"
    public let jsName = "IgniPush"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "register", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "settle", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        IgniPushCenter.shared.attach(self)
    }

    /// Ask to notify (iOS asks the person, once), then for this phone's push
    /// token: `{ state, token?, environment?, error? }`.
    @objc func register(_ call: CAPPluginCall) {
        IgniPushCenter.shared.register { answer in call.resolve(answer) }
    }

    /// What became of an Allow once or a Reject (`act`).
    @objc func finish(_ call: CAPPluginCall) {
        IgniPushCenter.shared.finish(
            id: call.getString("id") ?? "",
            ok: call.getBool("ok") ?? false,
            text: call.getString("text") ?? ""
        )
        call.resolve()
    }

    /// What the notifications should show no longer (push.ts): the asks
    /// the Live Activity's card covers, and, where the page's list is
    /// `known`, any ask not in `waiting` (decided, or gone).
    @objc func settle(_ call: CAPPluginCall) {
        IgniPushCenter.shared.settle(
            covered: Set(call.getArray("covered", String.self) ?? []),
            waiting: call.getBool("known") == true ? Set(call.getArray("waiting", String.self) ?? []) : nil
        )
        call.resolve()
    }

    /// Kept until the page listens: an `open` or an `act` arrives before the
    /// page is up when the notification is what started igni.
    func tell(_ event: String, _ data: [String: Any]) {
        notifyListeners(event, data: data, retainUntilConsumed: true)
    }
}

/// The notification centre's delegate from launch on (AppDelegate), since a
/// tap or an action that starts igni arrives before the page, or even the
/// bridge, is up. Capacitor's own router is off
/// (`ios.handleApplicationNotifications`, capacitor.config.ts).
final class IgniPushCenter: NSObject, UNUserNotificationCenterDelegate {
    static let shared = IgniPushCenter()

    static let askCategory = "igni.ask"
    static let strongCategory = "igni.ask.strong"
    static let noteCategory = "igni.note"
    static let allow = "allow"
    static let reject = "reject"
    /// Within the half minute iOS gives an action in the background.
    static let actTimeout: TimeInterval = 25

    private struct Job {
        let org: String
        let slug: String
        let done: () -> Void
        let task: UIBackgroundTaskIdentifier
    }

    // Main queue only.
    private weak var plugin: IgniPushPlugin?
    private var waiting: [(IgniPushPlugin) -> Void] = []
    private var jobs: [String: Job] = [:]
    private var registering: [([String: Any]) -> Void] = []
    private var categoriesShown: Bool?
    /// The asks the Live Activity's card covers, as the page last said.
    private var covered: Set<String> = []

    func install() {
        UNUserNotificationCenter.current().delegate = self
        showCategories()
        NotificationCenter.default.addObserver(
            self, selector: #selector(managedChanged), name: UserDefaults.didChangeNotification, object: nil
        )
    }

    func attach(_ plugin: IgniPushPlugin) {
        DispatchQueue.main.async {
            self.plugin = plugin
            let queued = self.waiting
            self.waiting = []
            queued.forEach { $0(plugin) }
        }
    }

    private func tell(_ event: String, _ data: [String: Any]) {
        if let plugin { plugin.tell(event, data) } else { waiting.append { $0.tell(event, data) } }
    }

    // ---- The notification's buttons ----

    @objc private func managedChanged() {
        DispatchQueue.main.async { self.showCategories() }
    }

    /// Allow once and Reject only where the organisation allows deciding from
    /// a notification; each needs the phone unlocked, Face ID included.
    private func showCategories() {
        let allowed = IgniManagedPlugin.flag(IgniManagedPlugin.current()["allowNotificationApprovals"])
        guard allowed != categoriesShown else { return }
        categoriesShown = allowed
        let actions: [UNNotificationAction] = allowed ? [
            UNNotificationAction(
                identifier: Self.allow, title: "Allow once", options: [.authenticationRequired],
                icon: UNNotificationActionIcon(systemImageName: "checkmark")
            ),
            // Reject asks why in the notification's own field: DocChain
            // keeps a reason with each rejection.
            UNTextInputNotificationAction(
                identifier: Self.reject, title: "Reject", options: [.authenticationRequired, .destructive],
                icon: UNNotificationActionIcon(systemImageName: "xmark"),
                textInputButtonTitle: "Reject", textInputPlaceholder: "Why reject it?"
            ),
        ] : []
        let ask = UNNotificationCategory(
            identifier: Self.askCategory, actions: actions, intentIdentifiers: [],
            hiddenPreviewsBodyPlaceholder: "An agent is waiting on you", options: []
        )
        // A tier 2 ask, as the notification service words it: allowing it
        // needs Face ID in igni, so the notification offers Reject only.
        let strong = UNNotificationCategory(
            identifier: Self.strongCategory, actions: actions.filter { $0.identifier == Self.reject }, intentIdentifiers: [],
            hiddenPreviewsBodyPlaceholder: "An agent is waiting on you", options: []
        )
        let note = UNNotificationCategory(identifier: Self.noteCategory, actions: [], intentIdentifiers: [], options: [])
        UNUserNotificationCenter.current().setNotificationCategories([ask, strong, note])
    }

    // ---- Permission and the token ----

    func register(_ answer: @escaping ([String: Any]) -> Void) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            switch settings.authorizationStatus {
            case .notDetermined:
                center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
                    DispatchQueue.main.async {
                        if granted { self.askForToken(answer) } else { answer(["state": "denied"]) }
                    }
                }
            case .denied:
                DispatchQueue.main.async { answer(["state": "denied"]) }
            default:
                DispatchQueue.main.async { self.askForToken(answer) }
            }
        }
    }

    private func askForToken(_ answer: @escaping ([String: Any]) -> Void) {
        registering.append(answer)
        if registering.count == 1 { UIApplication.shared.registerForRemoteNotifications() }
    }

    func registered(_ token: Data) {
        let hex = token.map { String(format: "%02x", $0) }.joined()
        answerRegistering(["state": "granted", "token": hex, "environment": Self.environment])
    }

    func failed(_ error: Error) {
        answerRegistering(["state": "granted", "error": error.localizedDescription])
    }

    private func answerRegistering(_ answer: [String: Any]) {
        DispatchQueue.main.async {
            let calls = self.registering
            self.registering = []
            calls.forEach { $0(answer) }
        }
    }

    /// The APNs environment this build's entitlement names.
    static var environment: String {
        #if DEBUG
        return "sandbox"
        #else
        return "production"
        #endif
    }

    // ---- Arriving, tapped, answered ----

    private static func ask(of content: UNNotificationContent) -> (org: String, slug: String)? {
        guard let igni = content.userInfo["igni"] as? [String: Any],
              let slug = igni["slug"] as? String, !slug.isEmpty
        else { return nil }
        return (igni["org"] as? String ?? "", slug)
    }

    /// With igni open, the push still shows, and the page reads the asks again.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        guard let ask = Self.ask(of: notification.request.content) else {
            completionHandler([.banner, .list, .sound])
            return
        }
        DispatchQueue.main.async {
            self.tell("arrived", ["org": ask.org, "slug": ask.slug])
            completionHandler(self.covered.contains(ask.slug) ? [] : [.banner, .list, .sound])
        }
    }

    // ---- Not repeating the Live Activity ----

    func settle(covered: Set<String>, waiting: Set<String>?) {
        DispatchQueue.main.async {
            self.covered = covered
            let center = UNUserNotificationCenter.current()
            center.getDeliveredNotifications { delivered in
                // One notification for each ask, the newest: a push sent
                // again, or igni's own word on it, takes the older one's place.
                var newest: [String: UNNotification] = [:]
                var stale: [String] = []
                for note in delivered {
                    guard let ask = Self.ask(of: note.request.content) else { continue }
                    if covered.contains(ask.slug) || waiting.map({ !$0.contains(ask.slug) }) == true {
                        stale.append(note.request.identifier)
                    } else if let kept = newest[ask.slug] {
                        let older = kept.date < note.date ? kept : note
                        stale.append(older.request.identifier)
                        newest[ask.slug] = older === kept ? note : kept
                    } else {
                        newest[ask.slug] = note
                    }
                }
                if !stale.isEmpty { center.removeDeliveredNotifications(withIdentifiers: stale) }
            }
        }
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        guard let ask = Self.ask(of: response.notification.request.content) else {
            completionHandler()
            return
        }
        DispatchQueue.main.async {
            switch response.actionIdentifier {
            case Self.allow:
                self.act(ask, decision: "approve", reason: "", done: completionHandler)
            case Self.reject:
                let reason = (response as? UNTextInputNotificationResponse)?.userText ?? ""
                self.act(ask, decision: "reject", reason: reason, done: completionHandler)
            case UNNotificationDefaultActionIdentifier:
                self.tell("open", ["org": ask.org, "slug": ask.slug])
                completionHandler()
            default:
                completionHandler()
            }
        }
    }

    private func act(_ ask: (org: String, slug: String), decision: String, reason: String, done: @escaping () -> Void) {
        let id = UUID().uuidString
        var task = UIBackgroundTaskIdentifier.invalid
        task = UIApplication.shared.beginBackgroundTask(withName: "igni.decide") { [weak self] in
            self?.finish(id: id, ok: false, text: Self.unfinished)
        }
        jobs[id] = Job(org: ask.org, slug: ask.slug, done: done, task: task)
        tell("act", ["id": id, "org": ask.org, "slug": ask.slug, "decision": decision, "reason": reason])
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.actTimeout) { [weak self] in
            self?.finish(id: id, ok: false, text: Self.unfinished)
        }
    }

    static let unfinished = "igni couldn’t finish this from the notification. Open it to decide."

    /// At once on the main queue: the background task's expiry handler
    /// must end the task before it returns.
    func finish(id: String, ok: Bool, text: String) {
        guard Thread.isMainThread else {
            DispatchQueue.main.async { self.finish(id: id, ok: ok, text: text) }
            return
        }
        guard let job = jobs.removeValue(forKey: id) else { return }
        if !ok { note(text.isEmpty ? Self.unfinished : text, org: job.org, slug: job.slug) }
        job.done()
        if job.task != .invalid { UIApplication.shared.endBackgroundTask(job.task) }
    }

    /// Why a decision from a notification didn't go; a tap opens the ask.
    /// It takes the place of the ask's other notifications.
    private func note(_ text: String, org: String, slug: String) {
        let content = UNMutableNotificationContent()
        content.title = "igni"
        content.body = text
        content.sound = .default
        content.categoryIdentifier = Self.noteCategory
        content.threadIdentifier = org
        content.userInfo = ["igni": ["org": org, "slug": slug]]
        let request = UNNotificationRequest(identifier: "igni.note.\(slug)", content: content, trigger: nil)
        let center = UNUserNotificationCenter.current()
        // The older ones go first, so this one isn't among them.
        center.getDeliveredNotifications { delivered in
            let same = delivered.filter { Self.ask(of: $0.request.content)?.slug == slug }
            center.removeDeliveredNotifications(withIdentifiers: same.map(\.request.identifier))
            center.add(request)
        }
    }
}
