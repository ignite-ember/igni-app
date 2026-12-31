import AVFoundation
import Foundation

/// The microphone, as buffers of sound and how loud each is.
///
/// The system takes its time turning one on and off (0.2 s on an iPhone),
/// so that happens on a queue of its own: on the main thread the app would
/// stand still for it. One queue for all, so that a microphone is off
/// before the next one goes on.
final class Microphone: @unchecked Sendable {
    private static let queue = DispatchQueue(label: "sh.igni.microphone", qos: .userInitiated)

    // Used on the queue alone, from here to `observers`.
    private let engine = AVAudioEngine()
    private let sound: @Sendable (AVAudioPCMBuffer) -> Void
    private let level: @Sendable (Float) -> Void
    /// The microphone was taken away: unplugged, or a call came in.
    private let lost: @Sendable () -> Void
    private var observers: [NSObjectProtocol] = []

    init(
        sound: @escaping @Sendable (AVAudioPCMBuffer) -> Void,
        level: @escaping @Sendable (Float) -> Void,
        lost: @escaping @Sendable () -> Void
    ) {
        self.sound = sound
        self.level = level
        self.lost = lost
    }

    func start() async throws {
        try await withCheckedThrowingContinuation { (go: CheckedContinuation<Void, Error>) in
            Self.queue.async { go.resume(with: Result { try self.turnOn() }) }
        }
    }

    func stop() {
        Self.queue.async { self.turnOff() }
    }

    private func turnOn() throws {
        #if os(iOS)
        let audio = AVAudioSession.sharedInstance()
        try audio.setCategory(.record, mode: .measurement, options: .duckOthers)
        try audio.setActive(true)
        #endif
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        // What a Mac without an input device answers; a tap on it throws an
        // Objective-C exception Swift can't catch.
        guard format.sampleRate > 0, format.channelCount > 0 else { throw SpeechFailure.noMicrophone }
        input.installTap(onBus: 0, bufferSize: 1024, format: format, block: Self.tap(sound, level))
        engine.prepare()
        try engine.start()
        observe()
    }

    private func turnOff() {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers = []
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        #if os(iOS)
        // What was playing before goes back to its volume.
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        #endif
    }

    /// Runs on the audio thread.
    private static func tap(
        _ sound: @escaping @Sendable (AVAudioPCMBuffer) -> Void,
        _ level: @escaping @Sendable (Float) -> Void
    ) -> AVAudioNodeTapBlock {
        { buffer, _ in
            sound(buffer)
            level(loudness(of: buffer))
        }
    }

    /// The buffer's loudness from 0 (a quiet room) to 1 (speaking up).
    static func loudness(of buffer: AVAudioPCMBuffer) -> Float {
        guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
        var sum: Float = 0
        for i in stride(from: 0, to: Int(buffer.frameLength) * buffer.stride, by: buffer.stride) {
            sum += samples[i] * samples[i]
        }
        let rms = (sum / Float(buffer.frameLength)).squareRoot()
        let decibels = 20 * log10(max(rms, 0.000_01))
        return min(1, max(0, (decibels + 50) / 40))
    }

    private func observe() {
        let centre = NotificationCenter.default
        let lost = lost
        let engine = engine
        observers.append(centre.addObserver(
            forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
        ) { _ in
            // Also said of changes the engine runs on through.
            if !engine.isRunning { lost() }
        })
        #if os(iOS)
        observers.append(centre.addObserver(
            forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
        ) { _ in lost() })
        // Behind another app, igni does not listen.
        observers.append(centre.addObserver(
            forName: Notification.Name("UIApplicationDidEnterBackgroundNotification"), object: nil, queue: .main
        ) { _ in lost() })
        #endif
    }
}
