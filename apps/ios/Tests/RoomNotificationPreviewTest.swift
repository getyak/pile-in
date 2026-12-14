import CryptoKit
import Foundation

@main
struct RoomNotificationPreviewTest {
    static func main() throws {
        let key = Data(repeating: 7, count: 32)
        for kind in ["device", "friend", "group"] {
            // Existing device clients authenticate three fields, new chat routes also bind the kind.
            let route = "service\nowner\npeer" + (kind == "device" ? "" : "\n" + kind)
            let json = switch kind {
            case "device": #"{"name":"Studio Mac","sentAt":1,"kind":"text","text":"On my way"}"#
            case "friend": #"{"name":"Lin","sender":"peer","kind":"image","text":"Friday"}"#
            default: #"{"name":"Lin","sender":"member","group":"Design","kind":"file","text":""}"#
            }
            let box = try AES.GCM.seal(Data(json.utf8), using: SymmetricKey(data: key), authenticating: Data(route.utf8))
            let info = ["kind": kind, "noticeId": "peer", "recipientCode": "owner", "recipientService": "service",
                        "preview": box.combined!.base64EncodedString()]
            let preview = DevicePreview.decode(info, key: key)!
            switch kind {
            case "device": precondition(preview.name == "Studio Mac" && preview.text == "On my way")
            case "friend": precondition(preview.sender == "peer" && preview.kind == "image" && preview.text == "Friday")
            default: precondition(preview.sender == "member" && preview.group == "Design" && preview.kind == "file")
            }
            for field in info.keys {
                var changed = info
                changed[field] = field == "kind" ? (kind == "friend" ? "group" : "friend") : "other"
                precondition(DevicePreview.decode(changed, key: key) == nil)
            }
            precondition(DevicePreview.decode(info, key: Data(repeating: 8, count: 32)) == nil)
        }
        precondition(RoomPortraitIdentity.device("mac") == "laptopcomputer")
        precondition(RoomPortraitIdentity.person("peer").hasPrefix("Person"))
    }
}
