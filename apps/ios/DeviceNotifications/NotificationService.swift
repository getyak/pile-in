import CryptoKit
import Intents
import UIKit
import UserNotifications

final class NotificationService: UNNotificationServiceExtension, @unchecked Sendable {
    // The system deadline can race the SiriKit completion. Only one can take the delivery callback.
    private let lock = NSLock()
    private var finish: ((Bool) -> Void)?

    private func deliver(communication: Bool) {
        let callback = lock.withLock {
            defer { finish = nil }
            return finish
        }
        callback?(communication)
    }

    override func serviceExtensionTimeWillExpire() {
        deliver(communication: false)
    }

    override func didReceive(_ request: UNNotificationRequest,
                             withContentHandler handler: @escaping (UNNotificationContent) -> Void) {
        let info = request.content.userInfo
        guard let preview = DevicePreview.open(info),
              let content = request.content.mutableCopy() as? UNMutableNotificationContent,
              let service = info["recipientService"] as? String, let owner = info["recipientCode"] as? String,
              let peer = info["noticeId"] as? String, let kind = info["kind"] as? String else {
            handler(request.content)
            return
        }

        content.title = preview.name
        content.subtitle = preview.group ?? ""
        let text = preview.text.trimmingCharacters(in: .whitespacesAndNewlines)
        let fallback = switch preview.kind {
        case "image": String(localized: "Photo")
        case "file": String(localized: "File")
        default: String(localized: "New chat message")
        }
        content.body = text.isEmpty ? fallback : text

        // Scope system identities to the receiving account, even on a shared phone.
        func identifier(_ type: String, _ value: String) -> String {
            let data = Data([service, owner, type, value].joined(separator: "\n").utf8)
            return Data(SHA256.hash(data: data)).base64EncodedString()
        }
        let conversation = identifier(kind, peer)
        content.threadIdentifier = conversation
        let identity = identifier(preview.agent == true ? "agent" : kind == "device" ? "device" : "person",
                                  preview.sender ?? peer)
        let image = avatar(preview).map { INImage(imageData: $0) }
        let sender = INPerson(personHandle: INPersonHandle(value: identity, type: .unknown),
                              nameComponents: nil, displayName: preview.name, image: image,
                              contactIdentifier: nil, customIdentifier: identity)
        let intent = INSendMessageIntent(recipients: nil, outgoingMessageType: .outgoingMessageText,
                                         content: nil, speakableGroupName: preview.group.map { INSpeakableString(spokenPhrase: $0) },
                                         conversationIdentifier: conversation, serviceName: nil, sender: sender, attachments: nil)
        if let image { intent.setImage(image, forParameterNamed: \.sender) }
        let interaction = INInteraction(intent: intent, response: nil)
        interaction.direction = .incoming
        lock.withLock {
            finish = { donated in
                // The app can sign out or replace its preview key while the donation is in flight.
                guard DevicePreview.open(info) != nil else {
                    INInteraction.delete(with: [interaction.identifier], completion: nil)
                    handler(request.content)
                    return
                }
                let updated = donated ? try? content.updating(from: intent) : nil
                handler(updated ?? content)
            }
        }
        interaction.donate { [weak self] error in
            self?.deliver(communication: error == nil)
        }
    }

    private func avatar(_ preview: DevicePreview) -> Data? {
        if let sender = preview.sender, preview.agent != true {
            let host = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
            if let app = Bundle(url: host),
               let portrait = UIImage(named: RoomPortraitIdentity.person(sender), in: app, compatibleWith: nil) {
                return portrait.pngData()
            }
        }
        let symbol = preview.agent == true ? "sparkles" : preview.sender == nil
            ? RoomPortraitIdentity.device(preview.device ?? "") : "person.fill"
        let size = CGSize(width: 96, height: 96)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).pngData { context in
            UIColor(red: 0.91, green: 0.91, blue: 1, alpha: 1).setFill()
            context.fill(CGRect(origin: .zero, size: size))
            guard let icon = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 42, weight: .medium))
            else { return }
            let rect = CGRect(x: (size.width - icon.size.width) / 2, y: (size.height - icon.size.height) / 2,
                              width: icon.size.width, height: icon.size.height)
            icon.withTintColor(.systemIndigo, renderingMode: .alwaysOriginal).draw(in: rect)
        }
    }
}
