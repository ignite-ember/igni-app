import Foundation

/// What igni mobile last told its widgets: the chats, scheduled jobs and
/// watched processes that need the person, are running, are coming up or
/// are done. The web UI builds it (`clients/web/src/mobile/widgetStatus.ts`)
/// and the app keeps it in the shared app group (`IgniWidgetsPlugin`), so it
/// is as fresh as the last time the app ran.
struct IgniStatus: Equatable {
    struct Counts: Equatable {
        var needs = 0
        var running = 0
        var next = 0
        var done = 0
        var failed = 0
    }

    /// A running chat's to-dos: `done` of `total`, and what it is on now.
    struct Steps: Equatable {
        var done: Int
        var total: Int
        var now: String? = nil

        var fraction: Double { total > 0 ? min(1, Double(done) / Double(total)) : 0 }
        /// "3 of 7", or "3 of 7 · Running the tests".
        var line: String { now.map { "\(done) of \(total) · \($0)" } ?? "\(done) of \(total)" }
    }

    struct Item: Equatable, Identifiable {
        /// `chat`, `job` (a scheduled task's run) or `watcher` (a process).
        var kind: String
        var title: String
        /// Where a tap goes: `igni://chat/<id>` or `igni://page/<kind>`.
        var link: String
        /// Milliseconds since the epoch, each where it applies.
        var since: Double? = nil
        var due: Double? = nil
        var at: Double? = nil
        var ok: Bool? = nil
        /// What it asks the person, for one that needs them.
        var ask: String? = nil
        /// How far a running chat is through its to-dos.
        var steps: Steps? = nil
        /// It waits on a tool approval, which Allow once and Reject answer.
        var approve: Bool? = nil

        var id: String { kind + link + title }
        var url: URL? { URL(string: link) }
        /// The chat it is, from its `igni://chat/<id>` link.
        var chat: String? {
            let prefix = "igni://chat/"
            guard link.hasPrefix(prefix) else { return nil }
            let id = String(link.dropFirst(prefix.count)).removingPercentEncoding ?? ""
            return id.isEmpty ? nil : id
        }
        var sinceDate: Date? { since.map(Self.date) }
        var dueDate: Date? { due.map(Self.date) }
        var atDate: Date? { at.map(Self.date) }

        var symbol: String {
            switch kind {
            case "job": return "clock.arrow.circlepath"
            case "watcher": return "terminal"
            default: return "bubble.left"
            }
        }

        private static func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }
    }

    var at: Double
    var connected: Bool
    var counts: Counts
    var needs: [Item]
    var running: [Item]
    var next: [Item]
    var done: [Item]
    /// Every run that finished today, oldest first: false for a failure.
    var today: [Bool] = []

    var updated: Date { Date(timeIntervalSince1970: at / 1000) }
}

// Decoded leniently, so a newer app's status still shows in an older widget.
extension IgniStatus: Decodable {
    private enum Keys: String, CodingKey { case at, connected, counts, needs, running, next, done, today }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        at = try c.decode(Double.self, forKey: .at)
        connected = try c.decodeIfPresent(Bool.self, forKey: .connected) ?? false
        counts = try c.decodeIfPresent(Counts.self, forKey: .counts) ?? Counts()
        needs = try c.decodeIfPresent([Item].self, forKey: .needs) ?? []
        running = try c.decodeIfPresent([Item].self, forKey: .running) ?? []
        next = try c.decodeIfPresent([Item].self, forKey: .next) ?? []
        done = try c.decodeIfPresent([Item].self, forKey: .done) ?? []
        today = (try? c.decodeIfPresent([Bool].self, forKey: .today)) ?? []
    }
}

extension IgniStatus.Steps: Decodable {
    private enum Keys: String, CodingKey { case done, total, now }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        total = max(0, try c.decodeIfPresent(Int.self, forKey: .total) ?? 0)
        done = min(total, max(0, try c.decodeIfPresent(Int.self, forKey: .done) ?? 0))
        now = try c.decodeIfPresent(String.self, forKey: .now)
    }
}

extension IgniStatus.Counts: Decodable {
    private enum Keys: String, CodingKey { case needs, running, next, done, failed }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        needs = try c.decodeIfPresent(Int.self, forKey: .needs) ?? 0
        running = try c.decodeIfPresent(Int.self, forKey: .running) ?? 0
        next = try c.decodeIfPresent(Int.self, forKey: .next) ?? 0
        done = try c.decodeIfPresent(Int.self, forKey: .done) ?? 0
        failed = try c.decodeIfPresent(Int.self, forKey: .failed) ?? 0
    }
}

extension IgniStatus.Item: Decodable {
    private enum Keys: String, CodingKey { case kind, title, link, since, due, at, ok, ask, steps, approve }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        kind = try c.decodeIfPresent(String.self, forKey: .kind) ?? "chat"
        title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        link = try c.decodeIfPresent(String.self, forKey: .link) ?? "igni://"
        since = try c.decodeIfPresent(Double.self, forKey: .since)
        due = try c.decodeIfPresent(Double.self, forKey: .due)
        at = try c.decodeIfPresent(Double.self, forKey: .at)
        ok = try c.decodeIfPresent(Bool.self, forKey: .ok)
        ask = try c.decodeIfPresent(String.self, forKey: .ask)
        steps = (try? c.decodeIfPresent(IgniStatus.Steps.self, forKey: .steps)).flatMap { $0?.total == 0 ? nil : $0 }
        approve = try? c.decodeIfPresent(Bool.self, forKey: .approve)
    }
}

/// The app group both the app and its widgets read, and the key the
/// status is kept under. `IgniWidgetsPlugin` writes the same.
enum StatusStore {
    static let appGroup = Bundle.main.object(forInfoDictionaryKey: "IgniAppGroup") as? String ?? ""
    static let key = "igni.status.v1"

    static func load() -> IgniStatus? {
        guard let raw = UserDefaults(suiteName: appGroup)?.string(forKey: key),
              let data = raw.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(IgniStatus.self, from: data)
    }
}

/// How the cat looks, from what is going on. Each is one of the cat's own
/// states in the app (open-bot-avatar's fluffy cat), drawn ahead of time.
enum CatMood {
    case needsYou, working, failed, done, quiet, stale, unknown

    var image: String {
        switch self {
        case .needsYou: return "CatAlert"
        case .working: return "CatWorking"
        case .failed, .stale: return "CatIdle"
        case .done: return "CatHappy"
        case .quiet: return "CatNap"
        case .unknown: return "CatThinking"
        }
    }

    /// The cat, eyes open, when it asks the person a question.
    static let speakingImage = "CatIdle"

    /// A small mark beside the cat; `nil` when the cat says it all.
    var badge: String? {
        switch self {
        case .quiet: return "zzz"
        case .done: return "sparkles"
        case .failed: return "exclamationmark.triangle.fill"
        case .stale: return "moon.zzz"
        case .needsYou, .working, .unknown: return nil
        }
    }

    /// The Lock Screen's one-line symbol.
    var inlineSymbol: String {
        switch self {
        case .needsYou: return "hand.raised.fill"
        case .working: return "ellipsis.circle"
        case .failed: return "exclamationmark.triangle"
        case .done: return "checkmark.circle"
        case .quiet, .stale: return "moon.zzz"
        case .unknown: return "pawprint"
        }
    }
}

/// What a widget says about a status, at a moment.
struct StatusSummary {
    /// After this long without word from the app, its "running" is a guess.
    static let staleAfter: TimeInterval = 2 * 60 * 60

    let mood: CatMood
    let headline: String
    /// The cat's line: a little personality under the headline.
    let quip: String
    /// The first thing worth a look, when there is one.
    let detail: String?
    let link: URL?
    let counts: IgniStatus.Counts
    let updated: Date?
    /// What the first chat that needs the person asks: the cat's bubble.
    var ask: String? = nil
    /// The chat whose tool approval Allow once and Reject answer: the
    /// first that needs the person, when that is what it waits on.
    var answering: String? = nil
    /// How far the first running chat is.
    var steps: IgniStatus.Steps? = nil
    /// The day's finished runs, for the dots.
    var today: [Bool] = []

    init(_ status: IgniStatus?, now: Date) {
        guard let status else {
            mood = .unknown
            headline = "Say hi"
            quip = "Open igni once to wake me up"
            detail = nil
            link = URL(string: "igni://")
            counts = IgniStatus.Counts()
            updated = nil
            return
        }
        counts = status.counts
        updated = status.updated
        let fresh = now.timeIntervalSince(status.updated) <= Self.staleAfter
        // An old question may have been answered, an old run may be over.
        ask = fresh ? status.needs.first?.ask : nil
        steps = fresh ? status.running.first?.steps : nil
        today = Calendar.current.isDate(status.updated, inSameDayAs: now) ? status.today : []
        let c = status.counts
        if now.timeIntervalSince(status.updated) > Self.staleAfter {
            mood = .stale
            headline = "Been a while"
            quip = "Open igni to catch up"
            detail = nil
            link = URL(string: "igni://")
        } else if c.needs > 0 {
            mood = .needsYou
            headline = c.needs == 1 ? "Needs you" : "\(c.needs) need you"
            quip = "Paw up, your call"
            detail = status.needs.first?.title
            link = status.needs.first?.url
            if let first = status.needs.first, first.approve == true, let chat = first.chat {
                answering = chat
                ask = ask ?? "Waiting for your OK"
            }
        } else if c.running > 0 {
            mood = .working
            headline = "\(c.running) running"
            quip = c.running == 1 ? "On it" : "Juggling \(c.running) things"
            detail = status.running.first?.title
            link = status.running.first?.url
        } else if c.failed > 0 {
            let failed = status.done.first { $0.ok == false }
            mood = .failed
            headline = "\(c.failed) failed"
            quip = "Something tripped"
            detail = failed?.title
            link = failed?.url
        } else if c.done > 0 {
            mood = .done
            headline = "\(c.done) done"
            quip = "All wrapped up"
            detail = status.done.first?.title
            link = status.done.first?.url
        } else {
            mood = .quiet
            headline = "All quiet"
            quip = c.next > 0 ? "Napping till the next job" : "Napping. Nothing's running"
            detail = status.next.first.map { "Next: \($0.title)" }
            link = URL(string: "igni://")
        }
    }

    /// "2 running · 3 done", leaving out what is zero.
    var countsLine: String {
        var parts: [String] = []
        if counts.needs > 0, mood != .needsYou { parts.append("\(counts.needs) need you") }
        if counts.running > 0, mood != .working { parts.append("\(counts.running) running") }
        if counts.next > 0 { parts.append("\(counts.next) next") }
        let finished = counts.done - counts.failed
        if finished > 0, mood != .done { parts.append("\(finished) done") }
        if counts.failed > 0, mood != .failed { parts.append("\(counts.failed) failed") }
        return parts.isEmpty ? quip : parts.joined(separator: " · ")
    }

    /// The number a Lock Screen circle shows: what needs the person, else
    /// what is running; none when nothing is going on.
    var badgeCount: Int? {
        if mood == .stale || mood == .unknown { return nil }
        if counts.needs > 0 { return counts.needs }
        if counts.running > 0 { return counts.running }
        return nil
    }
}

extension IgniStatus {
    /// The widget gallery's picture, before the app has said anything.
    static var sample: IgniStatus {
        let now = Date().timeIntervalSince1970 * 1000
        let minute = 60_000.0
        return IgniStatus(
            at: now,
            connected: true,
            counts: Counts(needs: 1, running: 2, next: 1, done: 3, failed: 0),
            needs: [Item(kind: "chat", title: "Payments release", link: "igni://", since: now - 4 * minute, ask: "Tests pass. Merge to main?")],
            running: [
                Item(kind: "chat", title: "Nightly test sweep", link: "igni://", since: now - 23 * minute, steps: Steps(done: 3, total: 7, now: "Running the API tests")),
                Item(kind: "watcher", title: "npm run dev", link: "igni://", since: now - 61 * minute),
            ],
            next: [Item(kind: "job", title: "Weekly dependency check", link: "igni://", due: now + 95 * minute)],
            done: [
                Item(kind: "chat", title: "Fix the flaky login test", link: "igni://", at: now - 12 * minute, ok: true),
                Item(kind: "watcher", title: "pytest -x", link: "igni://", at: now - 30 * minute, ok: true),
                Item(kind: "job", title: "Changelog draft", link: "igni://", at: now - 55 * minute, ok: true),
            ],
            today: [true, true, false, true, true, true]
        )
    }
}
