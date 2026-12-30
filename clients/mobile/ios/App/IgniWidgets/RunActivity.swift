import ActivityKit
import AppIntents
import Foundation

/// One chat's run, as igni's Live Activity shows it on the Lock Screen and
/// in the Dynamic Island. Built into both the app, which starts, changes and
/// ends it (`IgniWidgetsPlugin.showRun`), and the widgets, which draw it
/// (`RunActivityViews.swift`). Its JSON is what the web UI hands over
/// (`clients/web/src/mobile/liveActivity.ts`): the chat and its link here,
/// the rest in the state.
@available(iOS 16.1, *)
struct RunAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        /// `running`, `waiting` (on the person), `done` or `failed`.
        var phase: String
        var title: String
        /// When the run started, in milliseconds since the epoch.
        var since: Double
        /// When it finished, once it has.
        var ended: Double?
        var steps: Steps?
        /// What it asks the person while it waits on them.
        var ask: String?
        /// It waits on a tool approval: the card offers Allow once and Reject.
        var approve: Bool?

        struct Steps: Codable, Hashable {
            var done: Int
            var total: Int
            var now: String?
        }

        var isOver: Bool { phase == "done" || phase == "failed" }
        var sinceDate: Date { Date(timeIntervalSince1970: since / 1000) }
        var endedDate: Date? { ended.map { Date(timeIntervalSince1970: $0 / 1000) } }
    }

    var chat: String
    /// Where a tap goes: `igni://chat/<id>`.
    var link: String
}

/// Where an answer given on the Live Activity waits for the app: the app
/// takes it as it comes to the front (`IgniWidgetsPlugin.takeAnswer`),
/// opens the chat and answers what it waits on there.
enum AnswerStore {
    static let appGroup = Bundle.main.object(forInfoDictionaryKey: "IgniAppGroup") as? String ?? ""
    static let key = "igni.answer.v1"

    static func save(chat: String, choice: String) {
        let answer: [String: Any] = ["chat": chat, "choice": choice, "at": Date().timeIntervalSince1970 * 1000]
        guard let data = try? JSONSerialization.data(withJSONObject: answer),
              let json = String(data: data, encoding: .utf8) else { return }
        UserDefaults(suiteName: appGroup)?.set(json, forKey: key)
    }

    /// The answer waiting, as JSON, taken so it is applied once.
    static func take() -> String? {
        guard let shared = UserDefaults(suiteName: appGroup),
              let json = shared.string(forKey: key) else { return nil }
        shared.removeObject(forKey: key)
        return json
    }
}

/// Allow once, or reject, what a chat waits on, from its Live Activity.
/// The answer is kept for the app, which opens: the approval goes to igni
/// over the app's own connection, asleep while the app is in the background.
@available(iOS 17.0, *)
struct AnswerRunIntent: AppIntent {
    static let title: LocalizedStringResource = "Answer igni"
    static let description = IntentDescription("Allows once, or rejects, what a chat waits on, and opens it in igni.")
    static let openAppWhenRun = true
    static let isDiscoverable = false

    @Parameter(title: "Chat") var chat: String
    /// `allow` or `reject`.
    @Parameter(title: "Choice") var choice: String

    init() {}

    init(chat: String, choice: String) {
        self.chat = chat
        self.choice = choice
    }

    func perform() async throws -> some IntentResult {
        AnswerStore.save(chat: chat, choice: choice)
        return .result()
    }
}
