import Capacitor
import Foundation
import QuickLook
import UIKit

/// Quick Look for igni's Files (`src/mobile/quickLook.ts`): what the web
/// view cannot show (a PDF, an Office or iWork file, an iPhone photo, a
/// video or a recording) opens in iOS's own viewer, as the Files app
/// opens it, with its pages, zoom, playback and Share.
///
/// The page hands over the file's bytes, read from the project; they are
/// written to a folder of their own under the app's temporary directory,
/// shown, and deleted when the viewer closes. `preview` answers then, so
/// the page knows the person is back.
@objc(IgniQuickLookPlugin)
public class IgniQuickLookPlugin: CAPPlugin, CAPBridgedPlugin, QLPreviewControllerDataSource, QLPreviewControllerDelegate {
    public let identifier = "IgniQuickLookPlugin"
    public let jsName = "IgniQuickLook"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "preview", returnType: CAPPluginReturnPromise),
    ]

    /// As much as `read_file_bytes` sends (igni-core's cap), base64 and all.
    static let maxBytes = 10 * 1024 * 1024

    private var shown: URL?
    private var folder: URL?
    private var waiting: CAPPluginCall?

    @objc func preview(_ call: CAPPluginCall) {
        guard let raw = call.getString("name"), let data = call.getString("data") else {
            call.reject("preview needs a name and the file's data")
            return
        }
        // Only a file name: the path stays the project's.
        let name = (raw as NSString).lastPathComponent
        guard !name.isEmpty, name != ".", name != ".." else {
            call.reject("preview needs a file name")
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            guard let bytes = Data(base64Encoded: data), bytes.count <= Self.maxBytes else {
                call.reject("the file's data could not be read")
                return
            }
            let folder = FileManager.default.temporaryDirectory
                .appendingPathComponent("igni-quicklook", isDirectory: true)
                .appendingPathComponent(UUID().uuidString, isDirectory: true)
            let file = folder.appendingPathComponent(name)
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                try bytes.write(to: file, options: [.atomic, .completeFileProtection])
            } catch {
                call.reject("the file could not be written for Quick Look")
                return
            }
            DispatchQueue.main.async {
                guard let host = self.bridge?.viewController, host.presentedViewController == nil else {
                    try? FileManager.default.removeItem(at: folder)
                    call.reject("Quick Look is already open")
                    return
                }
                self.finish()
                self.shown = file
                self.folder = folder
                self.waiting = call
                let viewer = QLPreviewController()
                viewer.dataSource = self
                viewer.delegate = self
                host.present(viewer, animated: true)
            }
        }
    }

    /// The viewer closed: its file goes, and the page hears back.
    private func finish() {
        if let folder { try? FileManager.default.removeItem(at: folder) }
        folder = nil
        shown = nil
        waiting?.resolve()
        waiting = nil
    }

    public func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
        shown == nil ? 0 : 1
    }

    public func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        (shown ?? URL(fileURLWithPath: "/dev/null")) as NSURL
    }

    public func previewControllerDidDismiss(_ controller: QLPreviewController) {
        finish()
    }
}
