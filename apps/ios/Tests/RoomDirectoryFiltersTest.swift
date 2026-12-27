import Foundation

@main
struct RoomDirectoryFiltersTest {
    static func main() throws {
        let chat = RoomChat(id: "chat", title: "Project notes", summary: "First line\n  second line",
                            kind: .agent, time: nil, unreadCount: 0)
        precondition(chat.matchesDirectorySearch("line second", workspace: nil))
        precondition(chat.matchesDirectorySearch("notes", workspace: nil))
        precondition(chat.matchesDirectorySearch("studio", workspace: "Studio Mac"))
        precondition(!chat.matchesDirectorySearch("studio", workspace: nil))
        let groups = [
            RoomChat(id: "fg_11000000", title: "Trip", summary: "", kind: .group, time: nil, unreadCount: 0),
            RoomChat(id: "fg_12000000", title: "trip", summary: "", kind: .group, time: nil, unreadCount: 0),
            RoomChat(id: "fg_13000000", title: "Work", summary: "", kind: .group, time: nil, unreadCount: 0),
        ]
        var unread = chat
        unread.manualUnread = true
        let directory = [unread] + groups
        func matching(_ filter: RoomChatDirectoryFilter) -> (rows: [RoomChat], canExpand: Bool) {
            filter.results(in: directory, archived: { $0 == groups[1] },
                           workspace: { $0 == unread ? "Studio Mac" : nil },
                           title: { $0 == groups[0] ? "Team retreat" : $0.title })
        }
        var filter = RoomChatDirectoryFilter(search: "  Studio  ", scope: .groups)
        precondition(matching(filter).rows.isEmpty && matching(filter).canExpand)
        filter.scope = .all
        precondition(matching(filter).rows == [unread] && !matching(filter).canExpand)
        precondition(filter.search == "  Studio  ")
        filter.scope = .unread
        precondition(matching(filter).rows == [unread] && !matching(filter).canExpand)
        filter.search = "retreat"
        precondition(matching(filter).canExpand)
        filter.showsArchived = true
        precondition(!matching(filter).canExpand && matching(filter).rows.isEmpty)
        filter.search = "trip"
        precondition(matching(filter).canExpand)
        filter.scope = .all
        precondition(matching(filter).rows == [groups[1]] && !matching(filter).canExpand)
        filter.clearFilters()
        precondition(matching(filter).rows == [groups[0]] && !filter.isDefault)
        filter.search = "  "
        precondition(filter.isDefault && matching(filter).rows == [unread, groups[0], groups[2]])
        filter.scope = .people
        precondition(matching(filter).rows.isEmpty && !matching(filter).canExpand)
        filter.showsArchived = true
        filter.search = "notes"
        precondition(!matching(filter).canExpand)
        filter = RoomChatDirectoryFilter()
        precondition(filter.isDefault && filter.search.isEmpty)
        let positions = [
            groups[1].preferenceKey: RoomDialogPosition(key: groups[1].preferenceKey, activityAt: .distantPast, pinOrder: 5, hasDraft: nil),
            groups[0].preferenceKey: RoomDialogPosition(key: groups[0].preferenceKey, activityAt: .now, pinOrder: 1, hasDraft: nil),
            groups[2].preferenceKey: RoomDialogPosition(key: groups[2].preferenceKey, activityAt: .now, pinOrder: nil, hasDraft: true)
        ]
        precondition(groups.sorted { RoomDialogPosition.precedes($0, $1, in: positions) } == [groups[1], groups[0], groups[2]])
        let hints = RoomChat.forwardGroupHints(groups)
        precondition(hints == ["fg_11000000": "1000000", "fg_12000000": "2000000"])
        precondition(RoomChat.forwardGroupHints(groups.reversed()) == hints)
        let person = RoomFriend(id: "AR-1234-ABCD-0000", name: "Casey", summary: "")
        let preference = RoomContactPreference(code: person.id, alias: "Atlas", note: "Private note", labels: ["Work", "Research"])
        precondition(person.matchesDirectorySearch("casey", preference: preference))
        precondition(person.matchesDirectorySearch("1234-ABCD", preference: nil))
        precondition(person.matchesDirectorySearch("atlas", preference: preference))
        precondition(person.matchesDirectorySearch("research", preference: preference))
        precondition(!person.matchesDirectorySearch("private", preference: preference))
        precondition(preference.directoryLabel(matching: "research", selected: "work") == "Research")
        precondition(preference.directoryLabel(matching: "", selected: "research") == "Research")
        precondition(preference.directoryLabel(matching: "atlas", selected: nil) == "Work")

        let favorite = RoomContactPreference(code: "peer", labels: ["Ｒｅｓｅａｒｃｈ"], favorite: true)
        let hidden = RoomContactPreference(code: "owner", labels: ["Research"], favorite: true, hidden: true)
        let plain = RoomContactPreference(code: "other", labels: ["Design"])
        var contacts = RoomContactDirectoryFilter()
        precondition(contacts.includes(nil) && contacts.includesEncrypted && !contacts.includes(hidden))
        contacts.scope = .favorites
        precondition(contacts.includes(favorite) && !contacts.includes(plain))
        precondition(contacts.includesEncrypted(.init(pinned: true)) && !contacts.includesEncrypted(.init()))
        precondition(!contacts.includesEncrypted(.init(pinned: true, visibility: .archived)))
        contacts.label = "research"
        precondition(!contacts.includesEncrypted(.init(pinned: true)))
        precondition(contacts.includes(favorite) && !contacts.includes(hidden) && !contacts.includes(nil))
        contacts.showHidden = true
        precondition(contacts.includes(hidden) && !contacts.includes(plain))
        contacts.scope = .all
        precondition(!contacts.includes(plain) && !contacts.includesEncrypted)
        contacts.scope = .encrypted
        precondition(contacts.includesEncrypted && !contacts.includes(favorite))

        let owned = RoomAgent(id: "mac/agent", name: "Café", summary: "Writes travel plans",
                              source: "Studio Mac", status: "ready")
        let shared = RoomAgent(id: "shared/agent", name: "Research", summary: "Shared assistant",
                               source: "Another person", status: "pending", isShared: true)
        let availableWithoutStatus = RoomAgent(id: "older", name: "Older Agent", summary: "", source: "", status: "")
        precondition(owned.directoryDetail(matching: "plans") == "Writes travel plans · Studio Mac")
        precondition(owned.directoryDetail(matching: "studio") == "Studio Mac · Writes travel plans")
        precondition(availableWithoutStatus.directoryDetail(matching: "") == "")
        var agents = RoomAgentDirectoryFilter()
        precondition(agents.includes(owned, matching: "  cafe ") && agents.includes(owned, matching: "Studio"))
        precondition(agents.includes(owned, matching: "plans") && agents.includes(availableWithoutStatus, matching: " "))
        agents.scope = .shared
        precondition(!agents.includes(owned, matching: "") && agents.includes(shared, matching: "research"))
        agents.status = "ready"
        precondition(!agents.includes(shared, matching: "research") && !agents.includes(owned, matching: ""))
        agents.scope = .mine
        precondition(agents.includes(owned, matching: "plans") && !agents.includes(owned, matching: "missing"))
        var directory = RoomDirectoryOrganization()
        directory.apply(.pin)
        directory.apply(.archive)
        precondition(directory.pinned && directory.visibility == .archived)
        precondition(!RoomAgentDirectoryFilter().includes(owned, matching: "", visibility: directory.visibility))
        agents.visibility = .archived
        agents.status = nil
        precondition(agents.includes(owned, matching: "", visibility: directory.visibility))
        let serialized = try JSONEncoder().encode(directory)
        directory = try JSONDecoder().decode(RoomDirectoryOrganization.self, from: serialized)
        directory.apply(.restore)
        precondition(directory.pinned && directory.visibility == .active)
        directory.apply(.remove)
        directory.apply(.pin)
        precondition(!directory.pinned && directory.visibility == .removed)
        directory.apply(.restore)
        precondition(directory == RoomDirectoryOrganization())
        print("Contact scope, tag and visibility filters, and Agent ownership, status and search passed.")
    }
}
