import Foundation
import UserNotifications

final class NotificationService: UNNotificationServiceExtension {
    override func didReceive(_ request: UNNotificationRequest,
                             withContentHandler handler: @escaping (UNNotificationContent) -> Void) {
        guard let preview = DevicePreview.open(request.content.userInfo),
              let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
            handler(request.content)
            return
        }
        let sent = Date(timeIntervalSince1970: preview.sentAt / 1000)
        content.title = preview.name
        content.body = preview.text.isEmpty ? (preview.kind == "image" ? String(localized: "Photo") : String(localized: "File")) : preview.text
        // iOS already displays delivery time. Show the actual send time when delivery was delayed.
        if Date.now.timeIntervalSince(sent) > 60 {
            content.subtitle = sent.formatted(date: Calendar.current.isDateInToday(sent) ? .omitted : .abbreviated, time: .shortened)
        }
        handler(content)
    }
}
