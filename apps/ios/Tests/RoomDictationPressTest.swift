import Foundation

@main
struct RoomDictationPressTest {
    static func main() {
        precondition(!RoomDictationStart.hold.permitsCapture(afterPermissionPrompt: true, isForeground: true))
        precondition(!RoomDictationStart.hold.permitsCapture(afterPermissionPrompt: true, isForeground: false))
        precondition(!RoomDictationStart.hold.permitsCapture(afterPermissionPrompt: false, isForeground: false))
        precondition(RoomDictationStart.hold.permitsCapture(afterPermissionPrompt: false, isForeground: true))
        precondition(!RoomDictationStart.tap.permitsCapture(afterPermissionPrompt: true, isForeground: false))
        precondition(RoomDictationStart.tap.permitsCapture(afterPermissionPrompt: true, isForeground: true))

        var press = RoomDictationPress(startY: 400)
        precondition(!press.update(y: 400))
        precondition(!press.update(y: 353))
        precondition(press.update(y: 338))
        precondition(press.update(y: 354))
        precondition(!press.update(y: 370))
        precondition(press.update(y: 312))
        precondition(!press.update(y: 425))
        print("Hold-to-talk permission boundaries and cancellation hysteresis passed.")
    }
}
