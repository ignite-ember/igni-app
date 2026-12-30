import ActivityKit
import Capacitor
import Foundation
import WidgetKit

/// Hands the web UI's status to igni's widgets (`IgniWidgets/`): it keeps
/// the JSON `src/mobile/widgetStatus.ts` builds in the app group the
/// widgets read, and asks them to redraw when it changed. The widgets
/// decode it; here it is only checked for size.
///
/// It also starts, changes and ends the Live Activity of the chat that
/// runs (`src/mobile/liveActivity.ts`, `RunAttributes`).
@objc(IgniWidgetsPlugin)
public class IgniWidgetsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "IgniWidgetsPlugin"
    public let jsName = "IgniWidgets"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "publish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showRun", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shownRun", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "takeAnswer", returnType: CAPPluginReturnPromise),
    ]

    /// The same as `StatusStore` in the widgets.
    static let appGroup = Bundle.main.object(forInfoDictionaryKey: "IgniAppGroup") as? String ?? ""
    static let key = "igni.status.v1"
    /// A status lists a few items per lane; anything bigger is a mistake.
    static let maxBytes = 64 * 1024

    @objc func publish(_ call: CAPPluginCall) {
        guard let status = call.getString("status"), !status.isEmpty else {
            call.reject("publish needs a status")
            return
        }
        guard status.utf8.count <= Self.maxBytes else {
            call.reject("status is larger than \(Self.maxBytes) bytes")
            return
        }
        guard let shared = UserDefaults(suiteName: Self.appGroup) else {
            call.reject("the app group \(Self.appGroup) is not available")
            return
        }
        if shared.string(forKey: Self.key) != status {
            shared.set(status, forKey: Self.key)
            WidgetCenter.shared.reloadAllTimelines()
        }
        call.resolve()
    }

    /// Shows the run it is given as the Live Activity (starting one, or
    /// changing or ending the one showing), or none for "".
    @objc func showRun(_ call: CAPPluginCall) {
        let raw = call.getString("run") ?? ""
        guard #available(iOS 16.2, *) else {
            call.resolve(["shown": false])
            return
        }
        var wanted: (RunAttributes, RunAttributes.ContentState)?
        if !raw.isEmpty {
            let data = Data(raw.utf8)
            guard data.count <= 8 * 1024,
                  let attributes = try? JSONDecoder().decode(RunAttributes.self, from: data),
                  let state = try? JSONDecoder().decode(RunAttributes.ContentState.self, from: data)
            else {
                call.reject("showRun needs a run")
                return
            }
            wanted = (attributes, state)
        }
        Task {
            let shown = await RunActivities.show(wanted)
            call.resolve(["shown": shown])
        }
    }

    /// The run the Live Activity shows now, as `showRun` takes it, or "".
    @objc func shownRun(_ call: CAPPluginCall) {
        guard #available(iOS 16.2, *) else {
            call.resolve(["run": ""])
            return
        }
        call.resolve(["run": RunActivities.shownJSON() ?? ""])
    }

    /// The answer last given on the Live Activity (`AnswerRunIntent`), as
    /// JSON, or "": taken, so it is handed over once.
    @objc func takeAnswer(_ call: CAPPluginCall) {
        call.resolve(["answer": AnswerStore.take() ?? ""])
    }
}

/// igni's Live Activities: one at a time, for the chat the web UI follows.
@available(iOS 16.2, *)
enum RunActivities {
    /// Without word from the app for this long, the card says it may be out of date.
    static let staleAfter: TimeInterval = 10 * 60
    /// A finished run stays on the Lock Screen this long.
    static let lingers: TimeInterval = 15 * 60

    private static func isLive(_ activity: Activity<RunAttributes>) -> Bool {
        activity.activityState == .active || activity.activityState == .stale
    }

    /// Where the notification service (`IgniNotifications`) reads which chat
    /// the card waits on an approval in, and until when: an ask's push from
    /// that chat then comes in quietly, without the card's Allow once and
    /// Reject again (APP-12).
    static let waitingKey = "igni.waitingChat.v1"

    /// Shows `wanted`: changes or ends its chat's card, or starts one for a
    /// run under way. Other cards go: a live one always, a finished one to
    /// make room for a new run. True when a card shows its run.
    static func show(_ wanted: (RunAttributes, RunAttributes.ContentState)?) async -> Bool {
        let shown = await place(wanted)
        let shared = UserDefaults(suiteName: IgniWidgetsPlugin.appGroup)
        if shown, let (attributes, state) = wanted, state.phase == "waiting", state.approve == true {
            // Only while the card is fresh: once it may be out of date, a
            // push shows as usual.
            shared?.set(["chat": attributes.chat, "until": Date().addingTimeInterval(staleAfter).timeIntervalSince1970], forKey: waitingKey)
        } else {
            shared?.removeObject(forKey: waitingKey)
        }
        return shown
    }

    private static func place(_ wanted: (RunAttributes, RunAttributes.ContentState)?) async -> Bool {
        let all = Activity<RunAttributes>.activities
        let current = wanted.flatMap { w in all.first { isLive($0) && $0.attributes.chat == w.0.chat } }
        let over = wanted?.1.isOver ?? false
        for activity in all where activity.id != current?.id {
            if isLive(activity) || (wanted != nil && !over) {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
        guard let (attributes, state) = wanted else { return false }
        let content = ActivityContent(state: state, staleDate: over ? nil : Date().addingTimeInterval(staleAfter))
        if let current {
            if over {
                await current.end(content, dismissalPolicy: .after(Date().addingTimeInterval(lingers)))
            } else {
                await current.update(content)
            }
            return true
        }
        guard !over, ActivityAuthorizationInfo().areActivitiesEnabled else { return false }
        do {
            _ = try Activity.request(attributes: attributes, content: content, pushType: nil)
            return true
        } catch {
            return false
        }
    }

    /// The live card, in the JSON `showRun` takes.
    static func shownJSON() -> String? {
        guard let activity = Activity<RunAttributes>.activities.first(where: isLive),
              let state = try? JSONEncoder().encode(activity.content.state),
              var run = try? JSONSerialization.jsonObject(with: state) as? [String: Any]
        else { return nil }
        run["chat"] = activity.attributes.chat
        run["link"] = activity.attributes.link
        guard let data = try? JSONSerialization.data(withJSONObject: run) else { return nil }
        return String(data: data, encoding: .utf8)
    }
}
