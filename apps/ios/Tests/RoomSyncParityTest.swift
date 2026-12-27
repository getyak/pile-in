import Foundation

@main
struct RoomSyncParityTest {
    static func main() throws {
        // Group avatar rules shared with Web and Mac.
        precondition(RoomGroupAvatarLayout(members: []).mode == .empty)
        precondition(RoomGroupAvatarLayout(members: ["self"]).mode == .single("self"))
        precondition(RoomGroupAvatarLayout(members: ["self", "AR-1", "AR-1"]).mode == .single("AR-1"))
        precondition(RoomGroupAvatarLayout(members: ["", "AR-1"]).mode == .single("AR-1"))
        precondition(RoomGroupAvatarLayout(members: ["A", "B"]).mode == .single("A"))
        precondition(RoomGroupAvatarLayout(members: ["A", "B", "C"]).mode == .triangle(["A", "B", "C"]))
        precondition(RoomGroupAvatarLayout(members: ["A", "B", "C", "D"]).mode
            == .grid(columns: 2, rows: [["A", "B"], ["C", "D"]]))
        let five = RoomGroupAvatarLayout(members: ["self", "A", "B", "C", "D"])
        precondition(five.mode == .grid(columns: 3, rows: [["self", "A"], ["B", "C", "D"]]))
        precondition(five.members == ["self", "A", "B", "C", "D"])
        let seven = RoomGroupAvatarLayout(members: ["A", "B", "C", "D", "E", "F", "G"])
        precondition(seven.mode == .grid(columns: 3, rows: [["A"], ["B", "C", "D"], ["E", "F", "G"]]))
        let many = RoomGroupAvatarLayout(members: (1...12).map { "M\($0)" })
        precondition(many.members.count == 9)
        let deduped = RoomGroupAvatarLayout(members: ["A", "", "A", "B", "C"])
        precondition(deduped.members == ["A", "B", "C"])
        precondition(deduped.mode == .triangle(["A", "B", "C"]))

        // The signed-in owner uses the green portrait on every client.
        precondition(RoomPortraitIdentity.person("self") == "PersonGreen")
        let people = ["PersonCoral", "PersonSky", "PersonAmber", "PersonViolet", "PersonSilver"]
        for id in ["AR-1", "AR-2", "M1"] {
            let portrait = RoomPortraitIdentity.person(id)
            precondition(people.contains(portrait))
            precondition(portrait != RoomPortraitIdentity.person("self"))
        }

        // Service rows, categories and unread badges.
        let guide = RoomChat(id: RoomChat.guideID, title: "Pile In Bot · User guide", summary: "Hi, Casey!",
                             kind: .agent, time: nil, unreadCount: 1)
        precondition(guide.isService && guide.isAgentCategory && !guide.isGroupCategory && !guide.isPersonCategory)
        precondition(guide.unreadBadgeCount == 1)
        let community = RoomChat(id: RoomChat.communityID, title: "Might as Well", summary: "",
                                 kind: .group, time: nil, unreadCount: 1)
        precondition(community.isService && community.isGroupCategory)
        precondition(community.unreadBadgeCount == 1)
        let feedback = RoomChat(id: RoomChat.feedbackID, title: "Pile In Bot · Product feedback", summary: "",
                                kind: .agent, time: nil, unreadCount: 0)
        precondition(feedback.isService && feedback.unreadBadgeCount == nil)
        let cloud = RoomChat(id: RoomChat.cloudBotID, title: "Pile In Bot · Cloud", summary: "",
                             kind: .agent, time: nil, unreadCount: 2)
        precondition(cloud.isService && cloud.unreadBadgeCount == 2)
        precondition(cloud.preferenceKey == "agent/pile-in-ai")
        let cloudPage = try JSONDecoder().decode(RoomCloudPage.self, from: Data("""
        {"epoch":0,"hasMore":false,"hosted":{"providerLabel":"DeepSeek","version":"v1","remaining":3,"state":"ready"},
         "turns":[{"id":"first","text":"hello","createdAt":0,"status":"completed","reply":"hi","readVersion":1},
                  {"id":"next","text":"again","outgoingClientId":"abc","createdAt":1,"status":"queued"}]}
        """.utf8))
        let entries = cloudPage.turns.flatMap { $0.messages(owner: "Me", agent: cloud.title) }
        precondition(entries.map(\.id) == ["first/question", "first/reply", "next/question"])
        precondition(entries[1].isAgent && entries[1].text == "hi" && cloudPage.turns[1].working)
        var pending = RoomMessage(id: "ABC", text: "again", sender: "Me", isMine: true, time: nil, outgoingClientID: "ABC")
        precondition(cloudPage.confirms(pending))
        pending.outgoingClientID = "different"
        precondition(!cloudPage.confirms(pending))
        let groupThread = RoomChat(id: "workspace/pile-in-account/g", title: "Project", summary: "", kind: .agent,
                                   time: nil, unreadCount: 0, avatarMembers: ["self", "AR-1"],
                                   accountKind: "group")
        precondition(groupThread.isAccountGroup && groupThread.isGroupCategory && !groupThread.isAgentCategory)
        precondition(groupThread.unreadBadgeCount == nil)
        let humanThread = RoomChat(id: "workspace/pile-in-account/h", title: "Casey", summary: "", kind: .agent,
                                   time: nil, unreadCount: 0, accountKind: "human")
        precondition(humanThread.isAccountHuman && humanThread.isPersonCategory && !humanThread.isAgentCategory)
        let scoutThread = RoomChat(id: "workspace/pile-in-account/scout", title: "Pile In Bot", summary: "", kind: .agent,
                                   time: nil, unreadCount: 0, accountKind: "scout")
        precondition(scoutThread.isAgentCategory)

        // Account snapshot carries synced welcome state and ordered group members.
        let json = """
        {"accountWelcome": true, "welcomeSeen": ["community", "guide"],
         "ownedAgentThreads": {"threads": [{"sourceId": "pile-in-account", "id": "trip", "agentId": "pile-in-dialog",
           "title": "Trip", "accountKind": "group", "avatarMembers": ["self", "AR-1", "AR-2"]}]}}
        """
        let state = try JSONDecoder().decode(FriendState.self, from: Data(json.utf8))
        precondition(state.accountWelcome == true)
        precondition(state.welcomeSeen == ["community", "guide"])
        guard let thread = state.ownedAgentThreads?.threads.first else { preconditionFailure("missing thread") }
        precondition(thread.accountKind == "group")
        precondition(thread.avatarMembers == ["self", "AR-1", "AR-2"])

        // Older services omit the fields; decoding and memberwise defaults stay compatible.
        let older = try JSONDecoder().decode(FriendState.self, from: Data("""
        {"ownedAgentThreads": {"threads": [{"sourceId": "s", "id": "t", "agentId": "a", "title": "T"}]}}
        """.utf8))
        precondition(older.accountWelcome == nil && older.welcomeSeen == nil)
        precondition(older.ownedAgentThreads?.threads.first?.accountKind == nil)
        precondition(older.ownedAgentThreads?.threads.first?.avatarMembers == nil)
        let entry = RoomAccountWorkspaceThreadIndex.Entry(sourceId: "s", id: "t", agentId: "a", title: "T",
                                                          updatedAt: nil, readSequence: nil, readBaseline: nil,
                                                          accountKind: "group", avatarMembers: ["AR-1"])
        precondition(entry.accountKind == "group" && entry.avatarMembers == ["AR-1"])
        print("RoomSyncParityTest passed")
    }
}
