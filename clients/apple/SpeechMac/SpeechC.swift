import Foundation

// The speech engine for the Mac app's Rust side (clients/tauri/src-tauri/src/speech.rs):
// built into a static library by its build.rs. One dictation at a time in
// the whole app, as there is one microphone.

/// Told of each event as JSON; the text lives only for the call. Always
/// called on the main thread.
public typealias SpeechHeard = @convention(c) (UInt64, UnsafePointer<CChar>) -> Void

@MainActor private var current: (id: UInt64, session: SpeechSession)?

/// The languages to dictate in here, as JSON (`SpeechLanguages.wire`), for
/// `igni_speech_free`. Blocks for a moment, so call it off the main thread.
@_cdecl("igni_speech_languages")
public func speechLanguages() -> UnsafeMutablePointer<CChar>? {
    let answer = Answer()
    let read = DispatchSemaphore(value: 0)
    DispatchQueue.main.async {
        let (enabled, current) = MainActor.assumeIsolated { (Keyboards.enabled, Keyboards.current) }
        answer.lock.withLock { answer.keyboards = (enabled, current) }
        read.signal()
    }
    // A main thread that is busy, or a program without one that runs (the
    // Rust tests): the system's languages still stand.
    _ = read.wait(timeout: .now() + 1)
    let (enabled, current) = answer.lock.withLock { answer.keyboards }
    let done = DispatchSemaphore(value: 0)
    Task.detached {
        let found = await SpeechLanguages.find(keyboards: enabled, keyboard: current)
        answer.lock.withLock { answer.json = try? JSONSerialization.data(withJSONObject: found.wire) }
        done.signal()
    }
    done.wait()
    return answer.lock.withLock { answer.json }.flatMap { String(data: $0, encoding: .utf8) }.flatMap { strdup($0) }
}

/// Fetch the models of `languages`, a JSON list, in the background.
@_cdecl("igni_speech_fetch")
public func speechFetch(_ languages: UnsafePointer<CChar>) {
    guard let list = try? JSONDecoder().decode([String].self, from: Data(String(cString: languages).utf8)) else { return }
    Task.detached(priority: .utility) { await SpeechModels.shared.fetch(list) }
}

@_cdecl("igni_speech_free")
public func speechFree(_ text: UnsafeMutablePointer<CChar>?) { free(text) }

private final class Answer: @unchecked Sendable {
    let lock = NSLock()
    var keyboards: ([String], String?) = ([], nil)
    var json: Data?
}

/// Start dictation `id` in `language`, or the keyboard's if null, ending
/// the one before it.
@_cdecl("igni_speech_start")
public func speechStart(_ id: UInt64, _ language: UnsafePointer<CChar>?, _ heard: @escaping SpeechHeard) {
    let language = language.map { String(cString: $0) }
    Task { @MainActor in
        current?.session.cancel()
        let session = SpeechSession(language: language) { event in
            guard let json = try? JSONSerialization.data(withJSONObject: event.wire),
                  let text = String(data: json, encoding: .utf8) else { return }
            text.withCString { heard(id, $0) }
        }
        current = (id, session)
        session.start()
    }
}

/// Finish dictation `id`: its last words still come.
@_cdecl("igni_speech_stop")
public func speechStop(_ id: UInt64) {
    Task { @MainActor in
        if current?.id == id { current?.session.stop() }
    }
}

/// Drop dictation `id` at once.
@_cdecl("igni_speech_cancel")
public func speechCancel(_ id: UInt64) {
    Task { @MainActor in
        if current?.id == id { current?.session.cancel() }
    }
}
