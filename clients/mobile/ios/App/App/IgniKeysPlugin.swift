import Capacitor
import CryptoKit
import DeviceCheck
import Foundation
import LocalAuthentication
import Security
import UIKit

/// igni mobile's signing keys (src/mobile/device.ts): two P-256 keys made in
/// the Secure Enclave, which never leave it.
///
/// - The quick key signs without asking, from the phone's first unlock on,
///   so a notification's action can use it on a locked phone (APP-12).
/// - The strong key asks for Face ID or Touch ID each time it signs, and
///   stops working when the enrolled faces or fingers change
///   (`.biometryCurrentSet`). The enrolment's state is kept as the keys are
///   made, so `status` can tell the page before an approval fails.
///
/// `attest` asks App Attest to vouch for igni, with a client data hash the
/// page makes from igni server's challenge and both keys, which binds them
/// to this genuine copy of igni. App Attest isn't in the simulator, which
/// answers "none".
@objc(IgniKeysPlugin)
public class IgniKeysPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "IgniKeysPlugin"
    public let jsName = "IgniKeys"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "create", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "attest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sign", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forget", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ask", returnType: CAPPluginReturnPromise),
    ]

    #if targetEnvironment(simulator)
    /// The simulator's Secure Enclave can't tie a key to Face ID
    /// (LocalAuthentication -1020), so there the strong key is a plain Secure
    /// Enclave key and `sign` asks for Face ID itself first. Never on a phone.
    static let strongFlags: SecAccessControlCreateFlags = [.privateKeyUsage]
    static let asksItself = true
    #else
    static let strongFlags: SecAccessControlCreateFlags = [.privateKeyUsage, .biometryCurrentSet]
    static let asksItself = false
    #endif

    static let quickTag = "sh.igni.mobile.device.quick"
    static let strongTag = "sh.igni.mobile.device.strong"
    static let enrolmentKey = "igni.device.biometryState"
    static let attestKeyIdKey = "igni.device.appAttestKeyId"

    @objc func status(_ call: CAPPluginCall) {
        let quick = Self.key(Self.quickTag) != nil
        let strong = Self.key(Self.strongTag) != nil
        let keys: String
        if !quick && !strong {
            keys = "none"
        } else if quick && strong && Self.enrolment() == UserDefaults.standard.data(forKey: Self.enrolmentKey) {
            keys = "ready"
        } else {
            keys = "invalid"
        }
        call.resolve([
            "keys": keys,
            "biometrics": LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil),
            "hardware": SecureEnclave.isAvailable,
            "name": UIDevice.current.model,
        ])
    }

    @objc func create(_ call: CAPPluginCall) {
        guard SecureEnclave.isAvailable else {
            call.reject("This phone has no Secure Enclave.", "unavailable")
            return
        }
        guard LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else {
            call.reject("Face ID or Touch ID isn't set up.", "noBiometrics")
            return
        }
        Self.forgetAll()
        do {
            // A notification's action can sign with it while the phone is locked.
            let quick = try Self.make(Self.quickTag, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly, [.privateKeyUsage])
            let strong = try Self.make(Self.strongTag, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, Self.strongFlags)
            UserDefaults.standard.set(Self.enrolment(), forKey: Self.enrolmentKey)
            call.resolve(["quick": quick, "strong": strong, "hardware": "secureEnclave"])
        } catch {
            Self.forgetAll()
            CAPLog.print("IgniKeys: create failed: \(error)")
            call.reject("igni couldn't make its keys.", "failed", error)
        }
    }

    @objc func attest(_ call: CAPPluginCall) {
        let service = DCAppAttestService.shared
        guard service.isSupported else {
            call.resolve(["format": "none", "why": "unsupported"])
            return
        }
        guard let hash = Data(base64url: call.getString("clientDataHash") ?? ""), hash.count == 32 else {
            call.reject("A client data hash is 32 bytes.", "failed")
            return
        }
        service.generateKey { keyId, error in
            guard let keyId else {
                call.resolve(["format": "none", "why": Self.attestWhy(error)])
                return
            }
            service.attestKey(keyId, clientDataHash: hash) { object, error in
                guard let object else {
                    call.resolve(["format": "none", "why": Self.attestWhy(error)])
                    return
                }
                // Kept to assert with later (SRV-3's token exchange).
                UserDefaults.standard.set(keyId, forKey: Self.attestKeyIdKey)
                call.resolve(["format": "apple-app-attest", "keyId": keyId, "object": object.base64url])
            }
        }
    }

    @objc func sign(_ call: CAPPluginCall) {
        let strong = call.getString("role") == "strong"
        guard let data = Data(base64url: call.getString("data") ?? "") else {
            call.reject("Nothing to sign.", "failed")
            return
        }
        let reason = call.getString("reason") ?? "Approve"
        DispatchQueue.main.async {
            // The Face ID sheet makes igni resign active: not leaving.
            if strong { IgniLockPlugin.prompting = true }
            let finish = { (answer: Result<String, Failure>) in
                DispatchQueue.main.async {
                    IgniLockPlugin.prompting = false
                    switch answer {
                    case .success(let signature): call.resolve(["signature": signature])
                    case .failure(let why): call.reject(why.message, why.code)
                    }
                }
            }
            let context = LAContext()
            context.localizedReason = reason
            let run = {
                DispatchQueue.global(qos: .userInitiated).async {
                    finish(Self.signed(data, tag: strong ? Self.strongTag : Self.quickTag, context: context))
                }
            }
            guard strong && Self.asksItself else { return run() }
            context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) { ok, _ in
                ok ? run() : finish(.failure(Failure(code: "cancelled", message: "Cancelled.")))
            }
        }
    }

    @objc func forget(_ call: CAPPluginCall) {
        Self.forgetAll()
        call.resolve()
    }

    @objc func ask(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else {
                call.resolve(["confirmed": false])
                return
            }
            let alert = UIAlertController(
                title: call.getString("title"), message: call.getString("message"), preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: call.getString("cancel") ?? "Cancel", style: .cancel) { _ in
                call.resolve(["confirmed": false])
            })
            let confirm = UIAlertAction(title: call.getString("confirm") ?? "OK", style: .default) { _ in
                call.resolve(["confirmed": true])
            }
            alert.addAction(confirm)
            alert.preferredAction = confirm
            presenter.present(alert, animated: true)
        }
    }

    // MARK: - Keys

    struct Failure: Error {
        let code: String
        let message: String
    }

    static func make(_ tag: String, _ accessible: CFString, _ flags: SecAccessControlCreateFlags) throws -> String {
        var error: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(nil, accessible, flags, &error) else {
            throw error!.takeRetainedValue() as Error
        }
        let attributes: [String: Any] = [
            kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
            kSecAttrKeySizeInBits as String: 256,
            kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
            kSecPrivateKeyAttrs as String: [
                kSecAttrIsPermanent as String: true,
                kSecAttrApplicationTag as String: Data(tag.utf8),
                kSecAttrAccessControl as String: access,
            ],
        ]
        guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, &error) else {
            throw error!.takeRetainedValue() as Error
        }
        guard let pub = SecKeyCopyPublicKey(key),
              let point = SecKeyCopyExternalRepresentation(pub, &error) as Data?
        else {
            throw error?.takeRetainedValue() as Error? ?? Failure(code: "failed", message: "No public key.")
        }
        return point.base64url
    }

    static func key(_ tag: String, context: LAContext? = nil) -> SecKey? {
        var query: [String: Any] = [
            kSecClass as String: kSecClassKey,
            kSecAttrApplicationTag as String: Data(tag.utf8),
            kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
            kSecReturnRef as String: true,
        ]
        if let context { query[kSecUseAuthenticationContext as String] = context }
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let item else { return nil }
        return (item as! SecKey)
    }

    static func signed(_ data: Data, tag: String, context: LAContext) -> Result<String, Failure> {
        guard let key = key(tag, context: context) else {
            return .failure(Failure(code: "noKey", message: "This phone has no key to sign with."))
        }
        var error: Unmanaged<CFError>?
        guard let signature = SecKeyCreateSignature(key, .ecdsaSignatureMessageX962SHA256, data as CFData, &error) as Data?
        else {
            let nsError = error?.takeRetainedValue() as Error? as NSError?
            let cancelled = nsError.map {
                ($0.domain == NSOSStatusErrorDomain && $0.code == Int(errSecUserCanceled))
                    || ($0.domain == LAErrorDomain
                        && [LAError.userCancel, .appCancel, .systemCancel].map(\.rawValue).contains($0.code))
            } ?? false
            return .failure(
                cancelled
                    ? Failure(code: "cancelled", message: "Cancelled.")
                    : Failure(code: "failed", message: "igni couldn't sign."))
        }
        return .success(signature.base64url)
    }

    /// The enrolled faces or fingers, as a hash that changes when they do.
    static func enrolment() -> Data? {
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return nil }
        if #available(iOS 18.0, *) {
            return context.domainState.biometry.stateHash
        }
        return context.evaluatedPolicyDomainState
    }

    static func forgetAll() {
        for tag in [quickTag, strongTag] {
            SecItemDelete([kSecClass as String: kSecClassKey, kSecAttrApplicationTag as String: Data(tag.utf8)] as CFDictionary)
        }
        UserDefaults.standard.removeObject(forKey: enrolmentKey)
        UserDefaults.standard.removeObject(forKey: attestKeyIdKey)
    }

    static func attestWhy(_ error: Error?) -> String {
        guard let code = (error as? DCError)?.code else { return "failed" }
        switch code {
        case .featureUnsupported: return "unsupported"
        case .serverUnavailable: return "unreachable"
        default: return "failed"
        }
    }
}

extension Data {
    init?(base64url: String) {
        var text = base64url.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        text += String(repeating: "=", count: (4 - text.count % 4) % 4)
        self.init(base64Encoded: text)
    }

    var base64url: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
