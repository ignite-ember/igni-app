import AuthenticationServices
import Capacitor
import DeviceCheck
import Foundation
import Security
import UIKit

/// igni mobile's sign-in (`src/mobile/session.ts`, APP-4).
///
/// `authenticate` opens igni server's sign-in in
/// `ASWebAuthenticationSession`, Apple's sign-in sheet: Safari's own
/// browser, with the company's single sign-on and passkeys, which the app
/// cannot read into. The sheet hands back only a URL on the app's scheme
/// (`sh.igni.mobile:`), and only to the app that opened it, so no other app
/// can catch the code; the scheme need not be registered in Info.plist.
///
/// `attest` asks App Attest to vouch that this is igni's own app, over a
/// digest the page makes from the sign-in's code and challenge: igni server
/// wants it before it trades the code. Its key is this sign-in's alone; the
/// phone's registration (`IgniKeysPlugin`) makes another. App Attest isn't
/// in the simulator, which answers "none".
///
/// `read`, `keep` and `forget` hold the session in the Keychain, for this
/// device only and after its first unlock, so it survives a restart and
/// never goes to a backup or another phone. iOS keeps Keychain items when
/// an app is deleted, so the first read after an install forgets any left
/// from before. The item sits in the Keychain group igni shares with its
/// notification service, which reads it to word an ask's push (APP-12).
@objc(IgniSignInPlugin)
public class IgniSignInPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "IgniSignInPlugin"
    public let jsName = "IgniSignIn"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "authenticate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "attest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keep", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forget", returnType: CAPPluginReturnPromise),
    ]

    private static let service = "sh.igni.mobile.session"
    private static let account = "session"
    private static let installedKey = "igni.signIn.installed"

    private var sheet: ASWebAuthenticationSession?

    // MARK: Sign-in sheet

    @objc func authenticate(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), let url = URL(string: raw), Self.allowed(url) else {
            call.reject("Sign-in needs an https address", "refused")
            return
        }
        guard let scheme = call.getString("callbackScheme"), !scheme.isEmpty else {
            call.reject("Sign-in needs the app's scheme", "refused")
            return
        }
        DispatchQueue.main.async {
            guard self.sheet == nil else {
                call.reject("A sign-in is already open", "busy")
                return
            }
            let finish: ASWebAuthenticationSession.CompletionHandler = { [weak self] callback, error in
                self?.sheet = nil
                if let callback {
                    call.resolve(["url": callback.absoluteString])
                } else if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
                    call.reject("Sign-in was closed", "cancelled")
                } else {
                    call.reject(error?.localizedDescription ?? "Sign-in didn't finish", "failed")
                }
            }
            let sheet: ASWebAuthenticationSession
            if #available(iOS 17.4, *) {
                sheet = ASWebAuthenticationSession(url: url, callback: .customScheme(scheme), completionHandler: finish)
            } else {
                sheet = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme, completionHandler: finish)
            }
            sheet.presentationContextProvider = self
            // Signed in to the company already in Safari: no second password.
            sheet.prefersEphemeralWebBrowserSession = false
            self.sheet = sheet
            if !sheet.start() {
                self.sheet = nil
                call.reject("The sign-in sheet didn't open", "failed")
            }
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        bridge?.webView?.window ?? ASPresentationAnchor()
    }

    // MARK: igni's own app

    @objc func attest(_ call: CAPPluginCall) {
        let service = DCAppAttestService.shared
        guard service.isSupported else {
            call.resolve(["format": "none", "why": "unsupported"])
            return
        }
        guard let digest = Data(base64url: call.getString("digest") ?? ""), digest.count == 32 else {
            call.reject("A digest is 32 bytes", "failed")
            return
        }
        service.generateKey { keyId, error in
            guard let keyId else {
                call.resolve(["format": "none", "why": IgniKeysPlugin.attestWhy(error)])
                return
            }
            service.attestKey(keyId, clientDataHash: digest) { object, error in
                guard let object else {
                    call.resolve(["format": "none", "why": IgniKeysPlugin.attestWhy(error)])
                    return
                }
                call.resolve(["format": "apple-app-attest", "keyId": keyId, "object": object.base64url])
            }
        }
    }

    /// https, or a lab server on this Mac in a development build.
    private static func allowed(_ url: URL) -> Bool {
        if url.scheme == "https" { return true }
        #if DEBUG
        return url.scheme == "http" && ["localhost", "127.0.0.1"].contains(url.host ?? "")
        #else
        return false
        #endif
    }

    // MARK: Keychain

    private static var item: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    /// The Keychain group igni shares with its notification service
    /// (`IgniNotifications`), which reads the session to word an ask's push
    /// (APP-12). Info.plist's `IgniKeychainGroup` spells it with the team's
    /// prefix; nil where the build has none.
    private static let sharedGroup: String? = {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "IgniKeychainGroup") as? String,
              !group.isEmpty, !group.contains("$(")
        else { return nil }
        return group
    }()

    /// Keeps the session in the shared group, or in the app's own where the
    /// build lacks the group's entitlement.
    private static func store(_ data: Data) -> OSStatus {
        SecItemDelete(item as CFDictionary)
        var add = item
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        if let sharedGroup { add[kSecAttrAccessGroup as String] = sharedGroup }
        var status = SecItemAdd(add as CFDictionary, nil)
        if status == errSecMissingEntitlement, add.removeValue(forKey: kSecAttrAccessGroup as String) != nil {
            status = SecItemAdd(add as CFDictionary, nil)
        }
        return status
    }

    @objc func read(_ call: CAPPluginCall) {
        let defaults = UserDefaults.standard
        if !defaults.bool(forKey: Self.installedKey) {
            SecItemDelete(Self.item as CFDictionary)
            defaults.set(true, forKey: Self.installedKey)
            call.resolve([:])
            return
        }
        var query = Self.item
        query[kSecReturnData as String] = true
        query[kSecReturnAttributes as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var found: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &found)
        if status == errSecItemNotFound {
            call.resolve([:])
            return
        }
        guard status == errSecSuccess,
              let attributes = found as? [String: Any],
              let data = attributes[kSecValueData as String] as? Data,
              let text = String(data: data, encoding: .utf8)
        else {
            call.reject("The Keychain didn't answer (\(status))", "keychain")
            return
        }
        // A session kept before the notification service came moves into
        // the group it can read.
        if let group = Self.sharedGroup, attributes[kSecAttrAccessGroup as String] as? String != group {
            _ = Self.store(data)
        }
        call.resolve(["session": text])
    }

    @objc func keep(_ call: CAPPluginCall) {
        guard let text = call.getString("session"), let data = text.data(using: .utf8) else {
            call.reject("Nothing to keep", "refused")
            return
        }
        let status = Self.store(data)
        UserDefaults.standard.set(true, forKey: Self.installedKey)
        if status == errSecSuccess {
            call.resolve()
        } else {
            call.reject("The Keychain didn't keep the sign-in (\(status))", "keychain")
        }
    }

    @objc func forget(_ call: CAPPluginCall) {
        let status = SecItemDelete(Self.item as CFDictionary)
        if status == errSecSuccess || status == errSecItemNotFound {
            call.resolve()
        } else {
            call.reject("The Keychain didn't forget the sign-in (\(status))", "keychain")
        }
    }
}
