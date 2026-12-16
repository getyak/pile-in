import Foundation

@main
struct RoomAccountDraftTest {
    static func main() throws {
        let data = Data(#"{"draft":{"key":"group/A","version":3,"text":"first chat"}}"#.utf8)
        let reply = try JSONDecoder().decode(RoomAccountDraftReply.self, from: data)
        let value = try reply.value(for: "group/A")
        precondition(value == .init(version: 3, text: "first chat"))
        precondition((try? reply.value(for: "group/B")) == nil)
        let malformed = RoomAccountDraftReply(draft: .init(key: "group/A", version: -1, text: "ignored"))
        precondition((try? malformed.value(for: "group/A")) == nil)

        var draft = RoomAccountDraft()
        draft.receive(.init(version: 1, text: "From another device"))
        precondition(draft.text == "From another device")
        precondition(draft.pending == nil)
        draft.edit("Typing on this phone")
        draft.receive(.init(version: 2, text: "A newer Mac draft"))
        precondition(draft.text == "Typing on this phone")
        precondition(draft.pending == nil)
        precondition(draft.conflict == .init(version: 2, text: "A newer Mac draft"))
        draft.keepLocal()
        precondition(draft.pending == .init(version: 2, text: "Typing on this phone"))
        draft.edit("Typing on this phone again")
        draft.didSave(.init(version: 3, text: "Typing on this phone"))
        precondition(draft.pending == .init(version: 3, text: "Typing on this phone again"))
        draft.receive(.init(version: 4, text: ""))
        precondition(draft.text == "Typing on this phone again")
        draft.useRemote()
        precondition(draft.text.isEmpty && draft.pending == nil)

        var offline = RoomAccountDraft()
        offline.edit("Saved while disconnected")
        offline.receive(.init(version: 0, text: ""))
        precondition(offline.pending == .init(version: 0, text: "Saved while disconnected"))

        var echoed = RoomAccountDraft()
        echoed.receive(.init(version: 1, text: "Same words"))
        let submitted = echoed.editNumber
        echoed.receive(.init(version: 3, text: "Same words"))
        precondition(echoed.editNumber != submitted)
        precondition(echoed.text == "Same words" && echoed.version == 3)
        print("iPhone account draft conflict, late receipt and offline reconciliation passed.")
    }
}
