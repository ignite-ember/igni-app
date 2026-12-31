import Capacitor
import Foundation

/// Dictation into the composer (`src/mobile/speech.ts`), recognised on the
/// phone. The engine is the Mac app's too: `clients/apple/Speech`. This
/// only carries it to the page, one dictation at a time.
@objc(IgniSpeechPlugin)
public class IgniSpeechPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "IgniSpeechPlugin"
    public let jsName = "IgniSpeech"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "languages", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise),
    ]

    @MainActor private var current: (id: Int, session: SpeechSession)?

    public override func load() {
        Task { @MainActor in Keyboards.watch() }
    }

    /// What can be dictated here (`SpeechLanguages.wire`). Their models are
    /// then fetched, so that dictating in one starts at once.
    @objc func languages(_ call: CAPPluginCall) {
        Task {
            let languages = await SpeechLanguages.here()
            call.resolve(languages.wire)
            if #available(iOS 26, *) { await SpeechModels.shared.fetch(languages.offered) }
        }
    }

    /// Start dictation `id` in `language`, or the keyboard's, ending the one before it. Its events come as
    /// `speech`, each with the id.
    @objc func start(_ call: CAPPluginCall) {
        guard let id = call.getInt("id") else {
            call.reject("start needs an id")
            return
        }
        let language = call.getString("language")
        Task { @MainActor in
            self.current?.session.cancel()
            let session = SpeechSession(language: language) { [weak self] event in
                var data = event.wire
                data["id"] = id
                self?.notifyListeners("speech", data: data)
            }
            self.current = (id, session)
            session.start()
            call.resolve()
        }
    }

    /// Finish dictation `id`: its last words still come.
    @objc func stop(_ call: CAPPluginCall) {
        end(call) { $0.stop() }
    }

    /// Drop dictation `id` at once.
    @objc func cancel(_ call: CAPPluginCall) {
        end(call) { $0.cancel() }
    }

    private func end(_ call: CAPPluginCall, _ how: @escaping @MainActor (SpeechSession) -> Void) {
        let id = call.getInt("id")
        Task { @MainActor in
            if let current = self.current, current.id == id { how(current.session) }
            call.resolve()
        }
    }
}
