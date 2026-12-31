import AVFoundation
import Foundation
import Speech

/// Sound in, words out, all on this device.
protocol Recogniser: AnyObject, Sendable {
    var locale: Locale { get }
    /// Get the language ready. `downloading` is called if its model has to
    /// be fetched first.
    func prepare(downloading: @escaping @Sendable () -> Void) async throws
    /// `heard` gets everything recognised so far, each time it changes.
    func start(heard: @escaping @Sendable (String) -> Void, failed: @escaping @Sendable () -> Void) async throws
    /// More sound, from the audio thread.
    func feed(_ buffer: AVAudioPCMBuffer)
    /// No more sound: returns once the last words are out.
    func finish() async
    func cancel() async
}

enum Recognisers {
    /// The recogniser for `language`, or nil if this device has none.
    static func make(_ language: String) async -> (any Recogniser)? {
        let locale = Locale(identifier: language)
        // The simulator's analyzer installs its models and then takes no
        // format of sound at all, so there the older recogniser listens.
        #if !targetEnvironment(simulator)
        if #available(iOS 26, macOS 26, *), let found = await AnalyzerRecogniser.make(for: locale) {
            return found
        }
        #endif
        #if os(iOS)
        return TaskRecogniser(locale: locale)
        #else
        return nil
        #endif
    }

    /// `language` as this device recognises it: a person's `uk-US`,
    /// Ukrainian in the United States, is `uk-UA`. Nil if it can't.
    static func supported(_ language: String) async -> String? {
        await make(language)?.locale.identifier(.bcp47)
    }
}

/// What has been heard: the words that are settled, and the ones that
/// may still change.
struct Transcript {
    private(set) var settled = ""
    private(set) var pending = ""

    var text: String {
        Self.join(settled, pending).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    mutating func hear(_ words: String, settled done: Bool) {
        if done {
            settled = Self.join(settled, words)
            pending = ""
        } else {
            pending = words
        }
    }

    /// Two stretches of speech, a space between them if neither brings
    /// one. Languages written without spaces get none.
    private static func join(_ a: String, _ b: String) -> String {
        guard let end = a.unicodeScalars.last, let start = b.unicodeScalars.first else { return a + b }
        let spaces = CharacterSet.whitespacesAndNewlines
        if spaces.contains(end) || spaces.contains(start) || unspaced(end) || unspaced(start) { return a + b }
        return a + " " + b
    }

    /// Chinese, Japanese, their punctuation, and Thai.
    private static func unspaced(_ c: Unicode.Scalar) -> Bool {
        (0x0E00...0x0E7F).contains(c.value) || (0x3000...0x30FF).contains(c.value)
            || (0x3400...0x9FFF).contains(c.value) || (0xFF00...0xFFEF).contains(c.value)
    }
}

/// iOS 26 and macOS 26: Apple's speech analyzer, which runs on the device
/// and nowhere else. Its better model where the device has it, else the
/// one behind the keyboard's dictation.
@available(iOS 26, macOS 26, *)
final class AnalyzerRecogniser: Recogniser, @unchecked Sendable {
    private enum Model {
        case speech(SpeechTranscriber)
        case dictation(DictationTranscriber)

        var module: any SpeechModule {
            switch self {
            case .speech(let m): return m
            case .dictation(let m): return m
            }
        }
    }

    let locale: Locale
    private let model: Model
    private let analyzer: SpeechAnalyzer
    private var reading: Task<Void, Never>?
    // Set before the first buffer, then used by the audio thread alone.
    private var format: AVAudioFormat?
    private var converter: AVAudioConverter?
    private let input: AsyncStream<AnalyzerInput>
    private let more: AsyncStream<AnalyzerInput>.Continuation

    static func make(for locale: Locale) async -> AnalyzerRecogniser? {
        if SpeechTranscriber.isAvailable, let known = await SpeechTranscriber.supportedLocale(equivalentTo: locale) {
            return AnalyzerRecogniser(known, .speech(SpeechTranscriber(locale: known, preset: .progressiveTranscription)))
        }
        if let known = await DictationTranscriber.supportedLocale(equivalentTo: locale) {
            return AnalyzerRecogniser(known, .dictation(DictationTranscriber(locale: known, preset: .progressiveLongDictation)))
        }
        return nil
    }

    private init(_ locale: Locale, _ model: Model) {
        self.locale = locale
        self.model = model
        analyzer = SpeechAnalyzer(modules: [model.module])
        (input, more) = AsyncStream.makeStream()
    }

    func prepare(downloading: @escaping @Sendable () -> Void) async throws {
        do {
            await makeRoom()
            if let request = try await AssetInventory.assetInstallationRequest(supporting: [model.module]) {
                downloading()
                try await request.downloadAndInstall()
            }
        } catch {
            throw SpeechFailure.modelUnavailable
        }
        format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [model.module])
        // Not the download's fault, so not said to be.
        guard format != nil else { throw SpeechFailure.failed }
        try await analyzer.prepareToAnalyze(in: format)
    }

    /// Fetch this language's model if this device lacks it, without giving
    /// up another's: false when it had to be left for its first use.
    func fetchAhead() async -> Bool {
        if await AssetInventory.status(forModules: [model.module]) == .installed { return true }
        let held = await AssetInventory.reservedLocales
        guard held.contains(locale) || held.count < AssetInventory.maximumReservedLocales else { return false }
        do {
            try await AssetInventory.assetInstallationRequest(supporting: [model.module])?.downloadAndInstall()
            return true
        } catch {
            return false
        }
    }

    /// The system lets an app hold so many languages' models; a new one
    /// takes the place of another.
    private func makeRoom() async {
        let held = await AssetInventory.reservedLocales
        if held.count < AssetInventory.maximumReservedLocales || held.contains(locale) { return }
        if let other = held.first { await AssetInventory.release(reservedLocale: other) }
    }

    func start(heard: @escaping @Sendable (String) -> Void, failed: @escaping @Sendable () -> Void) async throws {
        reading = Task { [model] in
            do {
                var said = Transcript()
                switch model {
                case .speech(let m):
                    for try await r in m.results {
                        said.hear(String(r.text.characters), settled: r.isFinal)
                        heard(said.text)
                    }
                case .dictation(let m):
                    for try await r in m.results {
                        said.hear(String(r.text.characters), settled: r.isFinal)
                        heard(said.text)
                    }
                }
            } catch is CancellationError {
            } catch {
                failed()
            }
        }
        try await analyzer.start(inputSequence: input)
    }

    func feed(_ buffer: AVAudioPCMBuffer) {
        if let converted = convert(buffer) { more.yield(AnalyzerInput(buffer: converted)) }
    }

    func finish() async {
        more.finish()
        try? await analyzer.finalizeAndFinishThroughEndOfInput()
        await reading?.value
    }

    func cancel() async {
        more.finish()
        reading?.cancel()
        await analyzer.cancelAndFinishNow()
    }

    /// The microphone's sound in the format the model takes.
    private func convert(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        guard let format else { return nil }
        if converter?.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: format)
            // No made-up samples at the start, which would shift the times.
            converter?.primeMethod = .none
        }
        guard let converter else { return nil }
        let room = AVAudioFrameCount((Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate).rounded(.up))
        guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: max(room, 1)) else { return nil }
        var given = false
        var error: NSError?
        let status = converter.convert(to: out, error: &error) { _, state in
            if given {
                state.pointee = .noDataNow
                return nil
            }
            given = true
            state.pointee = .haveData
            return buffer
        }
        return status == .error || out.frameLength == 0 ? nil : out
    }
}

#if os(iOS)
/// iOS 16 to 18: the older recogniser, held to the device. Left alone it
/// would send the sound to Apple, so a language it can't do on the device
/// counts as one it can't do.
final class TaskRecogniser: Recogniser, @unchecked Sendable {
    var locale: Locale { recogniser.locale }
    private let recogniser: SFSpeechRecognizer
    private let request = SFSpeechAudioBufferRecognitionRequest()
    private var task: SFSpeechRecognitionTask?
    private let done: AsyncStream<Void>
    private let over: AsyncStream<Void>.Continuation
    private var finishing = false

    init?(locale: Locale) {
        // It takes a region it knows, or none: Ukrainian in the United
        // States is Ukrainian in its own.
        let likely = Locale.Language(identifier: Locale.Language(identifier: locale.identifier).languageCode?.identifier ?? "")
        let home = Locale(identifier: likely.maximalIdentifier)
        guard let recogniser = SFSpeechRecognizer(locale: locale) ?? SFSpeechRecognizer(locale: home), recogniser.supportsOnDeviceRecognition else { return nil }
        self.recogniser = recogniser
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        request.taskHint = .dictation
        (done, over) = AsyncStream.makeStream()
    }

    func prepare(downloading: @escaping @Sendable () -> Void) async throws {
        let answer = await withCheckedContinuation { go in
            SFSpeechRecognizer.requestAuthorization { go.resume(returning: $0) }
        }
        guard answer == .authorized else { throw SpeechFailure.speechDenied }
    }

    func start(heard: @escaping @Sendable (String) -> Void, failed: @escaping @Sendable () -> Void) async throws {
        var said = Transcript()
        task = recogniser.recognitionTask(with: request) { [weak self] result, error in
            if let result {
                // After a pause this recogniser starts its text over, and
                // says so by giving the stretch before it its metadata.
                said.hear(
                    result.bestTranscription.formattedString,
                    settled: result.isFinal || result.speechRecognitionMetadata != nil
                )
                heard(said.text)
            }
            if error != nil || result?.isFinal == true {
                // Finishing without a word is an error here, not a failure.
                if error != nil, self?.finishing == false { failed() }
                self?.over.finish()
            }
        }
    }

    func feed(_ buffer: AVAudioPCMBuffer) { request.append(buffer) }

    func finish() async {
        finishing = true
        request.endAudio()
        // It has been known never to answer: the words so far stand.
        let limit = Task { [over] in
            try? await Task.sleep(nanoseconds: 3_000_000_000)
            over.finish()
        }
        for await _ in done {}
        limit.cancel()
        task?.cancel()
    }

    func cancel() async {
        finishing = true
        task?.cancel()
        over.finish()
    }
}
#endif
