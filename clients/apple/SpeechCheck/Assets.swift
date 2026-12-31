import Foundation
import Speech

enum SpeechAssets {
    /// The state of the English model on this Mac.
    static func status() async -> String {
        guard #available(macOS 26, *) else { return "old system" }
        var out: [String] = ["speech model available: \(SpeechTranscriber.isAvailable)"]
        if let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: "en-US")) {
            let model = SpeechTranscriber(locale: locale, preset: .progressiveTranscription)
            out.append("speech \(locale.identifier): \(await AssetInventory.status(forModules: [model]))")
        }
        if let locale = await DictationTranscriber.supportedLocale(equivalentTo: Locale(identifier: "en-US")) {
            let model = DictationTranscriber(locale: locale, preset: .progressiveLongDictation)
            out.append("dictation \(locale.identifier): \(await AssetInventory.status(forModules: [model]))")
        }
        out.append("preferred here: \(await Recognisers.pick() == nil ? "none" : "supported")")
        return out.joined(separator: "\n")
    }
}
