import Foundation

@main
struct RoomBubbleRunTest {
    static func main() {
        func viewport(_ height: CGFloat, _ gap: CGFloat, editing: Bool = false,
                      following: Bool = true) -> RoomTimelineViewport {
            .init(height: height, gap: gap, followingTail: following, editing: editing)
        }
        let bottom = viewport(762, 0)
        let resizing = [bottom, viewport(706, 56, editing: true), viewport(610, 152, editing: true),
                        viewport(445, 317, editing: true), viewport(445, 12.33, editing: true)]
        for current in resizing {
            precondition(current.correction(for: "last", lastCorrected: nil) == nil)
        }
        let lateRows = viewport(762, 211)
        var corrections: [String] = []
        for current in [bottom, lateRows, viewport(762, 150), bottom, lateRows, bottom, lateRows] {
            if let id = current.correction(for: "last", lastCorrected: corrections.last) { corrections.append(id) }
        }
        precondition(corrections == ["last"])
        precondition(lateRows.correction(for: "new", lastCorrected: corrections.last) == "new")
        precondition(lateRows.correction(for: nil, lastCorrected: nil) == nil)
        precondition(viewport(762, 12.33).correction(for: "last", lastCorrected: nil) == nil)
        precondition(viewport(762, 211, following: false).correction(for: "last", lastCorrected: nil) == nil)
        precondition(viewport(0, 211).correction(for: "last", lastCorrected: nil) == nil)

        var position = RoomChatReadingPosition()
        position.updateVisible(["first"])
        let beforeDrag = position.anchor!
        position.setMoving(true)
        position.updateVisible(["during-drag"])
        precondition(position.anchor == nil)
        position.setMoving(true) // Deceleration continues the same gesture.
        position.updateVisible(["above", "settled", "below"])
        precondition(position.take(beforeDrag) == nil)
        position.setMoving(false)
        precondition(position.take(beforeDrag) == nil)
        let rotated = position.anchor!
        position.updateVisible(["transient-layout"])
        precondition(position.take(rotated) == "settled")
        precondition(position.take(rotated) == nil)
        position.setMoving(true)
        position.updateVisible(["short"])
        position.updateVisible([]) // A tall message now fills the entire viewport.
        position.setMoving(false)
        precondition(position.anchor == nil)
        position.updateVisible(["editing"])
        let beforeDismiss = position.anchor!
        position.clear()
        position.updateVisible(["reopened"])
        precondition(position.take(beforeDismiss) == nil)

        let first = RoomTextRow(id: "one", text: "First")
        let second = RoomTextRow(id: "two", text: "Second")
        let rows = [first, second]
        precondition(RoomTextRow.resolve(rows, in: rows) == "First\n\nSecond")
        precondition(RoomTextRow.resolve(rows, in: [first]) == nil)
        precondition(RoomTextRow.resolve(rows, in: [second, first]) == nil)
        precondition(RoomTextRow.resolve([first, first], in: rows) == nil)
        precondition(RoomTextRow.resolve([first], in: [.init(id: "one", text: "Edited")]) == nil)

        let values = ["👍", "✅", "✅"].map { RoomFriendReaction(from: "me", emoji: $0) }
        let reactions = RoomFriendReactionSummary(values, actorCode: "me", multiplePerSender: true)
        precondition(reactions.total == 2 && reactions.ownEmojis == [.thumbsUp, .check])
        precondition(RoomFriendReactionSummary(values, actorCode: "me").total == 1)

        let calendar = Calendar(identifier: .gregorian)
        let base = Date(timeIntervalSince1970: 1_700_000_000)
        func run(_ sameAuthor: Bool, _ laterQuotes: Bool = false, _ earlierQuotes: Bool = false,
                 later: Date? = base, earlier: Date? = base) -> Bool {
            RoomChatTimeGrouping.continuesRun(sameAuthor: sameAuthor, laterQuotes: laterQuotes,
                                              earlierQuotes: earlierQuotes, later: later,
                                              earlier: earlier, calendar: calendar)
        }

        var budget = RoomPhotoPreviewBudget()
        let session = UUID()
        let now = ContinuousClock.Instant.now
        for _ in 0..<12 { precondition(budget.admit(sessionID: session, now: now)) }
        precondition(!budget.admit(sessionID: session, now: now.advanced(by: .seconds(59))))
        precondition(budget.admit(sessionID: session, now: now.advanced(by: .seconds(60))))
        precondition(budget.admit(sessionID: UUID(), now: now))

        func sample(_ text: String) -> RoomMessage {
            RoomMessage(id: "one", text: text, sender: "Test", isMine: true, time: base)
        }
        for text in ["🌅", "👩🏽‍💻", "🇸🇬", "❤️", "1️⃣", "🌅🌅", "❤️ 👋 🌅"] {
            precondition(sample(text).standaloneEmoji && sample(text).separatesDirectRun)
        }
        for text in ["", "1", "#", "好", "🌅🌅🌅🌅", "OK 👋"] {
            precondition(!sample(text).standaloneEmoji)
        }
        var reply = sample("🌅")
        reply.replyTo = "earlier"
        precondition(!reply.standaloneEmoji)
        var photo = sample("🌅")
        photo.friendImage = .init(contentType: "image/jpeg", width: 100, height: 200, bytes: 1024)
        precondition(!photo.standaloneEmoji && photo.separatesDirectRun)

        precondition(run(true), "Same sender, no quote, no divider keeps one run.")
        precondition(!run(false), "A new sender starts a run.")
        precondition(!run(true, true), "A reply starts a run.")
        precondition(!run(true, false, true), "A run does not continue into a reply.")
        precondition(!run(true, later: base.addingTimeInterval(900), earlier: base),
                     "A divider gap starts a run.")
        precondition(run(true, later: base.addingTimeInterval(899), earlier: base),
                     "A gap shorter than the divider keeps one run.")
        precondition(!run(true, later: base.addingTimeInterval(86_400), earlier: base),
                     "A new day starts a run.")
        precondition(run(true, later: nil, earlier: base), "A missing time keeps one run.")
        precondition(run(true, later: base, earlier: nil), "A missing time keeps one run.")
        print("Bubble runs break on a new sender, a reply, a divider gap and a new day.")
    }
}
