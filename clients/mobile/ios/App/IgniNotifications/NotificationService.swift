import Foundation
import Security
import UserNotifications

/// igni's notification service (APP-12): words an ask's push before iOS
/// shows it.
///
/// The push carries only the organisation and the ask's slug, so the relay
/// (SRV-9) and Apple never see what an agent wants to do. Here, on the
/// phone, the service reads igni's sign-in from the Keychain group it shares
/// with the app (`IgniSignInPlugin`), finds DocChain in igni server's
/// extensions, trades the sign-in for a DocChain token and reads the ask's
/// fields, as `src/mobile/approvals.ts` does. The notification then names
/// the tool ("Allow run_shell?") over the ask's summary.
///
/// - A tier 2 ask gets `igni.ask.strong`, with Reject only: allowing it
///   needs Face ID, in igni.
/// - An ask in the chat whose Live Activity waits on an approval comes in
///   quietly and without actions: the card already offers them.
///   (`IgniWidgetsPlugin` notes that chat in the app group.)
/// - Whatever goes wrong (signed out, another organisation, offline, too
///   slow), the push shows as it came.
final class NotificationService: UNNotificationServiceExtension {
    private let lock = NSLock()
    private var handler: ((UNNotificationContent) -> Void)?
    private var pushed: UNNotificationContent?
    private var work: Task<Void, Never>?

    override func didReceive(
        _ request: UNNotificationRequest,
        withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
    ) {
        lock.lock()
        handler = contentHandler
        pushed = request.content
        lock.unlock()
        guard let ref = AskRef(request.content.userInfo) else {
            finish(nil)
            return
        }
        work = Task {
            let ask = await Lookup.ask(ref)
            self.finish(ask.map { Wording.content(request.content, for: $0, covered: LiveRun.covers($0.chatId)) })
        }
    }

    override func serviceExtensionTimeWillExpire() {
        work?.cancel()
        finish(nil)
    }

    /// Hands iOS the worded notification, or the push as it came: once.
    private func finish(_ content: UNNotificationContent?) {
        lock.lock()
        let deliver = handler
        handler = nil
        let fallback = pushed
        lock.unlock()
        deliver?(content ?? fallback ?? UNNotificationContent())
    }
}

/// What the push names: `"igni": {"org", "slug"}`.
struct AskRef {
    let org: String
    let slug: String

    init?(_ info: [AnyHashable: Any]) {
        guard let igni = info["igni"] as? [String: Any],
              let slug = igni["slug"] as? String, !slug.isEmpty
        else { return nil }
        self.slug = slug
        org = igni["org"] as? String ?? ""
    }
}

/// As much of an `agent_action` document's head as the notification shows.
struct Ask {
    let tool: String
    let summary: String
    let tier: Int
    let chatId: String
}

/// igni's sign-in, as `IgniSignInPlugin` keeps it (`src/mobile/signIn.ts`).
struct Session {
    let server: String
    let token: String
    /// Epoch milliseconds.
    let expiresAt: Double
    /// The organisation's id, which the push names, from the token's own
    /// `org` claim: the session's `org` is its display name, for Settings.
    var org: String { Self.claim("org", of: token) }

    static func claim(_ name: String, of token: String) -> String {
        let parts = token.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3 else { return "" }
        var text = parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        text += String(repeating: "=", count: (4 - text.count % 4) % 4)
        guard let data = Data(base64Encoded: text),
              let claims = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return "" }
        return claims[name] as? String ?? ""
    }

    static func read() -> Session? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "sh.igni.mobile.session",
            kSecAttrAccount as String: "session",
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var found: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess,
              let data = found as? Data,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let server = json["server"] as? String,
              let token = json["token"] as? String, !token.isEmpty
        else { return nil }
        return Session(
            server: server,
            token: token,
            expiresAt: (json["expiresAt"] as? NSNumber)?.doubleValue ?? 0
        )
    }
}

/// The three calls the app makes for an ask: DocChain's address, a token for
/// it, and the ask's fields.
enum Lookup {
    static let docChainExtension = "igni.docchain"
    static let askType = "agent_action"
    static let tokenExchange = "urn:ietf:params:oauth:grant-type:token-exchange"
    static let accessToken = "urn:ietf:params:oauth:token-type:access_token"
    /// Each call gets this long; iOS gives the whole service about 30 s.
    static let wait: TimeInterval = 8
    /// An ask's fields are a few kilobytes; anything bigger is a mistake.
    static let maxBytes = 256 * 1024

    static func ask(_ ref: AskRef, signedIn: Session? = Session.read()) async -> Ask? {
        guard let s = signedIn,
              s.expiresAt > Date().timeIntervalSince1970 * 1000,
              ref.org.isEmpty || s.org.isEmpty || ref.org == s.org,
              let server = address(s.server)
        else { return nil }
        do {
            let listed = try await call("GET", "\(server)/v1/extensions", bearer: s.token)
            let extensions = listed["extensions"] as? [[String: Any]] ?? []
            guard let raw = extensions.first(where: { $0["extension_id"] as? String == docChainExtension })?["service_url"] as? String,
                  let docChain = address(raw)
            else { return nil }
            let traded = try await call("POST", "\(server)/v1/oauth/token", form: [
                "grant_type": tokenExchange,
                "subject_token": s.token,
                "subject_token_type": accessToken,
                "audience": docChain,
            ])
            guard let token = traded["access_token"] as? String, !token.isEmpty else { return nil }
            let typed = try await call("GET", "\(docChain)/v1/docchain/shared/\(escape(ref.slug))/fields", bearer: token)
            return askOf(typed)
        } catch {
            return nil
        }
    }

    /// `askOf` in `src/mobile/approvals.ts`, for the fields shown.
    static func askOf(_ typed: [String: Any]) -> Ask? {
        // `type` is DocChain's whole DocumentType; its name is in its definition.
        let type = (typed["type"] as? [String: Any])?["definition"] as? [String: Any]
        guard type?["name"] as? String == askType else { return nil }
        let fields = typed["fields"] as? [[String: Any]] ?? []
        func value(_ name: String) -> Any? {
            fields.first { ($0["field"] as? [String: Any])?["name"] as? String == name && ($0["missing"] as? Bool) != true }?["value"]
        }
        func text(_ name: String) -> String {
            switch value(name) {
            case let s as String: return s.trimmingCharacters(in: .whitespacesAndNewlines)
            case let n as NSNumber: return n.stringValue
            default: return ""
            }
        }
        let tier = Int(text("tier")) ?? 0
        let tool = text("tool")
        return Ask(
            tool: tool.isEmpty ? "a tool" : tool,
            summary: text("summary"),
            // An ask that doesn't say its tier is treated as needing the strong key.
            tier: tier > 0 ? tier : 2,
            chatId: text("chat_id")
        )
    }

    /// An origin to call: https, or in a debug build a server on this Mac.
    static func address(_ raw: String) -> String? {
        let trimmed = raw.replacingOccurrences(of: "/+$", with: "", options: .regularExpression)
        guard let url = URL(string: trimmed), let scheme = url.scheme?.lowercased(), url.host != nil else { return nil }
        if scheme == "https" { return trimmed }
        #if DEBUG
        if scheme == "http", ["127.0.0.1", "localhost", "::1"].contains(url.host?.lowercased() ?? "") { return trimmed }
        #endif
        return nil
    }

    static func escape(_ part: String) -> String {
        part.addingPercentEncoding(withAllowedCharacters: unreserved) ?? part
    }

    private static let unreserved = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = wait
        config.timeoutIntervalForResource = wait
        config.waitsForConnectivity = false
        return URLSession(configuration: config)
    }()

    private struct Refused: Error {}

    private static func call(
        _ method: String, _ target: String, bearer: String? = nil, form: [String: String]? = nil
    ) async throws -> [String: Any] {
        guard let url = URL(string: target) else { throw Refused() }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let bearer { request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization") }
        if let form {
            request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
            request.httpBody = Data(form.map { "\(escape($0.key))=\(escape($0.value))" }.joined(separator: "&").utf8)
        }
        let (data, response) = try await session.data(for: request)
        guard let status = (response as? HTTPURLResponse)?.statusCode, (200...299).contains(status),
              data.count <= maxBytes,
              let body = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { throw Refused() }
        return body
    }
}

/// Whether igni's Live Activity waits on an approval in a chat
/// (`RunActivities` in `IgniWidgetsPlugin.swift` keeps this up to date).
enum LiveRun {
    static let appGroup = Bundle.main.object(forInfoDictionaryKey: "IgniAppGroup") as? String ?? ""
    static let key = "igni.waitingChat.v1"

    static func covers(_ chat: String) -> Bool {
        guard !chat.isEmpty,
              let waiting = UserDefaults(suiteName: appGroup)?.dictionary(forKey: key),
              waiting["chat"] as? String == chat,
              let until = (waiting["until"] as? NSNumber)?.doubleValue
        else { return false }
        return until > Date().timeIntervalSince1970
    }
}

/// The notification, as the ask's page in igni words it.
enum Wording {
    static let strongCategory = "igni.ask.strong"
    static let noteCategory = "igni.note"

    static func content(_ pushed: UNNotificationContent, for ask: Ask, covered: Bool) -> UNNotificationContent {
        let content = (pushed.mutableCopy() as? UNMutableNotificationContent) ?? UNMutableNotificationContent()
        content.title = "Allow \(clip(ask.tool, 60))?"
        var lines: [String] = []
        if !ask.summary.isEmpty { lines.append(clip(ask.summary, 240)) }
        if ask.tier > 1 { lines.append("Allowing it needs Face ID.") }
        if !lines.isEmpty { content.body = lines.joined(separator: "\n") }
        if covered {
            content.categoryIdentifier = noteCategory
            content.sound = nil
            content.interruptionLevel = .passive
        } else if ask.tier > 1 {
            content.categoryIdentifier = strongCategory
        }
        return content
    }

    static func clip(_ text: String, _ most: Int) -> String {
        text.count <= most ? text : String(text.prefix(most - 1)) + "…"
    }
}
