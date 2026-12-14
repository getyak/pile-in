import CryptoKit
import Foundation
import Security

// The extension's own access group holds a derived preview key only. It cannot read the app's login.
struct DevicePreview: Decodable {
    let name: String
    let sentAt: Double
    let kind: String
    let text: String

    private static var item: [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "PileIn.DevicePreview.v1",
            kSecAttrAccount as String: "current"
        ]
        if let group = Bundle.main.object(forInfoDictionaryKey: "DevicePreviewGroup") as? String {
            query[kSecAttrAccessGroup as String] = group
        }
        return query
    }

    static func clear() {
        SecItemDelete(item as CFDictionary)
    }

    static func prepare(sessionDigest: String) {
        let key = SymmetricKey(data: Data(sessionDigest.utf8))
        let material = Data(HMAC<SHA256>.authenticationCode(for: Data("pile-in/device-preview/v1".utf8), using: key))
        let values: [String: Any] = [
            kSecValueData as String: material,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        if SecItemUpdate(item as CFDictionary, values as CFDictionary) == errSecItemNotFound {
            SecItemAdd(item.merging(values) { _, new in new } as CFDictionary, nil)
        }
    }

    static func open(_ info: [AnyHashable: Any]) -> DevicePreview? {
        guard info["kind"] as? String == "device", let peer = info["noticeId"] as? String,
              let owner = info["recipientCode"] as? String, let service = info["recipientService"] as? String,
              let encoded = info["preview"] as? String, let bytes = Data(base64Encoded: encoded),
              let box = try? AES.GCM.SealedBox(combined: bytes) else { return nil }
        var query = item
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let key = result as? Data,
              key.count == 32, let data = try? AES.GCM.open(box, using: SymmetricKey(data: key),
                authenticating: Data([service, owner, peer].joined(separator: "\n").utf8)) else { return nil }
        return try? JSONDecoder().decode(Self.self, from: data)
    }
}
