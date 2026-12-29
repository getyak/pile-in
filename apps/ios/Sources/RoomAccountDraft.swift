import Foundation

/// Only IDs travel with a draft. Names, quotes and permissions come from the current chat.
struct RoomDraftContext: Codable, Equatable, Sendable {
    var replyTo: String?
    var targetAgentId: String?

    var isEmpty: Bool { replyTo == nil && targetAgentId == nil }

    func valid(for key: String) -> Bool {
        if isEmpty { return true }
        guard key.hasPrefix("group/") || (key.hasPrefix("direct/") && targetAgentId == nil) else { return false }
        return replyTo?.isEmpty != true && targetAgentId?.isEmpty != true
    }
}

struct RoomAccountDraftValue: Equatable, Sendable {
    let version: Int
    let text: String
    var context = RoomDraftContext()
}

struct RoomAccountDraftRequest {
    var fields: [String: String]
    var numbers: [String: Int] = [:]

    init(key: String, supportsContext: Bool, pending: RoomAccountDraftValue?) throws {
        fields = ["key": key]
        if supportsContext && (key.hasPrefix("direct/") || key.hasPrefix("group/")) {
            numbers["contextVersion"] = 1
        }
        guard let pending else { return }
        // A legacy server cannot store the intended recipient. Never publish just the text.
        guard pending.context.isEmpty || (numbers["contextVersion"] == 1 && pending.context.valid(for: key)) else {
            throw CancellationError()
        }
        fields["text"] = pending.text
        fields["replyTo"] = pending.context.replyTo
        fields["targetAgentId"] = pending.context.targetAgentId
        numbers["version"] = pending.version
    }
}

struct RoomAccountDraftReply: Decodable, Sendable {
    struct Draft: Decodable, Sendable {
        let key: String
        let version: Int
        let text: String
        var replyTo: String?
        var targetAgentId: String?
    }
    let draft: Draft

    func value(for key: String) throws -> RoomAccountDraftValue {
        let context = RoomDraftContext(replyTo: draft.replyTo, targetAgentId: draft.targetAgentId)
        guard draft.key == key, draft.version >= 0, context.valid(for: key),
              !draft.text.isEmpty || context.isEmpty else { throw CancellationError() }
        return .init(version: draft.version, text: draft.text, context: context)
    }
}

struct RoomLocalAccountDraft: Codable, Equatable {
    let text: String
    let version: Int?
    var context: RoomDraftContext?
}

struct RoomAccountDraft: Equatable, Sendable {
    private(set) var text = ""
    private(set) var context = RoomDraftContext()
    private(set) var version: Int?
    private(set) var isDirty = false
    private(set) var conflict: RoomAccountDraftValue?
    private(set) var replaced: RoomAccountDraftValue?
    private(set) var editNumber = 0

    var current: RoomAccountDraftValue {
        .init(version: version ?? 0, text: text, context: context)
    }

    var hasConflict: Bool { conflict != nil }

    var pending: RoomAccountDraftValue? {
        guard let version, isDirty, conflict == nil else { return nil }
        // A quote or Agent can be picked before entering text. Keep it in the composer only.
        return .init(version: version, text: text, context: text.isEmpty ? .init() : context)
    }

    var localDraft: RoomLocalAccountDraft? {
        isDirty ? .init(text: text, version: version, context: context) : nil
    }

    mutating func restoreLocal(_ local: RoomLocalAccountDraft) {
        guard !isDirty, version == nil else { return }
        change(local.text, context: local.context ?? .init())
        version = local.version
        isDirty = true
    }

    mutating func edit(_ value: String) {
        edit(value, context: context)
    }

    mutating func edit(_ value: String, context: RoomDraftContext) {
        guard value != text || context != self.context else { return }
        replaced = nil
        if let conflict, conflict.text == value, conflict.context == context {
            accept(conflict)
        } else {
            let contentChanged = value != text || !value.isEmpty
            change(value, context: context)
            isDirty = isDirty || contentChanged
        }
    }

    private func matches(_ remote: RoomAccountDraftValue) -> Bool {
        text == remote.text && (text.isEmpty || context == remote.context)
    }

    mutating func receive(_ remote: RoomAccountDraftValue, supportsContext: Bool = true) {
        guard remote.version >= max(version ?? 0, conflict?.version ?? 0) else { return }
        if matches(remote) {
            // Reading an empty server draft must not undo a fresh selection made before typing.
            accept(text.isEmpty ? .init(version: remote.version, text: "", context: context) : remote)
        } else if !supportsContext && !text.isEmpty && !context.isEmpty {
            // A legacy service only knows the body. Keep the intended recipient
            // locally, and compare instead of accepting a concurrent edit.
            isDirty = true
            if version == remote.version || (version == nil && remote.text.isEmpty) {
                version = remote.version
                conflict = nil
            } else {
                if conflict?.version != remote.version { editNumber += 1 }
                conflict = remote
            }
        } else if !isDirty && !(text.isEmpty && !context.isEmpty) {
            replaced = nil
            accept(remote)
        } else if version == remote.version || (version == nil && remote.text.isEmpty) {
            version = remote.version
            conflict = nil
        } else {
            if conflict?.version != remote.version { editNumber += 1 }
            conflict = remote
        }
    }

    mutating func didSave(_ saved: RoomAccountDraftValue) {
        guard saved.version >= max(version ?? 0, conflict?.version ?? 0) else { return }
        version = saved.version
        isDirty = !matches(saved)
        conflict = nil
    }

    mutating func keepLocal() {
        guard let conflict else { return }
        replaced = conflict
        editNumber += 1
        version = conflict.version
        isDirty = true
        self.conflict = nil
    }

    mutating func useRemote() {
        guard let conflict else { return }
        replaced = current
        accept(conflict)
    }

    mutating func undoChoice() {
        guard conflict == nil, let replaced else { return }
        edit(replaced.text, context: replaced.context)
    }

    private mutating func accept(_ remote: RoomAccountDraftValue) {
        if matches(remote), let version, version != remote.version { editNumber += 1 }
        change(remote.text, context: remote.context)
        version = remote.version
        isDirty = false
        conflict = nil
    }

    private mutating func change(_ value: String, context: RoomDraftContext) {
        guard text != value || self.context != context else { return }
        editNumber += 1
        text = value
        self.context = context
    }
}
