import Foundation
import Observation

struct RoomDraftAccess: Hashable, Sendable {
    let chatID: String
    let key: String
    let sessionID: UUID
    let localID: String
}

struct RoomDraftActions {
    enum Choice { case keepLocal, useRemote, undo }
    let comparison: RoomAccountDraft?
    let context: () -> RoomDraftContext
    let editContext: ((inout RoomDraftContext) -> Void) -> Void
    let choose: (Choice) -> Void

    var hasConflict: Bool { comparison?.hasConflict == true }
}

@MainActor
@Observable
final class RoomDraftEditor {
    private struct Work {
        let id: UUID
        let task: Task<Void, Never>
    }

    private var drafts: [String: RoomAccountDraft] = [:]
    @ObservationIgnored private var reads: Set<RoomDraftAccess> = []
    @ObservationIgnored private var work: [RoomDraftAccess: Work] = [:]
    @ObservationIgnored private var restored: Set<RoomDraftAccess> = []

    func draft(for chatID: String) -> RoomAccountDraft { drafts[chatID] ?? .init() }

    func reset() {
        for item in work.values { item.task.cancel() }
        work.removeAll()
        reads.removeAll()
        restored.removeAll()
        drafts.removeAll()
    }

    func edit(_ text: String, chatID: String, access: RoomDraftAccess?, store: RoomStore) {
        update(chatID, access: access, store: store) { $0.edit(text) }
    }

    private func update(_ chatID: String, access: RoomDraftAccess?, store: RoomStore,
                        change: (inout RoomAccountDraft) -> Void) {
        if let access {
            guard access.sessionID == store.accountSessionID else { return }
            restore(access)
        }
        change(&drafts[chatID, default: .init()])
        if let access {
            saveLocal(access)
            enqueue(access, read: false, store: store)
        }
    }

    @discardableResult
    func append(_ text: String, chatID: String, access: RoomDraftAccess?, store: RoomStore, limit: Int? = nil) -> Bool {
        if let access { restore(access) }
        let previous = draft(for: chatID).text
        let combined = previous.isEmpty ? text : previous + "\n\n" + text
        if let limit, combined.utf16.count > limit { return false }
        edit(combined, chatID: chatID, access: access, store: store)
        return true
    }

    func refresh(_ access: RoomDraftAccess, store: RoomStore) {
        restore(access)
        enqueue(access, read: true, store: store)
    }

    func actions(for chatID: String, access: RoomDraftAccess?, store: RoomStore) -> RoomDraftActions {
        let snapshot = draft(for: chatID)
        let compare = access != nil && (snapshot.conflict != nil || snapshot.replaced != nil)
        return RoomDraftActions(comparison: compare ? snapshot : nil,
            context: { self.draft(for: chatID).context },
            editContext: { change in
                self.update(chatID, access: access, store: store) { draft in
                    var context = draft.context
                    change(&context)
                    draft.edit(draft.text, context: context)
                }
            },
            choose: { choice in
                guard let access, self.draft(for: chatID) == snapshot else { return }
                self.update(chatID, access: access, store: store) { draft in
                    switch choice {
                    case .keepLocal: draft.keepLocal()
                    case .useRemote: draft.useRemote()
                    case .undo: draft.undoChoice()
                    }
                }
            })
    }

    private func file(for access: RoomDraftAccess) throws -> URL {
        var directory = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                    appropriateFor: nil, create: true)
            .appendingPathComponent("AccountDrafts", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try directory.setResourceValues(values)
        return directory.appendingPathComponent(access.localID, isDirectory: false)
    }

    private func restore(_ access: RoomDraftAccess) {
        guard restored.insert(access).inserted, let url = try? file(for: access),
              let data = try? Data(contentsOf: url),
              let pending = try? JSONDecoder().decode(RoomLocalAccountDraft.self, from: data) else { return }
        drafts[access.chatID, default: .init()].restoreLocal(pending)
    }

    private func saveLocal(_ access: RoomDraftAccess) {
        guard let url = try? file(for: access) else { return }
        if let pending = draft(for: access.chatID).localDraft {
            guard let data = try? JSONEncoder().encode(pending) else { return }
            try? data.write(to: url, options: [.atomic, .completeFileProtection])
        } else {
            try? FileManager.default.removeItem(at: url)
        }
    }

    private func enqueue(_ access: RoomDraftAccess, read: Bool, store: RoomStore) {
        if read || draft(for: access.chatID).version == nil { reads.insert(access) }
        guard work[access] == nil else { return }
        let id = UUID()
        let task = Task { [weak self, weak store] in
            guard let self, let store else { return }
            defer { if self.work[access]?.id == id { self.work.removeValue(forKey: access) } }
            await self.synchronize(access, store: store)
        }
        work[access] = .init(id: id, task: task)
    }

    private func synchronize(_ access: RoomDraftAccess, store: RoomStore) async {
        let chatID = access.chatID
        var retryDelay = 1
        while !Task.isCancelled && access.sessionID == store.accountSessionID {
            do {
                if reads.remove(access) != nil {
                    let remote = try await store.readDraft(access)
                    guard !Task.isCancelled, access.sessionID == store.accountSessionID else { return }
                    drafts[chatID, default: .init()].receive(remote.value, supportsContext: remote.supportsContext)
                    saveLocal(access)
                }
                if draft(for: chatID).pending != nil {
                    try await Task.sleep(for: .milliseconds(450))
                    // Reconcile any update received while waiting for typing to settle.
                    if reads.contains(access) { continue }
                    guard let pending = draft(for: chatID).pending else { return }
                    let saved = try await store.writeDraft(pending, access: access)
                    guard !Task.isCancelled, access.sessionID == store.accountSessionID else { return }
                    drafts[chatID, default: .init()].didSave(saved)
                    saveLocal(access)
                    retryDelay = 1
                }
                if draft(for: chatID).pending == nil && !reads.contains(access) { return }
            } catch let error as RoomServerError where error.code == "friend_state_changed" {
                reads.insert(access)
            } catch {
                guard !Task.isCancelled, access.sessionID == store.accountSessionID else { return }
                if let server = error as? RoomServerError,
                   server.status == 401 || server.code == "friend_login_changed" ||
                    ([403, 404].contains(server.status) && draft(for: chatID).version != nil) {
                    drafts.removeValue(forKey: chatID)
                    restored.remove(access)
                    return
                }
                let status = (error as? RoomServerError)?.status
                guard draft(for: chatID).localDraft != nil,
                      (error is URLError || status == 429 || status.map { $0 >= 500 } == true) else { return }
                try? await Task.sleep(for: .seconds(retryDelay))
                retryDelay = min(retryDelay * 2, 15)
                reads.insert(access)
            }
        }
    }
}
