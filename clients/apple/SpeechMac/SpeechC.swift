import Foundation

// The speech engine for the Mac app's Rust side (clients/tauri/src-tauri/src/speech.rs):
// built into a static library by its build.rs. One dictation at a time in
// the whole app, as there is one microphone.

/// Told of each event as JSON; the text lives only for the call. Always
/// called on the main thread.
public typealias SpeechHeard = @convention(c) (UInt64, UnsafePointer<CChar>) -> Void

@MainActor private var current: (id: UInt64, session: SpeechSession)?

/// Whether igni can take dictation here. Blocks for a moment, so call it off the
/// main thread.
@_cdecl("igni_speech_available")
public func speechAvailable() -> Bool {
    let done = DispatchSemaphore(value: 0)
    let answer = Answer()
    Task.detached {
        answer.yes = await SpeechSession.available()
        done.signal()
    }
    done.wait()
    return answer.yes
}

private final class Answer: @unchecked Sendable {
    var yes = false
}

/// Start dictation `id`, ending the one before it.
@_cdecl("igni_speech_start")
public func speechStart(_ id: UInt64, _ heard: @escaping SpeechHeard) {
    Task { @MainActor in
        current?.session.cancel()
        let session = SpeechSession { event in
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
