import Foundation
import Network

/// The models of every language the person has set up on this device, fetched
/// before they are needed, so the first dictation in each starts at once.
/// Apple's, from Apple, kept by the system and shared with other apps.
@available(iOS 26, macOS 26, *)
actor SpeechModels {
    static let shared = SpeechModels()

    private var fetching = false

    /// One at a time, in the person's order, as many as the system lets an
    /// app hold. What fails (no network) is tried again the next time the
    /// languages are read, or by the first dictation in it.
    func fetch(_ languages: [String]) async {
        guard !fetching else { return }
        fetching = true
        defer { fetching = false }
        for language in languages {
            guard let recogniser = await AnalyzerRecogniser.make(for: Locale(identifier: language)) else { continue }
            guard await Self.freeNetwork() else { return }
            _ = await recogniser.fetchAhead()
        }
    }

    /// Not over mobile data, a hotspot or in Low Data Mode: nobody asked for
    /// this download, so it waits for a network where it costs nothing.
    private static func freeNetwork() async -> Bool {
        let monitor = NWPathMonitor()
        let paths = AsyncStream<NWPath> { more in
            monitor.pathUpdateHandler = { more.yield($0) }
            monitor.start(queue: .global(qos: .utility))
        }
        defer { monitor.cancel() }
        for await path in paths {
            return path.status == .satisfied && !path.isExpensive && !path.isConstrained
        }
        return false
    }
}
