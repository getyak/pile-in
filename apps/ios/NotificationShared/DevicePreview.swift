import CryptoKit
import Foundation
import Security

// Both the chat list and notification extension resolve the same local assets. No avatar URL or
// login credential is needed while the phone is locked.
enum RoomPortraitIdentity {
    static func person(_ id: String) -> String {
        // The signed-in owner always uses the green portrait used on Mac and Web.
        if id == "self" { return "PersonGreen" }
        let people = ["PersonCoral", "PersonSky", "PersonAmber", "PersonViolet", "PersonSilver"]
        let hash = id.unicodeScalars.reduce(UInt32(2_166_136_261)) { ($0 ^ $1.value) &* 16_777_619 }
        return people[Int(hash) % people.count]
    }

    static func device(_ kind: String) -> String {
        ["mac": "laptopcomputer", "iphone": "iphone", "ipad": "ipad", "browser": "globe"][kind] ?? "display"
    }
}

// The extension's own access group holds a derived preview key only. It cannot read the app's login.
struct DevicePreview: Decodable {
    let name: String
    let sender: String?
    let device: String?
    let group: String?
    let agent: Bool?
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
        var query = item
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let key = result as? Data else { return nil }
        return decode(info, key: key)
    }

    static func decode(_ info: [AnyHashable: Any], key: Data) -> DevicePreview? {
        guard let kind = info["kind"] as? String, ["device", "friend", "group"].contains(kind),
              let peer = info["noticeId"] as? String,
              let owner = info["recipientCode"] as? String, let service = info["recipientService"] as? String,
              let encoded = info["preview"] as? String, let bytes = Data(base64Encoded: encoded),
              let box = try? AES.GCM.SealedBox(combined: bytes) else { return nil }
        let route = [service, owner, peer] + (kind == "device" ? [] : [kind])
        guard key.count == 32, let data = try? AES.GCM.open(box, using: SymmetricKey(data: key),
              authenticating: Data(route.joined(separator: "\n").utf8)) else { return nil }
        return try? JSONDecoder().decode(Self.self, from: data)
    }
}
