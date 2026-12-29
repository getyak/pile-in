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
        try contextualDrafts()
        print("iPhone account draft context, conflict recovery, late receipt and offline reconciliation passed.")
    }

    private static func contextualDrafts() throws {
        let key = "group/A"
        let quote = "f296e1ec-b878-496f-a41c-db5109758a61"
        let agent = "719fa856-9979-4a04-aebf-b88b6b3eb3b6"
        let context = RoomDraftContext(replyTo: quote, targetAgentId: agent)
        let wire = Data("""
            {"draft":{"key":"group/A","version":3,"text":"Ready?","replyTo":"\(quote)","targetAgentId":"\(agent)"}}
            """.utf8)
        let reply = try JSONDecoder().decode(RoomAccountDraftReply.self, from: wire)
        let remote = try reply.value(for: key)
        precondition(remote.context == context)
        var rollback = RoomAccountDraft()
        rollback.receive(remote)
        rollback.receive(.init(version: 3, text: remote.text), supportsContext: false)
        precondition(rollback.context == context && rollback.localDraft != nil && !rollback.hasConflict)
        rollback.receive(.init(version: 4, text: "Changed elsewhere"), supportsContext: false)
        precondition(rollback.hasConflict && rollback.pending == nil && rollback.context == context)
        rollback.useRemote()
        precondition(!rollback.hasConflict && rollback.context.isEmpty && rollback.text == "Changed elsewhere")
        let write = try RoomAccountDraftRequest(key: key, supportsContext: true, pending: remote)
        precondition(write.fields["targetAgentId"] == agent && write.fields["replyTo"] == quote)
        precondition(write.numbers == ["contextVersion": 1, "version": 3])
        let read = try RoomAccountDraftRequest(key: "direct/B", supportsContext: true, pending: nil)
        precondition(read.numbers == ["contextVersion": 1])
        let plain = try RoomAccountDraftRequest(key: "agent/C", supportsContext: true, pending: nil)
        precondition(plain.numbers.isEmpty)
        precondition((try? RoomAccountDraftRequest(key: key, supportsContext: false, pending: remote)) == nil)
        precondition((try? RoomAccountDraftRequest(key: "direct/B", supportsContext: true, pending: remote)) == nil)
        let wrongTarget = RoomAccountDraftReply(draft: .init(key: "direct/B", version: 3, text: "Ready?", targetAgentId: agent))
        precondition((try? wrongTarget.value(for: "direct/B")) == nil)

        var draft = RoomAccountDraft()
        draft.edit("", context: context)
        draft.receive(.init(version: 1, text: ""))
        precondition(draft.context == context && draft.pending == nil)
        draft.edit("Ready?")
        let encoded = try JSONEncoder().encode(draft.localDraft)
        var restored = RoomAccountDraft()
        restored.restoreLocal(try JSONDecoder().decode(RoomLocalAccountDraft.self, from: encoded))
        precondition(restored.pending?.context == context)
        let legacy = try JSONDecoder().decode(RoomLocalAccountDraft.self, from: Data(#"{"text":"legacy","version":1}"#.utf8))
        precondition(legacy.context == nil)

        // The words alone cannot distinguish a question for everyone from one for an Agent.
        draft.edit("Ready?", context: .init())
        draft.receive(remote)
        precondition(draft.conflict == remote && draft.pending == nil)
        draft.useRemote()
        precondition(draft.context == context && draft.replaced?.context.isEmpty == true)
        draft.undoChoice()
        precondition(draft.context.isEmpty && draft.pending == .init(version: 3, text: "Ready?"))
        draft.receive(.init(version: 4, text: "Changed", context: context))
        draft.keepLocal()
        precondition(draft.pending == .init(version: 4, text: "Ready?"))
        draft.undoChoice()
        draft.didSave(.init(version: 5, text: "Ready?"))
        precondition(draft.pending == .init(version: 5, text: "Changed", context: context))
        draft.edit("")
        precondition(draft.pending?.context.isEmpty == true)
        draft.edit("", context: .init())
        draft.didSave(.init(version: 6, text: ""))
        precondition(draft.context.isEmpty && draft.pending == nil && draft.replaced == nil)
    }
}
