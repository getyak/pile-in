import Foundation

@main
struct RoomDictationPressTest {
    static func main() {
        var press = RoomDictationPress(startY: 400)
        precondition(!press.update(y: 400))
        precondition(!press.update(y: 353))
        precondition(press.update(y: 338))
        precondition(press.update(y: 354))
        precondition(!press.update(y: 370))
        precondition(press.update(y: 312))
        precondition(!press.update(y: 425))
        print("Hold-to-talk cancellation and return hysteresis passed.")
    }
}
