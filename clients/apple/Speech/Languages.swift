import Foundation
import Speech
#if os(iOS)
import UIKit
#else
import Carbon
#endif

/// Which languages a person can dictate in here, and which one is meant.
/// Written as BCP 47, `uk-UA`, as the page keeps them.
struct SpeechLanguages: Sendable {
    /// The person's own that this device recognises: the system's
    /// languages in their order, then the keyboards'.
    let offered: [String]
    /// The one the keyboard says now, or else the first.
    let current: String?

    /// `keyboards` and `keyboard` are read on the main thread (`Keyboards`).
    static func find(keyboards: [String], keyboard: String?) async -> SpeechLanguages {
        var offered: [String] = []
        for language in Locale.preferredLanguages {
            guard let known = await Recognisers.supported(language), !offered.contains(known) else { continue }
            offered.append(known)
        }
        // An English keyboard is the English already there, whatever its region.
        for language in keyboards where match(language, in: offered) == nil {
            guard let known = await Recognisers.supported(language), !offered.contains(known) else { continue }
            offered.append(known)
        }
        let current = keyboard.flatMap { match($0, in: offered) } ?? offered.first
        return SpeechLanguages(offered: offered, current: current)
    }

    @MainActor static func here() async -> SpeechLanguages {
        await find(keyboards: Keyboards.enabled, keyboard: Keyboards.current)
    }

    /// The one to listen in: the person's choice, if it is still offered.
    func pick(_ choice: String?) -> String? {
        if let choice, offered.contains(choice) { return choice }
        return current
    }

    /// As the page reads it (clients/web/src/lib/speech.ts).
    var wire: [String: Any] {
        var out: [String: Any] = ["languages": offered]
        if let current { out["current"] = current }
        return out
    }

    /// The same language among `all`: to the letter, else in any region.
    static func match(_ language: String, in all: [String]) -> String? {
        if all.contains(language) { return language }
        let wanted = Locale.Language(identifier: language)
        return all.first {
            let one = Locale.Language(identifier: $0)
            return one.languageCode == wanted.languageCode && one.script == wanted.script
        }
    }
}

/// The languages of the person's keyboards.
@MainActor
enum Keyboards {
    #if os(iOS)
    /// iOS tells an app its keyboard only while it is up, so this is the
    /// last one that was.
    private static var last: String?

    static var current: String? { last }

    static var enabled: [String] {
        UITextInputMode.activeInputModes.compactMap(\.primaryLanguage).filter(isLanguage)
    }

    /// Note the keyboard each time it comes up or changes.
    static func watch() {
        for name in [UIResponder.keyboardDidShowNotification, UITextInputMode.currentInputModeDidChangeNotification] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated {
                    _ = UIApplication.shared.sendAction(#selector(UIResponder.igniNoteKeyboard), to: nil, from: nil, for: nil)
                }
            }
        }
    }

    fileprivate static func note(_ mode: UITextInputMode?) {
        if let language = mode?.primaryLanguage, isLanguage(language) { last = language }
    }

    private static func isLanguage(_ name: String) -> Bool { name != "emoji" && name != "dictation" }
    #else
    static var current: String? {
        languages(of: TISCopyCurrentKeyboardInputSource().takeRetainedValue()).first
    }

    static var enabled: [String] {
        let only = [
            kTISPropertyInputSourceCategory as String: kTISCategoryKeyboardInputSource as Any,
            kTISPropertyInputSourceIsSelectCapable as String: true,
        ] as CFDictionary
        let sources = TISCreateInputSourceList(only, false)?.takeRetainedValue() as? [TISInputSource] ?? []
        return sources.compactMap { languages(of: $0).first }
    }

    /// A layout names every language it can write, its own first.
    private static func languages(of source: TISInputSource) -> [String] {
        guard let list = TISGetInputSourceProperty(source, kTISPropertyInputSourceLanguages) else { return [] }
        return Unmanaged<CFArray>.fromOpaque(list).takeUnretainedValue() as? [String] ?? []
    }
    #endif
}

#if os(iOS)
extension UIResponder {
    /// Sent to whatever has the keyboard, which alone knows its language.
    @objc fileprivate func igniNoteKeyboard() { Keyboards.note(textInputMode) }
}
#endif
