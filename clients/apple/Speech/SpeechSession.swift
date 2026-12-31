import AVFoundation
import Foundation
import Speech

/// Dictation into igni's composer, for the iPhone, iPad and Mac apps.
///
/// The words are recognised on the device: neither recogniser here
/// (`Recogniser.swift`) can send audio anywhere, and the sound itself is
/// never written down. A language's model may have to be downloaded once,
/// by the system, from Apple.
///
/// iOS calls this from `IgniSpeechPlugin.swift`; the Mac app's Rust side
/// calls it through `SpeechC.swift`.
enum SpeechEvent: Equatable, Sendable {
    /// The language's model is being fetched; the microphone is still off.
    case preparing(language: String)
    /// The microphone is on.
    case listening(language: String)
    /// Everything heard since the start. Later words can change earlier ones.
    case text(String)
    /// How loud it is now, 0 to 1.
    case level(Float)
    /// Over, with the last `text` as the result. Nothing follows it.
    case ended
    /// Over, and why. Nothing follows it.
    case failed(SpeechFailure)

    /// As the page reads it (clients/web/src/lib/speech.ts).
    var wire: [String: Any] {
        switch self {
        case .preparing(let language): return ["kind": "preparing", "language": language]
        case .listening(let language): return ["kind": "listening", "language": language]
        case .text(let text): return ["kind": "text", "text": text]
        case .level(let level): return ["kind": "level", "level": Double(level)]
        case .ended: return ["kind": "ended"]
        case .failed(let why): return ["kind": "failed", "reason": why.rawValue]
        }
    }
}

enum SpeechFailure: String, Error, Sendable {
    case microphoneDenied = "microphone-denied"
    case speechDenied = "speech-denied"
    case noMicrophone = "no-microphone"
    /// None of the person's languages is recognised on this device.
    case unsupported
    /// The language's model could not be fetched.
    case modelUnavailable = "model-unavailable"
    case failed
}

/// One dictation, from the tap on the microphone to its last word.
@MainActor
final class SpeechSession {
    /// Listening stops by itself after this long without a word, so a
    /// microphone left on doesn't stay on.
    static let quietLimit: TimeInterval = 30

    /// How long the last words may take once the microphone is off: a
    /// recogniser that never answers leaves the words so far.
    static let finishLimit: TimeInterval = 3

    private enum Phase { case starting, listening, finishing, over }

    /// The person's choice, or nil to go by the keyboard.
    private let choice: String?
    private let send: (SpeechEvent) -> Void
    private var phase = Phase.starting
    private var recogniser: (any Recogniser)?
    private var microphone: Microphone?
    private var lastHeard = Date()
    private var watch: Task<Void, Never>?

    init(language choice: String?, send: @escaping (SpeechEvent) -> Void) {
        self.choice = choice
        self.send = send
    }

    func start() {
        Task { await run() }
    }

    /// The person is done: the microphone goes off now, and what was said
    /// up to here is finished before `ended`.
    func stop() {
        switch phase {
        case .starting: cancel()
        case .listening:
            phase = .finishing
            quieten()
            let limit = Task { [weak self] in
                try? await Task.sleep(nanoseconds: UInt64(Self.finishLimit * 1_000_000_000))
                if !Task.isCancelled { self?.cancel() }
            }
            Task {
                await recogniser?.finish()
                limit.cancel()
                end(.ended)
            }
        case .finishing, .over: break
        }
    }

    /// Over at once, whatever was still to come.
    func cancel() {
        guard phase != .over else { return }
        let gone = recogniser
        end(.ended)
        Task { await gone?.cancel() }
    }

    private func run() async {
        do {
            guard AVCaptureDevice.default(for: .audio) != nil else { throw SpeechFailure.noMicrophone }
            guard await AVCaptureDevice.requestAccess(for: .audio) else { throw SpeechFailure.microphoneDenied }
            guard let language = await SpeechLanguages.here().pick(choice),
                  let recogniser = await Recognisers.make(language) else { throw SpeechFailure.unsupported }
            guard phase == .starting else { return }
            self.recogniser = recogniser
            try await recogniser.prepare { [weak self] in
                Task { @MainActor in self?.sayPreparing(language) }
            }
            guard phase == .starting else { return }
            try await recogniser.start(
                heard: { [weak self] text in Task { @MainActor in self?.heard(text) } },
                failed: { [weak self] in Task { @MainActor in self?.end(.failed(.failed)) } }
            )
            guard phase == .starting else { return }
            let microphone = Microphone(
                sound: { recogniser.feed($0) },
                level: { [weak self] level in Task { @MainActor in self?.loud(level) } },
                lost: { [weak self] in Task { @MainActor in self?.stop() } }
            )
            self.microphone = microphone
            try await microphone.start()
            // Stopped meanwhile: `quieten` has turned it off again.
            guard phase == .starting else { return }
            phase = .listening
            send(.listening(language: language))
            watchForQuiet()
        } catch {
            let gone = recogniser
            end(.failed(error as? SpeechFailure ?? .failed))
            await gone?.cancel()
        }
    }

    private func sayPreparing(_ language: String) {
        if phase == .starting { send(.preparing(language: language)) }
    }

    private func heard(_ text: String) {
        guard phase == .listening || phase == .finishing else { return }
        lastHeard = Date()
        send(.text(text))
    }

    private func loud(_ level: Float) {
        if phase == .listening { send(.level(level)) }
    }

    private func watchForQuiet() {
        lastHeard = Date()
        watch = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                guard let self, self.phase == .listening else { return }
                if Date().timeIntervalSince(self.lastHeard) > Self.quietLimit { self.stop() }
            }
        }
    }

    private func quieten() {
        watch?.cancel()
        watch = nil
        microphone?.stop()
        microphone = nil
    }

    private func end(_ event: SpeechEvent) {
        guard phase != .over else { return }
        phase = .over
        quieten()
        recogniser = nil
        send(event)
    }
}
