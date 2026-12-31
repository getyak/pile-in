import SwiftUI
import UIKit

struct RoomRootView: View {
    let store: RoomStore

    @Environment(\.scenePhase) private var scenePhase
    @State private var tab: RoomTab = .chats
    @State private var sheet: RoomSheet?
    @State private var chatPath: [RoomWorkspaceDestination] = []
    @State private var inboxPath: [RoomInboxDestination] = []
    @State private var pendingSentSession: UUID?
    @State private var agentPath: [RoomWorkspaceDestination] = []
    @State private var friendPath: [RoomWorkspaceDestination] = []
    @State private var openedChats: [String: RoomChat] = [:]
    @State private var drafts = RoomDraftEditor()
    @State private var agentExcerptDraft: RoomAgentExcerptDraft?
    @State private var matrix = RoomMatrixTransport()

    private struct DeviceOwner: Hashable {
        let owner: RoomMatrixOwner?
        let communityUserID: String?
    }

    var body: some View {
        Group {
            if store.isRestoringAccount {
                RoomRestoringView(store: store)
            } else if store.session == nil {
                RoomLoginView(store: store)
                    .id(store.serviceAddress)
            } else {
                TimelineView(.explicit(inboxRefreshDates)) { context in
                    workspace(at: context.date)
                }
            }
        }
        .tint(RoomTheme.accent)
        .task(id: store.session?.code) {
            guard store.session != nil else { return }
            // watchFriends already loaded the account. Start source discovery without a second state read.
            restoreChatIfAvailable()
            await store.refreshCompanions()
            guard !Task.isCancelled, scenePhase == .active else { return }
            restoreChatIfAvailable()
            store.finishChatReturn()
        }
        .task(id: store.session?.code) { await store.boundInitialPlaceholder() }
        .task(id: DeviceOwner(owner: store.matrixOwner, communityUserID: store.communityUserID)) {
            let owner = store.matrixOwner
            await matrix.restore(owner: owner)
            if let owner, store.matrixOwner == owner, store.officialAccount, store.communityUserID != nil,
               !matrix.autoConnectPaused(owner: owner),
               store.communityRoomID != nil, store.canConnectManagedMatrix,
               matrix.account == nil, !matrix.hasSavedAccount, !Task.isCancelled {
                await store.connectManagedMatrix(matrix, owner: owner)
            }
        }
        .onChange(of: store.accountSessionID) { _, _ in
            matrix.closeTextFilePreview()
            sheet = nil
            chatPath.removeAll()
            inboxPath.removeAll()
            pendingSentSession = nil
            friendPath.removeAll()
            agentPath.removeAll()
            openedChats.removeAll()
            drafts.reset()
            agentExcerptDraft = nil
            tab = .chats
        }
        .onChange(of: visibleDeviceID, initial: true) { _, id in store.visibleDeviceChatID = id }
        .onChange(of: communityJoined, initial: true) { _, joined in store.updateCommunityJoined(joined) }
        .onChange(of: store.returningChat?.id) { _, _ in restoreChatIfAvailable() }
        .onChange(of: tab != .chats || !chatPath.isEmpty || sheet != nil) { _, navigating in
            if navigating { store.finishChatReturn() }
        }
        .onChange(of: scenePhase) { previous, phase in
            if previous == .active {
                let current = tab == .chats ? chatPath.last : tab == .friends ? friendPath.last : tab == .agents ? agentPath.last : nil
                store.saveBackgroundChat(current?.chatID)
            } else if phase == .active, store.session != nil {
                restoreChatIfAvailable()
                store.saveBackgroundChat(nil)
            }
            if phase != .active {
                matrix.closeTextFilePreview()
                if agentExcerptDraft?.submission == nil { agentExcerptDraft = nil }
            }
        }
        .onChange(of: agentExcerptDraft.map { draft in
            store.isCurrentAgentExcerptRoute(draft.route) && (draft.submission != nil || isExcerptVisible(draft.route))
        }) { _, current in
            if current == false { agentExcerptDraft = nil }
        }
        .task(id: agentExcerptDraft?.route.id) {
            guard let route = agentExcerptDraft?.route else { return }
            do {
                try await Task.sleep(for: .seconds(max(0, route.target.validUntil.timeIntervalSinceNow)))
                clearExcerptDraft(route)
            } catch {}
        }
        .onChange(of: store.incomingIntroduction, initial: true) { _, card in
            guard let card else { return }
            store.clearIncomingIntroduction()
            sheet = .introduction(card)
        }
        .onChange(of: store.incomingContact, initial: true) { _, route in
            guard let route, store.accountSessionID == route.sessionID else { return }
            store.clearIncomingContact()
            sheet = nil
            friendPath = [.contact(route)]
            tab = .friends
        }
        .onChange(of: store.incomingInvite, initial: true) { _, invite in
            if let invite { sheet = .incomingInvite(invite) }
        }
        .onChange(of: store.incomingSharedCard, initial: true) { _, preview in
            if let preview { sheet = .sharedCard(preview) }
        }
        .onChange(of: store.sentAgentRequestsRevision) { _, revision in
            guard revision != nil, pendingSentSession == store.accountSessionID else { return }
            openSentRequests()
        }
        .onOpenURL { url in
            store.finishChatReturn()
            if url == SentRequestAttributes.url {
                if store.isRestoringAccount {
                    pendingSentSession = store.accountSessionID
                } else {
                    openSentRequests()
                }
                return
            }
            pendingSentSession = nil
            Task {
                if let routeID = AgentRunActivityAttributes.routeID(for: url) {
                    if let chat = await store.openAgentRunActivity(routeID) { showChat(chat) }
                } else if store.session != nil, RoomMatrixFriendAddress.peer(in: url.absoluteString) != nil {
                    sheet = .matrixInvite(url.absoluteString)
                } else {
                    await store.handleIncomingURL(url)
                }
            }
        }
        .onChange(of: store.noticeFocus, initial: true) { _, notice in
            if let notice, store.claimNoticeFocus(notice) { showNotice(notice) }
        }
        .alert("Pile In", isPresented: Binding(
            get: { store.errorMessage != nil },
            set: { if !$0 { store.errorMessage = nil } }
        )) {
            Button("OK", role: .cancel) { store.errorMessage = nil }
        } message: {
            Text(store.errorMessage ?? "")
        }
    }

    private var inboxRefreshDates: [Date] {
        let now = Date()
        let pendingExpiry = store.receivedAgentInvitations
            .filter { $0.status == .pending }
            .compactMap(\.shareExpiresAt)
            .filter { $0 > now }
        return [now] + Set(pendingExpiry).sorted()
    }

    private var welcome: RoomAgentWelcome {
        RoomAgentWelcome(browse: store.agents.isEmpty ? nil : { tab = .agents },
                         connect: { sheet = .computer }, shared: { sheet = .sharedCard(nil) },
                         friend: { sheet = .addFriend })
    }

    private var communityJoined: Bool {
        guard store.officialAccount, let roomID = store.communityRoomID,
              let owner = store.matrixOwner, matrix.owner == owner,
              let userID = store.communityUserID, matrix.account?.userId == userID,
              matrix.hasSynced else { return false }
        return matrix.rooms.contains { $0.id == roomID && $0.kind == .standard }
    }

    private func workspace(at now: Date) -> some View {
        let pendingRequests = store.approvals.filter(\.isRoomPending)
        let invitationCount = store.pendingReceivedAgentCount(at: now)
        return TabView(selection: $tab) {
            Tab("Chats", systemImage: "bubble.left.and.bubble.right", value: RoomTab.chats) {
                NavigationStack(path: Binding(get: { chatPath }, set: { path in
                    if path.count > chatPath.count, case .chat(let visit) = path.last { store.beganOpening(visit.chatID) }
                    chatPath = path
                })) {
                    VStack(spacing: 0) {
                        RoomChatList(store: store, matrix: matrix, isActive: tab == .chats && chatPath.isEmpty,
                                     welcome: welcome,
                                     openChat: showChat,
                                     openGuide: {
                                         store.markWelcomeSeen("guide")
                                         if chatPath.last != .guide { chatPath.append(.guide) }
                                     },
                                     openRoom: { chatPath.append(.encryptedRoom($0, store.accountSessionID)) },
                                     openEncryptedChats: { chatPath.append(.encryptedChats($0)) })
                    }
                    .toolbar {
                        RoomHeaderActions(compose: { sheet = .compose }, scan: { sheet = .scan }, account: { sheet = .account })
                    }
                    .navigationDestination(for: RoomWorkspaceDestination.self) { destination in
                        workspaceDestination(destination, in: .chats, path: $chatPath)
                    }
                }
            }
            Tab("Agents", systemImage: "terminal", value: RoomTab.agents) {
                NavigationStack(path: $agentPath) {
                    RoomAgentList(store: store, openChat: showChat, welcome: welcome)
                        .toolbar {
                            RoomHeaderActions(addAgent: { sheet = .computer }, openAgentLink: { sheet = .sharedCard(nil) },
                                              account: { sheet = .account })
                        }
                        .navigationDestination(for: RoomWorkspaceDestination.self) { destination in
                            workspaceDestination(destination, in: .agents, path: $agentPath)
                        }
                }
            }
            Tab("Inbox", systemImage: "tray", value: RoomTab.inbox) {
                NavigationStack(path: $inboxPath) {
                    RoomInboxView(store: store, pendingRequests: pendingRequests, invitationCount: invitationCount, navigate: { destination in
                        if case .request(let approval) = destination { sheet = .review(approval) }
                        else { inboxPath.append(destination) }
                    }) {
                        agentPath = [.agentInvitations]
                        tab = .agents
                    }
                        .toolbar {
                            RoomHeaderActions(account: { sheet = .account })
                        }
                        .navigationDestination(for: RoomInboxDestination.self) { destination in
                            switch destination {
                            case .request(let approval):
                                RoomApprovalView(store: store, initialApproval: approval, openChat: showChat)
                            case .history:
                                RoomInboxHistoryView(store: store)
                            case .sentRequests:
                                RoomSentAgentRequestsView(store: store, sessionID: store.accountSessionID, openChat: showChat)
                                    .id(store.accountSessionID)
                            }
                        }
                }
            }
            .badge(pendingRequests.count + invitationCount)
            Tab("Friends", systemImage: "person.2", value: RoomTab.friends) {
                NavigationStack(path: $friendPath) {
                    VStack(spacing: 0) {
                        RoomFriendsList(store: store, matrix: matrix, openChat: showChat, addFriend: { sheet = .addFriend },
                                        openContact: { friendPath.append(.contact($0)) },
                                        openMatrixContact: showMatrixContact)
                    }
                    .toolbar {
                        RoomHeaderActions(addFriend: { sheet = .addFriend }, scan: { sheet = .scan },
                                          friendCode: { sheet = .friendCode }, account: { sheet = .account })
                    }
                    .navigationDestination(for: RoomWorkspaceDestination.self) { destination in
                        workspaceDestination(destination, in: .friends, path: $friendPath)
                    }
                }
            }
        }
        .accessibilityIdentifier("room-tabs")
        // Use one presentation route so a push, account change or verified contact also dismisses Scan.
        .fullScreenCover(isPresented: Binding(
            get: { sheet?.isScanner == true },
            set: { if !$0 && sheet?.isScanner == true { sheet = nil } }
        )) {
            RoomAddFriendView(store: store, matrix: matrix, opensScanner: true, openMatrixContact: showMatrixContact)
        }
        .sheet(item: Binding(
            get: { sheet?.isScanner == true ? nil : sheet },
            set: { if sheet?.isScanner != true { sheet = $0 } }
        )) { target in
            switch target {
            case .review(let approval):
                NavigationStack {
                    RoomApprovalView(store: store, initialApproval: approval, openChat: showChat)
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) {
                                Button("Close", systemImage: "xmark") { sheet = nil }
                                    .accessibilityIdentifier("room-approval-close")
                            }
                        }
                }
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
            case .compose:
                RoomNewChatView(store: store, openChat: showChat, addFriend: { sheet = .addFriend },
                                addSource: { sheet = .computer }, inviteAgent: { sheet = .sharedCard(nil) }, createGroup: { sheet = .createGroup })
            case .createGroup:
                RoomCreateGroupView(store: store, openChat: showChat)
            case .account:
                RoomAccountView(store: store, matrix: matrix, openChat: showChat)
            case .addFriend, .scan:
                RoomAddFriendView(store: store, matrix: matrix, openMatrixContact: showMatrixContact)
            case .matrixInvite(let address):
                RoomAddFriendView(store: store, matrix: matrix, initialInput: address, openMatrixContact: showMatrixContact)
            case .friendCode:
                RoomFriendCodeView(store: store) { sheet = nil }
            case .introduction(let card):
                RoomIntroductionView(card: card) {
                    if card.code == store.session?.code {
                        sheet = .account
                    } else if let origin = RoomHTTP.origin(store.serviceAddress),
                              let contact = RoomContactShareLink.make(code: card.code, origin: origin) {
                        Task { await store.handleIncomingURL(contact) }
                    }
                }
            case .incomingInvite(let invite):
                RoomIncomingInviteView(store: store, invite: invite)
            case .computer:
                RoomComputerSetup(store: store, openChat: showChat) {
                    sheet = nil
                    tab = .agents
                }
            case .source:
                RoomSourceView(store: store, openChat: showChat)
            case .sharedCard(let preview):
                RoomSharedCardView(store: store, initialPreview: preview, openChat: showChat)
            }
        }
    }

    @ViewBuilder
    private func workspaceDestination(_ destination: RoomWorkspaceDestination, in owner: RoomTab,
                                      path: Binding<[RoomWorkspaceDestination]>) -> some View {
        let isActive = tab == owner && path.wrappedValue.last == destination
        switch destination {
        case .agentInvitations:
            RoomAgentInvitations(store: store)
        case .guide:
            RoomAccountGuideView(store: store,
                                 connect: { sheet = .computer },
                                 openAgents: {
                                     path.wrappedValue.removeAll()
                                     sheet = nil
                                     tab = .agents
                                 },
                                 openCommunity: {
                                     guard store.officialAccount, let roomID = store.communityRoomID else { return }
                                     store.beganOpening(roomID)
                                     path.wrappedValue.append(.encryptedRoom(roomID, store.accountSessionID))
                                 },
                                 addFriend: { sheet = .addFriend },
                                 openFeedback: {
                                     guard let chat = store.feedbackChat else { return }
                                     showChat(chat)
                                 })
        case .encryptedRoom(let roomID, let sessionID):
            if sessionID == store.accountSessionID, let owner = store.matrixOwner, matrix.owner == owner {
                if store.officialAccount, store.communityRoomID == roomID,
                   let userID = store.communityUserID, matrix.account?.userId == userID,
                   matrix.hasSynced, let room = matrix.rooms.first(where: { $0.id == roomID && $0.kind == .standard }) {
                    RoomMatrixChatView(matrix: matrix, owner: owner, room: room, store: store)
                        .id(roomID)
                        .task(id: isActive) {
                            guard isActive else { return }
                            store.markWelcomeSeen("community")
                        }
                } else if matrix.isBusy || (matrix.account != nil && !matrix.hasSynced && !matrix.initialSyncFailed && matrix.errorMessage == nil) {
                    ProgressView().accessibilityIdentifier("room-group-connecting")
                } else {
                    ContentUnavailableView {
                        Label("Encrypted chats unavailable", systemImage: "lock")
                    } actions: {
                        Button("Retry") {
                            Task {
                                guard sessionID == store.accountSessionID, store.matrixOwner == owner else { return }
                                if matrix.account != nil && (matrix.account?.userId != store.communityUserID || matrix.initialSyncFailed) {
                                    sheet = .account
                                } else if matrix.hasSavedAccount || matrix.account != nil {
                                    await matrix.refreshContacts(owner: owner)
                                } else {
                                    await store.connectManagedMatrix(matrix, owner: owner)
                                }
                            }
                        }.accessibilityIdentifier("room-group-retry")
                    }
                }
            } else {
                ContentUnavailableView("Encrypted chats unavailable", systemImage: "lock")
            }
        case .chat(let visit):
            let id = visit.chatID
            if let chat = chatForDestination(id) {
                let contact = RoomContactRoute(code: id, sessionID: store.accountSessionID)
                let excerpt = agentExcerptDraft.flatMap { $0.route.target.chatID == id ? $0.route : nil }
                let draftAccess = excerpt == nil ? store.draftAccess(in: chat) : nil
                let activeDraft = isActive && scenePhase == .active ? draftAccess : nil
                let draftRefresh = DraftRefresh(access: activeDraft, revision: store.friendsTimelineGeneration)
                let canOpenContact = chat.kind == .friend && store.contactProfile(for: contact)?.relationship.canMessage == true
                RoomChatView(store: store, chat: chat, isActiveChat: isActive,
                             allowReadObservation: isActive && sheet == nil && store.errorMessage == nil,
                             manualUnreadAtOpen: visit.manualUnread,
                             openContact: canOpenContact ? {
                                 guard tab == owner, path.wrappedValue.last == destination,
                                       store.contactProfile(for: contact)?.relationship.canMessage == true else { return }
                                 follow(.contact(contact), in: path)
                             } : nil,
                             openProfile: { id, isAgent in
                                 guard tab == owner, path.wrappedValue.last == destination else { return }
                                 if isAgent {
                                     guard chat.kind == .agent, chat.agentID == id else { return }
                                     follow(.agent(id, store.accountSessionID), in: path)
                                 } else {
                                     let route = RoomContactRoute(code: id, sessionID: store.accountSessionID)
                                     guard store.contactProfile(for: route) != nil else { return }
                                     follow(.contact(route), in: path)
                                 }
                             },
                             openDeviceAgent: { agent, text in
                                 let login = store.accountSessionID
                                 Task {
                                     guard store.deviceAgents(id).contains(agent), let target = await store.openAgent(agent),
                                           login == store.accountSessionID, tab == owner, path.wrappedValue.last == destination,
                                           store.deviceAgents(id).contains(where: { $0.id == agent.id }),
                                           target.agentID == agent.id else { return }
                                     if !text.isEmpty {
                                         drafts.append(text, chatID: target.id, access: store.draftAccess(in: target), store: store)
                                     }
                                     openedChats[target.id] = target
                                     follow(.chat(.init(target, store: store)), in: path)
                                 }
                             },
                             stageForward: { target, text in
                                 guard tab == owner, path.wrappedValue.last == destination, sheet == nil,
                                       scenePhase == .active, agentExcerptDraft?.route.target.chatID != target.id,
                                       store.canStageForward(to: target) else { return false }
                                 let limit = target.kind == .agent && !target.id.hasPrefix("shared/") ? 30_000 : 4_000
                                 guard drafts.append(text, chatID: target.id, access: store.draftAccess(in: target),
                                                     store: store, limit: limit) else { return false }
                                 openedChats[target.id] = target
                                 follow(.chat(.init(target, store: store)), in: path)
                                 return true
                             },
                             excerpt: excerpt,
                             stageExcerpt: { route, text in
                                 guard tab == owner, path.wrappedValue.last == destination, sheet == nil,
                                       scenePhase == .active, agentExcerptDraft == nil,
                                       route.origin.chatID == id, store.isCurrentAgentExcerptRoute(route),
                                       let target = chatForDestination(route.target.chatID),
                                       let prepared = RoomAgentExcerptDraft(route: route, excerpt: text,
                                           previousDraft: drafts.draft(for: route.target.chatID).text) else { return false }
                                 agentExcerptDraft = prepared
                                 path.wrappedValue.append(.chat(.init(target, store: store)))
                                 return true
                             },
                             isExcerptActive: { route in
                                 tab == owner && path.wrappedValue.last == destination && isExcerptVisible(route)
                             },
                             clearExcerpt: clearExcerptDraft,
                             excerptSubmission: Binding(
                                get: { excerpt != nil && agentExcerptDraft?.route == excerpt ? agentExcerptDraft?.submission : nil },
                                set: { if excerpt != nil && agentExcerptDraft?.route == excerpt { agentExcerptDraft?.submission = $0 } }
                             ),
                             draftActions: drafts.actions(for: id, access: draftAccess, store: store),
                             draft: draftBinding(for: id, excerpt: excerpt))
                    .id(visit)
                    .task(id: draftRefresh) {
                        if let activeDraft { drafts.refresh(activeDraft, store: store) }
                    }
            } else {
                ContentUnavailableView("Chat unavailable", systemImage: "bubble.left")
            }
        case .agent(let id, let session):
            if session == store.accountSessionID, let agent = store.agents.first(where: { $0.id == id }) {
                let origin = path.wrappedValue.dropLast().last?.chatID.flatMap { chatForDestination($0) }
                RoomAgentDetailView(store: store, agent: agent, originatingChat: origin) { chat in
                    guard session == store.accountSessionID, tab == owner, path.wrappedValue.last == destination else { return }
                    openedChats[chat.id] = chat
                    follow(.chat(.init(chat, store: store)), in: path)
                }
            } else {
                ContentUnavailableView("This workspace conversation is unavailable.", systemImage: "person.crop.circle")
            }
        case .contact(let route):
            RoomContactAgentsView(store: store, route: route, isActive: isActive) { chat in
                guard tab == owner, path.wrappedValue.last == destination,
                      store.contactProfile(for: route) != nil else { return }
                openedChats[chat.id] = chat
                follow(.chat(.init(chat, store: store)), in: path)
            } openFeaturedAgent: { url, relationship in
                @MainActor func isCurrent() -> Bool {
                    !Task.isCancelled && tab == owner && path.wrappedValue.last == destination && sheet == nil &&
                        scenePhase == .active && store.contactProfile(for: route)?.relationship == relationship
                }
                guard isCurrent() else { return }
                let preview = await store.previewSharedCard(url.absoluteString, reportError: { message in
                    if isCurrent() { store.errorMessage = message }
                })
                if let preview, preview.isPublic, isCurrent() { sheet = .sharedCard(preview) }
            }
        case .encryptedChats(let owner):
            if store.matrixOwner == owner, matrix.owner == owner, matrix.account != nil {
                RoomMatrixRoomList(matrix: matrix, owner: owner, store: store)
            } else {
                ContentUnavailableView("Encrypted chats unavailable", systemImage: "lock")
            }
        case .matrixContact(let peer, let owner, let sessionID):
            if store.accountSessionID == sessionID, store.matrixOwner == owner,
               let room = matrix.verifiedContact(for: peer, owner: owner) {
                RoomMatrixContactView(store: store, matrix: matrix, owner: owner, room: room)
            } else {
                ContentUnavailableView("Contact unavailable", systemImage: "person.crop.circle")
            }
        }
    }

    private func follow(_ destination: RoomWorkspaceDestination, in path: Binding<[RoomWorkspaceDestination]>) {
        // The contact's Message button (or the DM's Contact details) can return to the adjacent screen.
        let previous = path.wrappedValue.dropLast().last
        if previous == destination || (destination.chatID != nil && previous?.chatID == destination.chatID) {
            path.wrappedValue.removeLast()
        } else {
            path.wrappedValue.append(destination)
        }
    }

    private func restoreChatIfAvailable() {
        guard scenePhase == .active, tab == .chats, chatPath.isEmpty, sheet == nil,
              pendingSentSession == nil, store.noticeFocus == nil,
              let chat = store.returningChat else { return }
        store.finishChatReturn()
        showChat(chat)
    }

    private func showChat(_ chat: RoomChat) {
        store.beganOpening(chat.id)
        openedChats[chat.id] = chat
        chatPath = [.chat(.init(chat, store: store))]
        sheet = nil
        tab = .chats
    }

    private func showMatrixContact(_ peer: String) {
        guard let owner = store.matrixOwner, matrix.verifiedContact(for: peer, owner: owner) != nil else { return }
        friendPath = [.matrixContact(peer, owner: owner, sessionID: store.accountSessionID)]
        sheet = nil
        tab = .friends
    }

    private func chatForDestination(_ id: String) -> RoomChat? {
        if id == RoomChat.cloudBotID { return store.cloudBotChat }
        if id == RoomChat.feedbackID { return store.feedbackChat }
        if let device = store.deviceChats.first(where: { $0.id == id }) { return device }
        if let chat = store.chats.first(where: { $0.id == id }) { return chat }
        if store.friends.contains(where: { $0.id == id }) { return openedChats[id] }
        return nil
    }

    private func openSentRequests() {
        pendingSentSession = nil
        guard store.session != nil, store.sentAgentRequestsRevision != nil else { return }
        sheet = nil
        tab = .inbox
        inboxPath = [.sentRequests]
    }

    private var visibleDeviceID: String? {
        guard scenePhase == .active, sheet == nil else { return nil }
        let id = (tab == .chats ? chatPath.last : tab == .friends ? friendPath.last : tab == .agents ? agentPath.last : nil)?.chatID
        return id?.hasPrefix("DV-") == true ? id : nil
    }

    private func showNotice(_ notice: RoomPushNotice) {
        pendingSentSession = nil
        guard store.session != nil else { return }
        switch notice.kind {
        case "registration":
            sheet = nil
            tab = .chats
            if let chat = store.feedbackChat { showChat(chat) }
        case "request-result":
            openSentRequests()
        case "approval":
            guard let approval = store.approval(for: notice) else { return }
            sheet = nil
            tab = .inbox
            inboxPath = [.request(approval)]
        case "friend", "group", "device":
            sheet = nil
            tab = .chats
            chatPath.removeAll()
            if let chat = store.chat(for: notice) { showChat(chat) }
        default:
            break
        }
    }

    private func clearExcerptDraft(_ route: RoomAgentExcerptRoute) {
        if agentExcerptDraft?.route == route { agentExcerptDraft = nil }
    }

    private func isExcerptVisible(_ route: RoomAgentExcerptRoute) -> Bool {
        let active = tab == .chats ? chatPath.last : tab == .friends ? friendPath.last : tab == .agents ? agentPath.last : nil
        return agentExcerptDraft?.route == route && active?.chatID == route.target.chatID &&
            sheet == nil && scenePhase == .active && store.isCurrentAgentExcerptRoute(route)
    }

    private struct DraftRefresh: Hashable {
        let access: RoomDraftAccess?
        let revision: Int
    }

    private func draftBinding(for id: String, excerpt: RoomAgentExcerptRoute?) -> Binding<String> {
        Binding(
            get: {
                guard let excerpt else {
                    return agentExcerptDraft?.route.target.chatID == id ? "" : drafts.draft(for: id).text
                }
                guard isExcerptVisible(excerpt) else { return "" }
                return agentExcerptDraft?.text ?? ""
            },
            set: { value in
                guard let excerpt else {
                    if agentExcerptDraft?.route.target.chatID != id {
                        drafts.edit(value, chatID: id, access: chatForDestination(id).flatMap { store.draftAccess(in: $0) }, store: store)
                    }
                    return
                }
                guard isExcerptVisible(excerpt) else { return }
                if value.isEmpty { clearExcerptDraft(excerpt) }
                else { agentExcerptDraft?.text = value }
            }
        )
    }
}

private struct RoomChatVisit: Hashable {
    let chatID: String
    let manualUnread: RoomConversationOpenRead?

    @MainActor
    init(_ chat: RoomChat, store: RoomStore) {
        chatID = chat.id
        manualUnread = store.manualUnreadAtOpen(chat)
    }
}

private enum RoomWorkspaceDestination: Hashable {
    case agentInvitations
    case guide
    case encryptedRoom(String, UUID)
    case chat(RoomChatVisit)
    case contact(RoomContactRoute)
    case agent(String, UUID)
    case encryptedChats(RoomMatrixOwner)
    case matrixContact(String, owner: RoomMatrixOwner, sessionID: UUID)

    var chatID: String? {
        if case .chat(let visit) = self { return visit.chatID }
        return nil
    }
}

private enum RoomInboxDestination: Hashable {
    case request(RoomApproval)
    case history
    case sentRequests
}

private enum RoomTab: Hashable {
    case chats
    case agents
    case inbox
    case friends
}

private enum RoomSheet: Identifiable {
    case review(RoomApproval)
    case compose
    case createGroup
    case account
    case addFriend
    case scan
    case matrixInvite(String)
    case friendCode
    case introduction(RoomAgentIntroduction)
    case incomingInvite(RoomInvitePreview)
    case sharedCard(RoomSharedPreview?)
    case source
    case computer

    var isScanner: Bool {
        if case .scan = self { return true }
        return false
    }

    var id: String {
        switch self {
        case .review(let approval): "review-" + approval.id
        case .compose: "compose"
        case .createGroup: "createGroup"
        case .account: "account"
        case .addFriend: "addFriend"
        case .scan: "scan"
        case .matrixInvite(let address): "matrix-invite-\(address)"
        case .friendCode: "friendCode"
        case .introduction(let card): card.url.absoluteString
        case .incomingInvite(let invite): "invite-\(invite.code)"
        case .computer: "computer"
        case .source: "source"
        case .sharedCard: "sharedCard"
        }
    }
}

private struct RoomHeaderActions: ToolbarContent {
    var compose: (() -> Void)?
    var addFriend: (() -> Void)?
    var scan: (() -> Void)?
    var friendCode: (() -> Void)?
    var addAgent: (() -> Void)?
    var openAgentLink: (() -> Void)?
    let account: () -> Void

    var body: some ToolbarContent {
        ToolbarItemGroup(placement: .topBarTrailing) {
            if let compose {
                Button("New chat", systemImage: "square.and.pencil", action: compose)
                    .accessibilityIdentifier("room-compose")
            }
            if let addFriend {
                Button("Add a friend", systemImage: "person.badge.plus", action: addFriend)
                    .accessibilityIdentifier("room-add-friend")
            }
            if let addAgent, let openAgentLink {
                Menu("Add Agent", systemImage: "plus") {
                    Button("Add my Agent", systemImage: "laptopcomputer", action: addAgent)
                        .accessibilityIdentifier("room-add-own-agent")
                    Button("Invite an Agent", systemImage: "link.badge.plus", action: openAgentLink)
                        .accessibilityIdentifier("room-invite-agent")
                }
                .accessibilityIdentifier("room-add-agent")
            }
            Menu("More actions", systemImage: "ellipsis") {
                if let scan {
                    Button("Scan", systemImage: "qrcode.viewfinder", action: scan)
                        .accessibilityIdentifier("room-scan")
                }
                if let friendCode {
                    Button("My friend code", systemImage: "qrcode", action: friendCode)
                        .accessibilityIdentifier("room-my-qr")
                }
                Button("Settings", systemImage: "gearshape", action: account)
                    .accessibilityIdentifier("room-account")
            }
            .accessibilityIdentifier("room-tab-more")
        }
    }
}

private struct RoomChatList: View {
    let store: RoomStore
    let matrix: RoomMatrixTransport
    let isActive: Bool
    let welcome: RoomAgentWelcome
    let openChat: (RoomChat) -> Void
    let openGuide: () -> Void
    let openRoom: (String) -> Void
    let openEncryptedChats: (RoomMatrixOwner) -> Void

    @State private var directory = RoomChatDirectoryFilter()
    @State private var share: Share?

    private enum Share: Identifiable {
        case agent(RoomAgent)
        case contact(String, URL)

        var id: String {
            switch self {
            case .agent(let agent): agent.id
            case .contact(_, let url): url.absoluteString
            }
        }
    }

    private var matrixContactOwner: RoomMatrixOwner? {
        guard let owner = store.matrixOwner, matrix.owner == owner, matrix.account != nil else { return nil }
        return owner
    }

    var body: some View {
        let results = directory.results(in: store.chats + store.serviceChats,
                                        archived: { store.organization(of: $0)?.archived == true },
                                        workspace: { store.directoryWorkspace(for: $0) },
                                        title: { store.displayTitle(for: $0) })
        let chats = results.rows.sorted { store.dialogPrecedes($0, $1) }
        let pinned = directory.isDefault
            ? chats.filter { store.organization(of: $0)?.pinned == true }
            : []
        let pinnedIDs = Set(pinned.map(\.id))
        List {
            if let selection = activeChatFilter {
                RoomActiveFilter(selection: selection) {
                    directory.clearFilters()
                }
                .roomActiveFilterRow()
            }
            if directory.isDefault, store.currentDevice != nil || !store.deviceChats.isEmpty {
                RoomDevicePicker(store: store, openChat: openChat)
                    .listRowInsets(EdgeInsets(top: 3, leading: 14, bottom: 8, trailing: 14))
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            }
            if !pinned.isEmpty {
                RoomPinnedGrid {
                    ForEach(pinned) { chat in
                        RoomPinnedButton(title: store.displayTitle(for: chat), actions: chatActions(chat, pins: pinned),
                                         primaryAction: { openServiceOrChat(chat) }) {
                            RoomPinnedIdentity(name: store.displayTitle(for: chat), unread: chat.readAccessibilityValue, unreadCount: chat.unreadBadgeCount,
                                               presence: chat.directoryPresence) {
                                if chat.id == RoomChat.feedbackID { FeedbackPortrait() }
                                else if chat.id == RoomChat.guideID || chat.id == RoomChat.cloudBotID { RoomGuidePortrait(size: RoomDirectoryMetrics.pinnedPortraitSize) }
                                else { RoomAvatar(name: chat.title, kind: chat.avatarKind, size: RoomDirectoryMetrics.pinnedPortraitSize,
                                                 content: store.avatar(for: chat), store: store) }
                            }
                        }
                        .buttonStyle(.plain)
                        .task(id: isActive) {
                            if isActive { await store.prepareChat(chat) }
                        }
                        .accessibilityIdentifier("room-chat-pinned-\(chat.id)")
                    }
                }
                .accessibilityIdentifier("room-chat-pinned")
                .roomPinnedListRow()
            }
            Group {
                if chats.isEmpty {
                    empty(canExpand: results.canExpand)
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                } else {
                    if showsInlineWelcome {
                        welcome
                            .listRowSeparator(.hidden)
                            .listRowBackground(Color.clear)
                    }
                    ForEach(chats.filter { !pinnedIDs.contains($0.id) }) { chat in
                        chatRow(chat)
                    }
                }
                if store.receivedChatCursor != nil {
                    Button {
                        Task { await store.loadMoreReceivedChats() }
                    } label: {
                        if store.loadingMoreReceivedChats {
                            ProgressView().frame(minHeight: RoomDirectoryMetrics.rowHeight)
                        } else {
                            RoomDirectoryActionLabel(title: "More shared chats", symbol: "arrow.down")
                        }
                    }
                    .disabled(store.loadingMoreReceivedChats)
                    .roomDirectoryListRow()
                    .accessibilityIdentifier("room-shared-chats-more")
                }
            }
        }
        .roomList()
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $directory.search, placement: .toolbar, prompt: "Search chats")
        .searchToolbarBehavior(.minimize)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) { chatFilterMenu }
        }
        .refreshable { await store.refresh() }
        .sheet(item: $share) { selection in
            switch selection {
            case .agent(let agent): RoomAgentSharingView(store: store, agent: agent)
            case .contact(let name, let url): RoomContactSharingView(name: name, url: url, encrypted: false)
            }
        }
        .onChange(of: store.accountSessionID) {
            share = nil
            directory = RoomChatDirectoryFilter()
        }
        .accessibilityIdentifier("room-chat-list")
    }

    private var activeChatFilter: String? {
        guard directory.showsArchived || directory.scope != .all else { return nil }
        let archive = directory.showsArchived ? String(localized: "Archived chats") : nil
        let scope = directory.scope != .all ? String(localized: String.LocalizationValue(directory.scope.rawValue)) : nil
        return [archive, scope].compactMap { $0 }.formatted(.list(type: .and))
    }

    private var chatFilterMenu: some View {
        RoomDirectoryFilterMenu(active: activeChatFilter != nil, value: activeChatFilter ?? String(localized: "All")) {
            Picker("Chat type", selection: $directory.scope) {
                ForEach(RoomChatFilter.allCases) { option in
                    Text(LocalizedStringKey(option.rawValue)).tag(option)
                        .accessibilityIdentifier("room-chat-scope-\(option.rawValue.lowercased())")
                }
            }
            if store.hasArchivedConversations || directory.showsArchived {
                Button {
                    directory = RoomChatDirectoryFilter(showsArchived: !directory.showsArchived)
                } label: {
                    Label(LocalizedStringKey(directory.showsArchived ? "All chats" : "Archived chats"),
                          systemImage: directory.showsArchived ? "tray" : "archivebox")
                }
                .accessibilityIdentifier("room-chat-archive")
            }
            if let owner = matrixContactOwner {
                Button("Encrypted chats", systemImage: "lock") {
                    if matrixContactOwner == owner { openEncryptedChats(owner) }
                }
                .accessibilityIdentifier("room-matrix-chats")
            }
        }
        .accessibilityIdentifier("room-chat-filter")
    }

    private var showsInlineWelcome: Bool {
        directory.isDefault && store.chats.isEmpty &&
            !(store.busy || store.checkingInitialDirectory)
    }

    private func openServiceOrChat(_ chat: RoomChat) {
        if chat.id == RoomChat.communityID {
            if let roomID = store.communityRoomID { store.beganOpening(roomID); openRoom(roomID) }
        } else if chat.id == RoomChat.guideID {
            openGuide()
        } else {
            openChat(chat)
        }
    }

    private func chatRow(_ chat: RoomChat) -> some View {
        let preference = store.organization(of: chat)
        let previewRequest = isActive && !chat.isService ? store.chatPreviewRequest(for: chat) : nil
        return Group {
            if chat.id == RoomChat.communityID || chat.id == RoomChat.guideID {
                Button { openServiceOrChat(chat) } label: {
                    RoomChatRow(chat: chat, store: store, muted: preference?.muted == true)
                }.buttonStyle(.plain)
            } else {
                NavigationLink(value: RoomWorkspaceDestination.chat(.init(chat, store: store))) {
                    RoomChatRow(chat: chat, store: store, muted: preference?.muted == true)
                }
            }
        }
        .roomDirectoryGroupedRow()
        .accessibilityValue([chat.readAccessibilityValue, chat.directoryPresence?.label].compactMap { $0 }.formatted(.list(type: .and)))
        .accessibilityIdentifier(chat.id == RoomChat.feedbackID ? "room-feedback-contact" : "room-chat-\(chat.id)")
        .roomRowActions(chatActions(chat))
        .task(id: isActive) {
            if isActive { await store.prepareChat(chat) }
        }
        .task(id: previewRequest) {
            if let previewRequest { await store.loadChatPreview(previewRequest) }
        }
    }

    private func chatActions(_ chat: RoomChat, pins: [RoomChat] = []) -> [RoomRowAction] {
        let sessionID = store.accountSessionID
        var actions: [RoomRowAction] = []
        if let preference = store.organization(of: chat), !store.organizationPending(for: chat) {
            actions.append(.pin("room-chat-pin", pinned: preference.pinned) {
                Task { await store.organize(chat, field: .pinned, value: !preference.pinned, sessionID: sessionID) }
            })
            if store.canMovePins, let index = pins.firstIndex(where: { $0.id == chat.id }) {
                for offset in [-1, 1] where pins.indices.contains(index + offset) {
                    guard let other = store.organization(of: pins[index + offset]) else { continue }
                    actions.append(.init(id: offset < 0 ? "room-pin-earlier" : "room-pin-later",
                                         title: offset < 0 ? "Move earlier" : "Move later",
                                         symbol: offset < 0 ? "arrow.up" : "arrow.down") {
                        Task { await store.swapPins(preference, other, sessionID: sessionID) }
                    })
                }
            }
            actions.append(.archive("room-chat-archive-action", title: preference.archived ? "Restore chat" : "Archive chat",
                                    archived: preference.archived) {
                Task { await store.organize(chat, field: .archived, value: !preference.archived, sessionID: sessionID) }
            })
            if store.canMute(chat) {
                let muted = preference.muted == true
                actions.append(.init(id: "room-chat-mute", title: muted ? "Unmute chat" : "Mute chat",
                                     symbol: muted ? "bell" : "bell.slash", position: .trailing) {
                    Task { await store.organize(chat, field: .muted, value: !muted, sessionID: sessionID) }
                })
            }
        }
        if chat.isService { return actions }
        let operation: RoomConversationRead.Operation = chat.isUnread ? .markRead : .markUnread
        if let action = store.conversationReadAction(for: chat, operation: operation) {
            actions.append(.init(id: chat.isUnread ? "room-chat-mark-read" : "room-chat-mark-unread",
                                 title: chat.isUnread ? "Mark as read" : "Mark as unread",
                                 symbol: chat.isUnread ? "envelope.open" : "envelope.badge",
                                 position: .leading, tint: RoomRowAction.readTint) {
                Task { await store.changeConversationRead(action) }
            })
        } else if chat.isUnread && store.canMarkRead(chat) {
            actions.append(.init(id: "room-chat-mark-read", title: "Mark as read", symbol: "envelope.open",
                                 position: .leading, tint: RoomRowAction.readTint) {
                Task { await store.markRead(chat, sessionID: sessionID) }
            })
        }
        if let id = chat.agentID, let agent = store.agents.first(where: { $0.id == id }) {
            actions.append(.init(id: "room-chat-share", title: "Share Agent", symbol: "square.and.arrow.up") {
                if store.accountSessionID == sessionID { share = .agent(agent) }
            })
        } else if chat.kind == .friend {
            let route = RoomContactRoute(code: chat.id, sessionID: sessionID)
            if store.contactShareURL(route) != nil {
                actions.append(.init(id: "room-chat-share", title: "Share contact", symbol: "square.and.arrow.up") {
                    if let url = store.contactShareURL(route) { share = .contact(chat.title, url) }
                })
            }
        }
        return actions
    }

    @ViewBuilder
    private func empty(canExpand: Bool) -> some View {
        if (store.busy || store.checkingInitialDirectory) && store.chats.isEmpty {
            RoomDirectoryPlaceholder()
        } else if !directory.query.isEmpty {
            ContentUnavailableView {
                Label("No matching chats", systemImage: "magnifyingglass")
            } description: {
                if !canExpand && store.receivedChatCursor != nil {
                    Text("Nothing matches in the conversations loaded so far.")
                } else if directory.scope != .all {
                    Text("No conversations match these filters")
                } else {
                    Text("Try a different search or filter.")
                }
            } actions: {
                VStack(spacing: 8) {
                    if canExpand {
                        RoomPrimaryButton(title: "Show matching conversations") { directory.scope = .all }
                            .accessibilityIdentifier("room-chat-expand-search")
                    }
                    Button {
                        directory = RoomChatDirectoryFilter()
                    } label: {
                        Text(LocalizedStringKey(directory.hasFilters ? "Clear search and filters" : "Clear search"))
                            .frame(minHeight: 44)
                    }
                    .buttonStyle(.borderless)
                    .accessibilityIdentifier("room-chat-reset-search")
                }
            }
        } else if store.receivedChatCursor != nil {
            ContentUnavailableView("Nothing matches in the conversations loaded so far.", systemImage: "bubble.left")
        } else if directory.showsArchived && directory.scope == .all {
            RoomEmptyView(title: "No archived chats", symbol: "archivebox", detail: "Archived conversations will appear here.")
        } else if directory.scope == .unread {
            ContentUnavailableView("No unread chats", systemImage: "envelope.open")
        } else if directory.scope != .all {
            RoomEmptyView(title: "No matching chats", symbol: "bubble.left", detail: "Try a different search or filter.")
        } else if store.chats.isEmpty {
            welcome
        } else {
            RoomEmptyView(title: "No chats here", symbol: "bubble.left", detail: "New conversations will appear here.")
        }
    }
}

private struct RoomChatRow: View {
    let chat: RoomChat
    let store: RoomStore
    var muted = false

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.calendar) private var calendar

    var body: some View {
        let workspace = store.directoryWorkspace(for: chat)
        let accessibilitySize = dynamicTypeSize.isAccessibilitySize
        let layout = accessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 10))

        let device = store.devicePeers.first { $0.code == chat.id }
        let presence = device.flatMap { store.deviceOnline($0) }.map { $0 ? RoomDirectoryPresence.online : .offline }
        RoomDirectoryRowLayout(presence: presence ?? chat.directoryPresence) {
            if chat.id == RoomChat.feedbackID { FeedbackPortrait() }
            else if chat.id == RoomChat.guideID || chat.id == RoomChat.cloudBotID { RoomGuidePortrait(size: RoomDirectoryMetrics.portraitSize) }
            else if let device {
                RoomDeviceIcon(device: device.identity, current: false)
            } else {
                RoomAvatar(name: chat.title, kind: chat.avatarKind, size: RoomDirectoryMetrics.portraitSize,
                           content: store.avatar(for: chat), store: store)
            }
        } details: {
            layout {
                VStack(alignment: .leading, spacing: 3) {
                    Text(store.displayTitle(for: chat))
                        .font(.body.weight(chat.isUnread ? .bold : .semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(accessibilitySize ? nil : 2)
                    RoomDirectorySubtitle(source: workspace ?? "", detail: chat.listPreview, unread: chat.isUnread)
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                if chat.time != nil || muted || chat.isUnread {
                    metadata
                        .fixedSize(horizontal: !accessibilitySize, vertical: false)
                }
            }
        }
    }

    private func timestamp(_ time: Date) -> String {
        if calendar.isDateInToday(time) { return time.formatted(date: .omitted, time: .shortened) }
        if calendar.isDateInYesterday(time) { return String(localized: "Yesterday") }
        if calendar.isDate(time, equalTo: .now, toGranularity: .year) {
            return time.formatted(.dateTime.month(.abbreviated).day())
        }
        return time.formatted(date: .numeric, time: .omitted)
    }

    private var metadata: some View {
        VStack(alignment: dynamicTypeSize.isAccessibilitySize ? .leading : .trailing, spacing: 3) {
            if let time = chat.time {
                Text(timestamp(time))
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(chat.isUnread ? RoomTheme.accent : RoomTheme.secondaryText)
                    .accessibilityLabel(time.formatted(date: .long, time: .shortened))
            }
            if chat.isUnread || muted {
                HStack(spacing: 6) {
                    if muted {
                        Image(systemName: "bell.slash.fill")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .accessibilityLabel("Muted")
                    }
                    if chat.isUnread {
                        RoomChatUnreadIndicator(count: chat.unreadBadgeCount)
                            .accessibilityHidden(true)
                    }
                }
            }
        }
    }
}

private struct RoomAgentInvitations: View {
    @State private var showArchived = false
    let store: RoomStore
    @State private var search = ""

    var body: some View {
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        let owners = Dictionary(grouping: store.receivedAgentInvitations, by: \.owner.code)
        let hasArchived = owners.keys.contains { store.contactPreferences?[$0]?.hidden == true }
        let codes = owners.keys.filter { code in
            if !showArchived && store.contactPreferences?[code]?.hidden == true { return false }
            let alias = store.contactPreferences?[code]?.alias ?? ""
            return query.isEmpty || alias.localizedStandardContains(query) || code.localizedStandardContains(query)
                || owners[code]?.contains { $0.agent.name.localizedStandardContains(query) || $0.owner.name.localizedStandardContains(query) } == true
        }.sorted { lhs, rhs in
            let left = owners[lhs]?.contains { $0.status == .pending } == true
            let right = owners[rhs]?.contains { $0.status == .pending } == true
            return left == right ? lhs < rhs : left
        }
        List {
            ForEach(codes, id: \.self) { code in
                if let shares = owners[code], let first = shares.first {
                    let route = RoomContactRoute(code: code, sessionID: store.accountSessionID)
                    let alias = store.contactPreferences?[code]?.alias ?? ""
                    let names = shares.map(\.agent.name)
                    NavigationLink(value: RoomWorkspaceDestination.contact(route)) {
                        RoomDirectoryRow(name: names.formatted(.list(type: .and)),
                                         detail: alias.isEmpty ? first.owner.name : alias, status: "") {
                            RoomAvatar(name: first.agent.name, kind: .agent, size: RoomDirectoryMetrics.portraitSize,
                                       content: store.invitationAvatar(first), store: store)
                        }
                    }
                    .roomDirectoryListRow()
                    .accessibilityIdentifier("room-agent-owner-\(code)")
                }
            }
            if hasArchived {
                Button(showArchived ? "Hide archived contacts" : "Show archived contacts") { showArchived.toggle() }
            }
            if codes.isEmpty && !hasArchived && store.receivedAgentInvitationLoad == nil && store.receivedAgentInvitationError == nil {
                if query.isEmpty { ContentUnavailableView("No Agent invitations", systemImage: "envelope") }
                else { ContentUnavailableView.search(text: query) }
            }
            RoomReceivedAgentListControls(store: store, separatorVisibility: .hidden)
        }
        .roomList()
        .navigationTitle("Agent invitations")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $search, prompt: "Search Agents")
        .refreshable { await store.refreshReceivedAgents() }
    }
}

private struct RoomAgentList: View {
    let store: RoomStore
    let openChat: (RoomChat) -> Void
    let welcome: RoomAgentWelcome

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var search = ""
    @State private var filter = RoomAgentDirectoryFilter()
    @State private var pinnedAgent: RoomAgent?
    @State private var agentToShare: RoomAgent?
    @State private var removal: Removal?

    private struct Removal {
        let agent: RoomAgent
        let sessionID: UUID
    }

    private var statuses: [String] {
        let available = store.agents.map(\.status).filter { !$0.isEmpty }
        return Set(available + [filter.status].compactMap { $0 }).sorted {
            RoomAgent.directoryStatusTitle($0).localizedStandardCompare(RoomAgent.directoryStatusTitle($1)) == .orderedAscending
        }
    }

    var body: some View {
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        let assistant = store.feedbackChat.map {
            RoomAgent(id: $0.id, name: $0.title, summary: "", source: "", status: "", isShared: true)
        }
        let results = (store.agents + [assistant].compactMap { $0 }).filter {
            filter.includes($0, matching: store.nickname(for: $0.id)?.localizedStandardContains(query) == true ? "" : query,
                            visibility: organization($0).visibility)
        }.sorted {
            let order = $0.name.localizedStandardCompare($1.name)
            return order == .orderedSame ? $0.id < $1.id : order == .orderedAscending
        }
        let pinned = query.isEmpty && filter == RoomAgentDirectoryFilter()
            ? results.filter { organization($0).pinned }.sorted {
                store.directoryPinRank($0.id) < store.directoryPinRank($1.id)
            } : []
        let pinnedIDs = Set(pinned.map(\.id))
        let listed = results.filter { !pinnedIDs.contains($0.id) }
        let mine = listed.filter { !$0.isShared }
        let shared = listed.filter(\.isShared)
        List {
            if let code = store.session?.code {
                NavigationLink(value: RoomWorkspaceDestination.agentInvitations) {
                    Label("Agent invitations", systemImage: "envelope")
                }.accessibilityIdentifier("room-agent-invitations")
                NavigationLink {
                    CloudAgentDirectory(store: store, actor: code).id(store.accountSessionID)
                } label: {
                    Label("Cloud Agents · OpenAI", systemImage: "cloud")
                }.accessibilityIdentifier("room-cloud-agents")
            }
            if let selection = activeAgentFilter {
                RoomActiveFilter(selection: selection) {
                    filter = RoomAgentDirectoryFilter()
                }
                .roomActiveFilterRow()
            }
            if !pinned.isEmpty {
                RoomPinnedGrid {
                    ForEach(pinned) { agent in
                        RoomPinnedButton(title: store.nickname(for: agent.id) ?? agent.name, actions: agentActions(agent),
                                         primaryAction: { pinnedAgent = agent }) {
                            RoomPinnedIdentity(name: store.nickname(for: agent.id) ?? agent.name, presence: RoomDirectoryPresence(rawValue: agent.status)) {
                                avatar(agent, size: RoomDirectoryMetrics.pinnedPortraitSize)
                            }
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("room-agent-pinned-\(agent.id)")
                    }
                }
                .accessibilityIdentifier("room-agent-pinned")
                .roomPinnedListRow()
            }
            Group {
                if results.isEmpty {
                    if (store.busy || store.checkingInitialDirectory) && store.agents.isEmpty {
                        RoomDirectoryPlaceholder()
                            .listRowBackground(Color.clear)
                    } else if filter != RoomAgentDirectoryFilter() {
                        RoomEmptyView(title: "No matching Agents", symbol: "terminal",
                                      detail: "Try a different search or filter.")
                        .listRowBackground(Color.clear)
                        .listRowSeparator(.hidden)
                        .accessibilityIdentifier("room-agent-filter-empty")
                    } else if !query.isEmpty {
                        ContentUnavailableView.search(text: query)
                            .listRowBackground(Color.clear)
                    } else if store.agents.isEmpty {
                        welcome
                            .listRowBackground(Color.clear)
                            .listRowSeparator(.hidden)
                    } else {
                        RoomEmptyView(title: "No matching Agents", symbol: "terminal",
                                      detail: "Try a different search or filter.")
                            .listRowBackground(Color.clear)
                            .listRowSeparator(.hidden)
                    }
                } else {
                    if !mine.isEmpty {
                        if shared.isEmpty { agentRows(mine) }
                        else {
                            Section("My agents") { agentRows(mine) }
                                .listSectionSeparator(.hidden)
                        }
                    }
                    if !shared.isEmpty {
                        Section("Shared with me") { agentRows(shared) }
                            .listSectionSeparator(.hidden)
                    }
                }
            }
        }
        .roomList()
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $search, placement: .toolbar, prompt: "Search Agents")
        .searchToolbarBehavior(.minimize)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) { filterMenu }
        }
        .refreshable { await store.refresh() }
        .navigationDestination(item: $pinnedAgent) { agent in
            RoomAgentDetailView(store: store, agent: agent, openChat: openChat)
        }
        .sheet(item: $agentToShare) { agent in RoomAgentSharingView(store: store, agent: agent) }
        .alert("Remove Agent?", isPresented: Binding(
            get: { removal != nil },
            set: { if !$0 { removal = nil } }
        )) {
            if let removal {
                Button("Remove Agent", role: .destructive) {
                    store.organize(.agent(removal.agent.id), action: .remove, sessionID: removal.sessionID)
                }
                .accessibilityIdentifier("room-agent-confirm-remove")
            }
            Button("Cancel", role: .cancel) {}
                .accessibilityIdentifier("room-agent-cancel-remove")
        } message: {
            Text("The Agent will move to Removed Agents on this iPhone. You can restore it from the filter.")
        }
        .onChange(of: store.accountSessionID) {
            pinnedAgent = nil
            agentToShare = nil
            removal = nil
            filter = RoomAgentDirectoryFilter()
            search = ""
        }
        .accessibilityIdentifier("room-agent-list")
    }

    private var filterMenu: some View {
        let active = activeAgentFilter != nil
        return RoomDirectoryFilterMenu(active: active, value: activeAgentFilter ?? String(localized: "All Agents")) {
            Picker("Agent ownership", selection: $filter.scope) {
                ForEach(RoomAgentDirectoryFilter.Scope.allCases, id: \.self) { scope in
                    Text(LocalizedStringKey(scope.rawValue)).tag(scope)
                        .accessibilityIdentifier("room-agent-scope-\(scope)")
                }
            }
            if !statuses.isEmpty {
                Picker("Status", selection: $filter.status) {
                    Text("Any status").tag(nil as String?)
                    ForEach(statuses, id: \.self) { status in
                        Text(RoomAgent.directoryStatusTitle(status)).tag(Optional(status))
                            .accessibilityIdentifier("room-agent-status-\(status)")
                    }
                }
            }
            if filter.visibility != .active || store.agents.contains(where: { organization($0).visibility != .active }) {
                Picker("Agent directory", selection: $filter.visibility) {
                    Text("Active Agents").tag(RoomDirectoryOrganization.Visibility.active)
                        .accessibilityIdentifier("room-agent-view-active")
                    Text("Archived Agents").tag(RoomDirectoryOrganization.Visibility.archived)
                        .accessibilityIdentifier("room-agent-view-archived")
                    Text("Removed Agents").tag(RoomDirectoryOrganization.Visibility.removed)
                        .accessibilityIdentifier("room-agent-view-removed")
                }
            }
            if active {
                Button("Clear filters", systemImage: "xmark.circle") { filter = RoomAgentDirectoryFilter() }
                    .accessibilityIdentifier("room-agent-filter-reset")
            }
        }
        .accessibilityIdentifier("room-agent-filter")
    }

    private var activeAgentFilter: String? {
        guard filter != RoomAgentDirectoryFilter() else { return nil }
        let visibility: String? = switch filter.visibility {
        case .active: nil
        case .archived: String(localized: "Archived Agents")
        case .removed: String(localized: "Removed Agents")
        }
        let scope = filter.scope == .all ? nil : String(localized: String.LocalizationValue(filter.scope.rawValue))
        return [visibility, scope, filter.status.map(RoomAgent.directoryStatusTitle)].compactMap { $0 }.formatted(.list(type: .and))
    }

    private func agentRows(_ agents: [RoomAgent]) -> some View {
        ForEach(agents) { agent in
            let presence = RoomDirectoryPresence(rawValue: agent.status)
            if agent.id == RoomChat.feedbackID, let chat = store.feedbackChat {
                Button { openChat(chat) } label: {
                    RoomDirectoryRow(name: chat.title, detail: "", status: "") { FeedbackPortrait() }
                }
                .buttonStyle(.plain)
                .roomDirectoryGroupedRow()
                .accessibilityIdentifier("room-agent-\(agent.id)")
            } else {
                agentLink(agent, presence: presence)
            }
        }
    }

    private func agentLink(_ agent: RoomAgent, presence: RoomDirectoryPresence?) -> some View {
        NavigationLink {
            RoomAgentDetailView(store: store, agent: agent, openChat: openChat)
        } label: {
            RoomDirectoryRowLayout(presence: presence) {
                avatar(agent, size: RoomDirectoryMetrics.portraitSize)
            } details: {
                VStack(alignment: .leading, spacing: 3) {
                    Text(store.nickname(for: agent.id) ?? agent.name)
                        .font(.body.weight(.semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 2)
                    RoomDirectorySubtitle(source: agent.source, detail: agent.summary)
                    if presence == nil, !agent.status.isEmpty {
                        Text(RoomAgent.directoryStatusTitle(agent.status))
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(RoomTheme.accent)
                            .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 2)
                    }
                }
            }
        }
        .roomDirectoryGroupedRow()
        .accessibilityValue(presence?.label ?? "")
        .accessibilityIdentifier("room-agent-\(agent.id)")
        .roomRowActions(agentActions(agent))
    }

    private func avatar(_ agent: RoomAgent, size: CGFloat) -> some View {
        RoomAvatar(name: agent.name, kind: .agent, size: size, content: store.agentAvatar(agent.id), store: store)
    }

    private func organization(_ agent: RoomAgent) -> RoomDirectoryOrganization {
        store.organization(of: .agent(agent.id))
    }

    private func agentActions(_ agent: RoomAgent) -> [RoomRowAction] {
        let preference = organization(agent)
        let active = preference.visibility == .active
        let sessionID = store.accountSessionID
        let entry = RoomStore.DirectoryEntry.agent(agent.id)
        var actions: [RoomRowAction] = []
        if active {
            actions.append(.pin("room-agent-row-pin", pinned: preference.pinned) {
                store.organize(entry, action: .pin, sessionID: sessionID)
            })
        }
        actions.append(.archive("room-agent-row-archive", title: active ? "Archive Agent" : "Restore Agent", archived: !active) {
            store.organize(entry, action: active ? .archive : .restore, sessionID: sessionID)
        })
        if preference.visibility != .removed {
            actions.append(.init(id: "room-agent-row-share", title: "Share Agent", symbol: "square.and.arrow.up") {
                if store.accountSessionID == sessionID, store.agents.contains(where: { $0.id == agent.id }) {
                    agentToShare = agent
                }
            })
            actions.append(.init(id: "room-agent-row-remove", title: "Remove from Agents", symbol: "trash",
                                 position: .trailing, role: .destructive) {
                removal = Removal(agent: agent, sessionID: sessionID)
            })
        }
        return actions
    }
}

private struct RoomInboxView: View {
    let store: RoomStore
    let pendingRequests: [RoomApproval]
    let invitationCount: Int
    let navigate: (RoomInboxDestination) -> Void
    let showAgentInvitations: () -> Void

    private var hasInvitations: Bool {
        invitationCount > 0 || store.receivedAgentInvitationCursor != nil || store.receivedAgentInvitationError != nil
    }

    private var hasHistory: Bool {
        store.approvals.contains { !$0.isRoomPending }
    }

    var body: some View {
        List {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 19) {
                    pendingLabel
                    Spacer(minLength: 0)
                    shortcuts
                }
                VStack(alignment: .leading, spacing: 0) {
                    pendingLabel
                    shortcuts
                }
            }
            .buttonStyle(.plain)
            .listRowInsets(EdgeInsets(top: 0, leading: 19, bottom: 0, trailing: 19))
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .overlay(alignment: .bottom) { Rectangle().fill(.quaternary).frame(height: 0.5) }
            if hasInvitations {
                Button(action: showAgentInvitations) {
                    HStack(spacing: 13) {
                        RoomRequestGlyph(symbol: "terminal", tint: RoomTheme.accent)
                        Text("Agent invitations").font(.headline)
                        Spacer()
                        if invitationCount > 0 { RoomChatUnreadIndicator(count: invitationCount) }
                        Image(systemName: "chevron.right").font(.footnote).foregroundStyle(.tertiary)
                    }
                    .padding(15)
                }
                .buttonStyle(.plain)
                .roomDirectoryListRow()
                .accessibilityIdentifier("room-received-agent-inbox")
            }
            if !pendingRequests.isEmpty {
                ForEach(pendingRequests) { approval in
                    RoomInboxRequestRow(approval: approval, review: { navigate(.request(approval)) })
                }
            } else if !hasInvitations {
                Group {
                    if store.busy && !hasHistory {
                        RoomLoadingView(title: "Loading requests")
                    } else {
                        RoomClearInbox()
                            .accessibilityIdentifier("room-inbox-empty")
                    }
                }
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(RoomTheme.surface.ignoresSafeArea())
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await store.refresh() }
        .accessibilityIdentifier("room-approval-list")
    }

    private var pendingLabel: some View {
        HStack(spacing: 6) {
            Text("Pending")
            if pendingRequests.count + invitationCount > 0 {
                Text((pendingRequests.count + invitationCount).formatted())
                    .foregroundStyle(RoomTheme.accent).monospacedDigit()
            }
        }
        .font(.subheadline.weight(.semibold))
        .fixedSize(horizontal: true, vertical: false)
        .frame(minHeight: 44)
        .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private var shortcuts: some View {
        if store.sentAgentRequestsRevision != nil {
            Button { navigate(.sentRequests) } label: {
                shortcut("Sent", "paperplane")
            }
            .accessibilityIdentifier("room-sent-agent-requests")
        }
        if hasHistory {
            Button { navigate(.history) } label: {
                shortcut("History", "clock.arrow.circlepath")
            }
            .accessibilityIdentifier("room-inbox-history")
        }
    }

    private func shortcut(_ title: LocalizedStringKey, _ icon: String) -> some View {
        HStack(spacing: 6) {
            Image(systemName: icon)
            Text(title)
        }
            .font(.subheadline.weight(.medium))
            .foregroundStyle(RoomTheme.secondaryText)
            .fixedSize(horizontal: true, vertical: false)
            .frame(minHeight: 44)
            .contentShape(.rect)
    }
}

private struct RoomClearInbox: View {
    var body: some View {
        VStack(spacing: 9) {
            Canvas { context, _ in
                let ink = Color(red: 0.33, green: 0.31, blue: 0.91)
                let center = CGPoint(x: 120, y: 76)
                context.fill(Path(ellipseIn: CGRect(x: 6, y: -32, width: 228, height: 216)),
                             with: .radialGradient(Gradient(colors: [ink.opacity(0.17), .clear]),
                                                   center: center, startRadius: 0, endRadius: 108))
                var trail = Path()
                trail.move(to: .init(x: 13, y: 107))
                trail.addCurve(to: .init(x: 75, y: 94), control1: .init(x: 61, y: 150), control2: .init(x: 111, y: 92))
                trail.addCurve(to: .init(x: 117, y: 76), control1: .init(x: 45, y: 98), control2: .init(x: 91, y: 142))
                context.stroke(trail, with: .color(RoomTheme.accent.opacity(0.43)),
                               style: .init(lineWidth: 1.6, lineCap: .round, dash: [3, 5]))
                func fold(_ points: [CGPoint], _ colors: [Color]) {
                    var path = Path()
                    path.addLines(points)
                    path.closeSubpath()
                    context.fill(path, with: .linearGradient(Gradient(colors: colors),
                        startPoint: .init(x: 90, y: 95), endPoint: .init(x: 168, y: 20)))
                }
                let tip = CGPoint(x: 173, y: 22)
                let crease = CGPoint(x: 112, y: 78)
                fold([.init(x: 74, y: 61), tip, crease], [.init(red: 0.57, green: 0.64, blue: 1), .cyan])
                fold([crease, tip, .init(x: 111, y: 105)], [Color.indigo, ink])
                fold([.init(x: 111, y: 105), .init(x: 123, y: 81), .init(x: 137, y: 87)], [.indigo, .white])
                fold([.init(x: 120, y: 81), tip, .init(x: 156, y: 106)], [ink, .init(red: 0.54, green: 0.59, blue: 1)])
                for (x, y, r) in [(64.0, 37.0, 5.0), (198, 72, 7), (182, 111, 3)] {
                    var mark = context.resolve(Image(systemName: "sparkle"))
                    mark.shading = .color(RoomTheme.accent.opacity(0.6))
                    context.draw(mark,
                                 in: CGRect(x: x-r, y: y-r, width: r*2, height: r*2))
                }
            }
            .frame(width: 240, height: 150)
            .accessibilityHidden(true)
            Text("You're all caught up").font(.title3.bold())
            Text("New requests and invitations will appear here.")
                .font(.subheadline).foregroundStyle(RoomTheme.secondaryText)
                .frame(maxWidth: 258)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.top, 42)
        .accessibilityElement(children: .combine)
    }
}

struct RoomRequestGlyph: View {
    let symbol: String
    let tint: Color
    var compact = false

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: compact ? 16 : 20, weight: .medium))
            .foregroundStyle(tint)
            .frame(width: compact ? 32 : 44, height: compact ? 32 : 44)
            .background(tint.opacity(0.09), in: .circle)
            .accessibilityHidden(true)
    }
}

extension RoomApproval {
    var inboxGlyph: RoomRequestGlyph {
        if id.hasPrefix("request/") { return .init(symbol: "person.badge.plus", tint: RoomTheme.online) }
        if id.hasPrefix("group-invite/") { return .init(symbol: "person.2.fill", tint: .blue) }
        if isCardAccessRequest { return .init(symbol: "bubble.left.and.text.bubble.right.fill", tint: RoomTheme.accent) }
        return .init(symbol: "lock.shield.fill", tint: RoomTheme.attention)
    }
}

private struct RoomInboxHistoryView: View {
    let store: RoomStore

    var body: some View {
        List {
            let history = store.approvals.filter { !$0.isRoomPending }
            if history.isEmpty {
                RoomEmptyView(title: "No request history available", symbol: "clock", detail: "")
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
            }
            ForEach(history) { RoomInboxRequestRow(approval: $0) }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(RoomTheme.surface.ignoresSafeArea())
        .navigationTitle("Request history")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await store.refresh() }
    }
}

private struct RoomInboxRequestRow: View {
    let approval: RoomApproval
    var review: (() -> Void)?

    private var friend: Bool { approval.id.hasPrefix("request/") && !approval.summary.isEmpty }

    var body: some View {
        Group {
            if let review {
                Button(action: review) { row }.buttonStyle(.plain)
            } else {
                NavigationLink(value: RoomInboxDestination.request(approval)) { row }
                    .navigationLinkIndicatorVisibility(.hidden)
            }
        }
        .listRowInsets(EdgeInsets(top: 0, leading: 18, bottom: 0, trailing: 18))
        .listRowBackground(RoomTheme.surface)
        .alignmentGuide(.listRowSeparatorLeading) { _ in 44 }
        .accessibilityIdentifier("room-approval-\(approval.id)")
    }

    private var row: some View {
        HStack(spacing: 12) {
            RoomRequestGlyph(symbol: approval.inboxGlyph.symbol, tint: approval.inboxGlyph.tint, compact: true)
            VStack(alignment: .leading, spacing: 4) {
                Text(friend ? approval.summary : approval.displayTitle)
                    .font(.body.weight(.medium)).lineLimit(2)
                let detail = friend ? approval.displayTitle : approval.summary.isEmpty ? approval.source : approval.summary
                if !detail.isEmpty {
                    Text(detail).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !approval.isRoomPending {
                Text(approval.roomStateTitle).font(.caption).foregroundStyle(.secondary)
            } else if !approval.choices.isEmpty && approval.sourceConsent != .unavailable {
                Text("Review").font(.subheadline.weight(.medium)).foregroundStyle(RoomTheme.accent)
            } else {
                Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
            }
        }
        .padding(.vertical, 14)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}

private struct RoomSentAgentRequestsView: View {
    let store: RoomStore
    let sessionID: UUID
    let openChat: (RoomChat) -> Void

    @State private var query = ""
    @State private var status: RoomSentAgentRequest.Status?
    @State private var before: RoomReceivedAgentPage.Cursor?
    @State private var page: RoomSentAgentRequestsPage?
    @State private var refreshVersion = 0
    @State private var problem: String?
    @State private var busy = false

    private struct Load: Equatable {
        let revision: Int?
        let query: String
        let status: RoomSentAgentRequest.Status?
        let cursor: RoomReceivedAgentPage.Cursor?
        let refreshVersion: Int
    }

    var body: some View {
        let load = Load(revision: store.sentAgentRequestsRevision, query: query, status: status, cursor: before, refreshVersion: refreshVersion)
        List {
            if store.accountSessionID == sessionID {
                Picker("Status", selection: $status) {
                    Text("All").tag(nil as RoomSentAgentRequest.Status?)
                    ForEach(RoomSentAgentRequest.Status.allCases, id: \.self) { value in
                        Text(value.title).tag(Optional(value))
                    }
                }
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
                .accessibilityIdentifier("room-sent-agent-status-filter")
                if let problem { Text(problem).foregroundStyle(.secondary) }
                if let loadedPage = page {
                    if loadedPage.requests.isEmpty {
                        ContentUnavailableView {
                            Label(status == nil && query.isEmpty && before == nil ? "No sent requests" : "No matching requests",
                                  systemImage: "paperplane")
                        }
                            .listRowBackground(Color.clear)
                            .listRowSeparator(.hidden)
                    }
                    ForEach(loadedPage.requests) { item in requestRow(item) }
                    if before != nil {
                        Button("Back to latest") { pageReset() }
                    }
                    if let cursor = loadedPage.nextCursor {
                        Button("Show earlier requests") { before = cursor; page = nil }
                            .accessibilityIdentifier("room-sent-agent-more")
                    }
                } else if problem == nil {
                    RoomLoadingView(title: "Loading requests")
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(RoomTheme.surface.ignoresSafeArea())
        .navigationTitle("Sent requests")
        .searchable(text: $query, prompt: "Agent or sender")
        .onChange(of: query) { _, _ in pageReset() }
        .onChange(of: status) { _, _ in pageReset() }
        .refreshable { await read(load) }
        .task(id: load) {
            if !load.query.isEmpty {
                do { try await Task.sleep(for: .milliseconds(200)) } catch { return }
            }
            while !Task.isCancelled && store.accountSessionID == sessionID {
                await read(load)
                do { try await Task.sleep(for: .seconds(30)) } catch { return }
            }
        }
        .accessibilityIdentifier("room-sent-agent-list")
    }

    private func requestRow(_ item: RoomSentAgentRequest) -> some View {
        RoomSentRequestCard(item: item, tracked: store.requestActivity.requestID == item.id,
                            open: { Task { await act(item, withdraw: false) } },
                            withdraw: { Task { await act(item, withdraw: true) } },
                            track: { store.toggleRequestActivity(item, sessionID: sessionID) })
            .disabled(busy)
            .listRowBackground(RoomTheme.surface)
            .listRowInsets(EdgeInsets(top: 0, leading: 18, bottom: 0, trailing: 18))
            .alignmentGuide(.listRowSeparatorLeading) { _ in 44 }
    }

    private func pageReset() {
        before = nil
        page = nil
        refreshVersion += 1
    }

    private func read(_ load: Load) async {
        do {
            let result = try await store.sentAgentRequests(sessionID: sessionID, query: load.query, status: load.status, before: load.cursor)
            guard !Task.isCancelled, store.accountSessionID == sessionID, load.query == query, load.status == status,
                  load.cursor == before, load.refreshVersion == refreshVersion, load.revision == store.sentAgentRequestsRevision else { return }
            store.reconcileRequests(result.requests, sessionID: sessionID)
            page = result
            problem = nil
        } catch is CancellationError {
        } catch {
            guard !Task.isCancelled, store.accountSessionID == sessionID else { return }
            problem = error.localizedDescription
        }
    }

    private func act(_ item: RoomSentAgentRequest, withdraw: Bool) async {
        guard !busy, store.accountSessionID == sessionID else { return }
        busy = true
        defer { busy = false }
        do {
            if withdraw {
                try await store.withdrawSentAgentRequest(item, sessionID: sessionID)
                refreshVersion += 1
            } else if let chat = try await store.openSentAgentRequest(item, sessionID: sessionID) {
                openChat(chat)
            }
        } catch is CancellationError {
        } catch {
            guard store.accountSessionID == sessionID else { return }
            problem = error.localizedDescription
            if let status = (error as? RoomServerError)?.status, [404, 409].contains(status) { refreshVersion += 1 }
        }
    }
}

private struct RoomSentRequestCard: View {
    let item: RoomSentAgentRequest
    let tracked: Bool
    let open: () -> Void
    let withdraw: () -> Void
    let track: () -> Void
    @State private var confirming = false
    @State private var expanded = false

    private var tint: Color {
        switch item.status {
        case .pending: RoomTheme.attention
        case .approved: RoomTheme.online
        case .denied: RoomTheme.danger
        case .expired, .withdrawn: RoomTheme.secondaryText
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Button {
                withAnimation(.snappy(duration: 0.23)) { expanded.toggle() }
            } label: {
                HStack(spacing: 12) {
                    RoomRequestGlyph(symbol: item.status.activityPhase.symbol, tint: tint, compact: true)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(item.agentName).font(.body.weight(.medium))
                        Text(item.status.title).font(.subheadline).foregroundStyle(tint)
                            .accessibilityIdentifier("room-sent-agent-status-\(item.id)")
                    }
                    Spacer(minLength: 0)
                    if tracked { Image(systemName: "bell.fill").foregroundStyle(RoomTheme.accent) }
                    Text(item.requestedAt.formatted(.relative(presentation: .numeric, unitsStyle: .abbreviated)))
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    Image(systemName: "chevron.down").font(.caption.bold()).foregroundStyle(.tertiary)
                        .rotationEffect(.degrees(expanded ? 180 : 0))
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("room-sent-agent-expand-\(item.status.rawValue)-\(item.id)")
            if expanded {
                details
            }
        }
        .padding(.vertical, 14)
        .buttonStyle(.borderless)
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(item.owner.name).font(.subheadline.weight(.medium))
                Spacer()
                if item.status == .pending {
                    Button(action: track) {
                        Image(systemName: tracked ? "bell.fill" : "bell").frame(width: 44, height: 44)
                    }
                    .accessibilityLabel(tracked ? "Stop tracking request" : "Track request")
                    .accessibilityIdentifier("room-sent-agent-track-\(item.id)")
                }
            }
            if let summary = item.summary, !summary.isEmpty {
                Text(summary).font(.subheadline).lineLimit(3)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(item.requestedAt.formatted(date: .abbreviated, time: .shortened))
                if let expiresAt = item.expiresAt {
                    Text("Access until \(expiresAt.formatted(date: .abbreviated, time: .shortened))")
                }
                if !item.canOpen { Text("Conversation access ended") }
            }
            .font(.caption).foregroundStyle(RoomTheme.secondaryText)
            if item.canOpen {
                Divider()
                HStack {
                    Button(action: open) { Label("Open chat", systemImage: "bubble.left").frame(minHeight: 44) }
                        .accessibilityIdentifier("room-sent-agent-open-\(item.id)")
                    Spacer()
                    if item.status == .pending {
                        Button(role: .destructive) { confirming = true } label: {
                            Text("Withdraw").frame(minHeight: 44)
                        }
                            .accessibilityIdentifier("room-sent-agent-withdraw-\(item.id)")
                            .confirmationDialog("Withdraw request?", isPresented: $confirming, titleVisibility: .visible) {
                                Button("Withdraw request", role: .destructive, action: withdraw)
                            }
                    }
                }
                .font(.subheadline.weight(.medium))
            }
        }
        .padding(.leading, 44)
    }
}

private struct RoomFriendsList: View {
    let store: RoomStore
    let matrix: RoomMatrixTransport
    let openChat: (RoomChat) -> Void
    let addFriend: () -> Void
    let openContact: (RoomContactRoute) -> Void
    let openMatrixContact: (String) -> Void

    @State private var search = ""
    @State private var filter = RoomContactDirectoryFilter()
    @State private var sheet: Sheet?
    @State private var removing: Removal?

    private enum Sheet: Identifiable {
        case edit(RoomContactRoute, RoomContactPreference)
        case editMatrix(RoomMatrixContactPreferenceTarget, RoomContactPreference, sessionID: UUID)
        case share(String, URL, encrypted: Bool)

        var id: String {
            switch self {
            case .edit(let route, _): "edit-\(route.code)"
            case .editMatrix(let target, _, _): "edit-matrix-\(target.room.id)"
            case .share(_, let url, _): url.absoluteString
            }
        }
    }

    private struct Removal {
        let route: RoomContactRoute
        let version: Int
    }

    private struct Contact: Identifiable {
        let id: String
        let name: String
        let canMessage: Bool
        let preference: RoomContactPreference?

        var displayName: String {
            if let alias = preference?.alias, !alias.isEmpty { return alias }
            return name
        }

        func matches(_ query: String) -> Bool {
            query.isEmpty || preference?.matchesDirectorySearch(query) == true || [name, id].contains {
                $0.localizedStandardContains(query)
            }
        }
    }

    private struct EncryptedContact: Identifiable {
        let room: RoomMatrixRoom
        let preference: RoomContactPreference

        var id: String { room.id }
        var displayName: String { preference.alias.isEmpty ? room.contactDisplayName : preference.alias }

        func matches(_ query: String) -> Bool {
            query.isEmpty || preference.matchesDirectorySearch(query) || [room.title, preference.code].contains {
                $0.localizedStandardContains(query)
            }
        }
    }

    private var contacts: [Contact] {
        let friends = Dictionary((store.friends + store.socialDirectoryContacts).map { ($0.id, $0) },
                                 uniquingKeysWith: { current, _ in current })
        let canMessage = Set(store.friends.map(\.id))
        return friends.values.map { friend in
            Contact(id: friend.id, name: friend.name, canMessage: canMessage.contains(friend.id),
                    preference: store.contactPreferences?[friend.id])
        }.sorted { lhs, rhs in
            let order = lhs.displayName.localizedStandardCompare(rhs.displayName)
            return order == .orderedSame ? lhs.id < rhs.id : order == .orderedAscending
        }
    }

    private var matrixContacts: [EncryptedContact] {
        guard let owner = store.matrixOwner, matrix.owner == owner else { return [] }
        var shown = Set<Data>()
        return matrix.rooms.compactMap { room in
            guard let preference = store.matrixContactPreference(room, owner: owner, matrix: matrix),
                  shown.insert(Data(preference.code.utf8)).inserted else { return nil }
            return EncryptedContact(room: room, preference: preference)
        }.sorted { lhs, rhs in
            let order = lhs.displayName.localizedStandardCompare(rhs.displayName)
            return order == .orderedSame ? lhs.id < rhs.id : order == .orderedAscending
        }
    }

    var body: some View {
        let allContacts = contacts
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        let matrixAccount = matrix.owner == store.matrixOwner ? matrix.account : nil
        let allEncrypted = matrixContacts
        let encryptedContacts = allEncrypted.filter { contact in
            let preference = contact.preference
            let organization = RoomDirectoryOrganization(pinned: preference.favorite, visibility: preference.hidden ? .archived : .active)
            return contact.matches(query) && filter.includesEncrypted(organization, labels: preference.labels)
        }
        let labels = Dictionary(((filter.scope == .encrypted ? [] : allContacts.flatMap { $0.preference?.labels ?? [] })
            + allEncrypted.flatMap { $0.preference.labels })
            .map { (RoomContactPreference.labelKey($0), $0) }, uniquingKeysWith: { first, _ in first })
        let visible = allContacts.filter { filter.includes($0.preference) && $0.matches(query) }
        let hasArchived = allContacts.contains { $0.preference?.hidden == true } || allEncrypted.contains { $0.preference.hidden }
        let showsPins = query.isEmpty && filter == RoomContactDirectoryFilter()
        let pins = showsPins ? visible.filter { $0.preference?.favorite == true } : []
        let encryptedPins = showsPins ? encryptedContacts.filter { $0.preference.favorite } : []
        let pinIDs = Set(pins.map(\.id))
        let encryptedPinIDs = Set(encryptedPins.map(\.id))
        let rows = visible.filter { !pinIDs.contains($0.id) }
        let encryptedRows = encryptedContacts.filter { !encryptedPinIDs.contains($0.id) }
        let setupOwner = store.matrixOwner.flatMap { owner in
            matrix.owner == owner && matrix.account == nil && !matrix.isBusy ? owner : nil
        }
        List {
            if let selection = activeContactFilter(labels: labels) {
                RoomActiveFilter(selection: selection) {
                    filter = RoomContactDirectoryFilter()
                }
                .roomActiveFilterRow()
            }
            if !pins.isEmpty || !encryptedPins.isEmpty {
                RoomPinnedGrid {
                    ForEach(pins) { contact in
                        let route = route(for: contact)
                        RoomPinnedButton(title: contact.displayName, actions: contactActions(contact),
                                         primaryAction: { open(contact, route: route) }) {
                            RoomPinnedIdentity(name: contact.displayName) {
                                RoomAvatar(name: contact.displayName, kind: .person, size: RoomDirectoryMetrics.pinnedPortraitSize,
                                           content: .init(personID: contact.id))
                            }
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("room-contact-pinned-\(contact.id)")
                    }
                    if let owner = store.matrixOwner, let matrixAccount {
                        ForEach(encryptedPins) { contact in
                            RoomPinnedButton(title: contact.displayName, actions: matrixActions(contact, owner: owner, account: matrixAccount),
                                             primaryAction: {
                                if store.matrixOwner == owner, let peer = contact.room.peer { openMatrixContact(peer) }
                            }) {
                                RoomPinnedIdentity(name: contact.displayName) {
                                    RoomMatrixAvatarView(matrix: matrix, owner: owner, room: contact.room, size: RoomDirectoryMetrics.pinnedPortraitSize)
                                }
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("room-contact-pinned-matrix-\(contact.id)")
                        }
                    }
                }
                .accessibilityIdentifier("room-contact-pinned")
                .roomPinnedListRow()
            }
            Group {
                if visible.isEmpty && encryptedContacts.isEmpty && !(filter.scope == .encrypted && setupOwner != nil && query.isEmpty) {
                    if allContacts.isEmpty && store.busy && filter.scope != .encrypted {
                        RoomLoadingView(title: "Loading friends")
                            .listRowBackground(Color.clear)
                    } else if filter != RoomContactDirectoryFilter() {
                        RoomEmptyView(title: "No matching contacts", symbol: "person.crop.circle.badge.questionmark",
                                      detail: "Try a different search or filter.")
                        .listRowBackground(Color.clear)
                        .listRowSeparator(.hidden)
                        .accessibilityIdentifier("room-contact-filter-empty")
                    } else if !query.isEmpty {
                        ContentUnavailableView.search(text: query)
                            .listRowBackground(Color.clear)
                    } else if !allContacts.isEmpty || !allEncrypted.isEmpty {
                        RoomEmptyView(title: "No visible contacts", symbol: "person.2", detail: "Your contacts are hidden.",
                                      actionTitle: "Show archived contacts") { filter.showHidden = true }
                            .listRowBackground(Color.clear)
                            .listRowSeparator(.hidden)
                    } else {
                        RoomEmptyView(title: "Find your people", symbol: "person.2", detail: "Add friends with a code or invite link.", actionTitle: "Add a friend", action: addFriend)
                            .listRowBackground(Color.clear)
                            .listRowSeparator(.hidden)
                    }
                } else {
                    ForEach(rows) { contact in
                        contactRow(contact, query: query)
                            .roomDirectoryListRow()
                            .roomRowActions(contactActions(contact))
                    }
                    if !encryptedRows.isEmpty, let owner = store.matrixOwner, let matrixAccount {
                        Section("Encrypted contacts") {
                            ForEach(encryptedRows) { contact in
                                matrixContactLink(contact.room, owner: owner) {
                                    RoomDirectoryRow(name: contact.displayName,
                                                     detail: contact.preference.directoryLabel(matching: query, selected: filter.label),
                                                     status: contact.preference.hidden ? String(localized: "Archived contact") : "") {
                                        RoomMatrixAvatarView(matrix: matrix, owner: owner, room: contact.room, size: RoomDirectoryMetrics.portraitSize)
                                    }
                                }
                                .roomDirectoryListRow()
                                .accessibilityIdentifier("room-friend-matrix-\(contact.id)")
                                .roomRowActions(matrixActions(contact, owner: owner, account: matrixAccount))
                            }
                        }
                        .listSectionSeparator(.hidden)
                    }
                }
                if filter.scope == .all && query.isEmpty && (hasArchived || filter.showHidden)
                    && (!visible.isEmpty || !encryptedContacts.isEmpty) {
                    Button {
                        filter.showHidden.toggle()
                    } label: {
                        RoomDirectoryActionLabel(title: filter.showHidden ? "Hide archived contacts" : "Show archived contacts",
                                                 symbol: "archivebox")
                    }
                    .roomDirectoryListRow()
                    .accessibilityIdentifier("room-contacts-archive")
                }
                if filter.includesEncrypted, filter.scope != .favorites, query.isEmpty, let owner = setupOwner {
                    Section {
                        NavigationLink {
                            RoomMatrixAccountView(store: store, matrix: matrix, owner: owner)
                        } label: {
                            RoomDirectoryActionLabel(title: "Connect encrypted contacts", symbol: "lock")
                        }
                        .roomDirectoryListRow()
                        .accessibilityIdentifier("room-friends-connect-matrix")
                    }
                    .listSectionSeparator(.hidden)
                }
            }
        }
        .roomList()
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $search, placement: .toolbar, prompt: "Search contacts")
        .searchToolbarBehavior(.minimize)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                filterMenu(labels: labels, hasHidden: hasArchived)
            }
        }
        .refreshable {
            async let friends: Void = store.refreshFriendDirectory()
            if let owner = store.matrixOwner { await matrix.refreshContacts(owner: owner) }
            await friends
        }
        .sheet(item: $sheet) { item in
            switch item {
            case .edit(let route, let preference):
                RoomContactPreferencesEditor(store: store, preference: preference, accountSessionID: route.sessionID)
            case .editMatrix(let target, let preference, let sessionID):
                RoomContactPreferencesEditor(store: store, preference: preference, accountSessionID: sessionID, matrixTarget: target)
            case .share(let name, let url, let encrypted):
                RoomContactSharingView(name: name, url: url, encrypted: encrypted)
            }
        }
        .confirmationDialog("Remove friend?", isPresented: Binding(
            get: { removing != nil },
            set: { if !$0 { removing = nil } }
        ), titleVisibility: .visible) {
            if let removing {
                Button("Remove friend", role: .destructive) {
                    Task { await store.removeFriend(removing.route, version: removing.version) }
                }
                .accessibilityIdentifier("room-contact-confirm-remove")
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This ends the friendship and its Agent access. You can send a new friend request later.")
        }
        .onChange(of: store.accountSessionID) {
            sheet = nil
            removing = nil
            filter = RoomContactDirectoryFilter()
            search = ""
        }
        .accessibilityIdentifier("room-friend-list")
    }

    private func activeContactFilter(labels: [String: String]) -> String? {
        guard filter != RoomContactDirectoryFilter() else { return nil }
        let scope = filter.scope == .all ? nil : String(localized: String.LocalizationValue(filter.scope.rawValue))
        let label = filter.label.map { labels[$0] ?? $0 }
        let hidden = filter.showHidden ? String(localized: "Including archived contacts") : nil
        return [scope, label, hidden].compactMap { $0 }.formatted(.list(type: .and))
    }

    private func filterMenu(labels: [String: String], hasHidden: Bool) -> some View {
        let selection = activeContactFilter(labels: labels)
        let tags = Set(labels.keys).union([filter.label].compactMap { $0 }).sorted {
            (labels[$0] ?? $0).localizedStandardCompare(labels[$1] ?? $1) == .orderedAscending
        }
        return RoomDirectoryFilterMenu(active: selection != nil, value: selection ?? String(localized: "All contacts")) {
            Picker("Contact type", selection: $filter.scope) {
                ForEach(RoomContactDirectoryFilter.Scope.allCases, id: \.self) { scope in
                    Text(LocalizedStringKey(scope.rawValue)).tag(scope)
                        .accessibilityIdentifier("room-contact-scope-\(scope)")
                }
            }
            if !tags.isEmpty {
                Picker("Contact tags", selection: $filter.label) {
                    Text("Any tag").tag(nil as String?)
                    ForEach(tags, id: \.self) { key in
                        Text(labels[key] ?? key).tag(Optional(key))
                            .accessibilityIdentifier("room-contact-tag-\(key)")
                    }
                }
                .accessibilityIdentifier("room-contact-tag-filter")
            }
            if hasHidden || filter.showHidden {
                Toggle("Show archived contacts", isOn: $filter.showHidden)
                    .accessibilityIdentifier("room-show-hidden-contacts")
            }
            if selection != nil {
                Button("Clear filters", systemImage: "xmark.circle") { filter = RoomContactDirectoryFilter() }
                    .accessibilityIdentifier("room-contact-filter-reset")
            }
        }
        .accessibilityIdentifier("room-contact-filter")
    }

    private func route(for contact: Contact) -> RoomContactRoute {
        RoomContactRoute(code: contact.id, sessionID: store.accountSessionID)
    }

    private func open(_ contact: Contact, route: RoomContactRoute) {
        guard store.accountSessionID == route.sessionID else { return }
        if contact.canMessage {
            Task {
                if let chat = await store.openContactMessage(route), store.accountSessionID == route.sessionID {
                    openChat(chat)
                }
            }
        } else {
            openContact(route)
        }
    }

    private func contactRow(_ contact: Contact, query: String) -> some View {
        let route = route(for: contact)
        let status: String
        if contact.preference?.hidden == true {
            status = String(localized: "Archived contact")
        } else if !contact.canMessage {
            switch store.contactProfile(for: route)?.relationship {
            case .following: status = String(localized: "Following")
            case .follower: status = String(localized: "Follows you")
            case .shareOnly: status = String(localized: "Shared Agents")
            default: status = ""
            }
        } else {
            status = ""
        }
        return HStack(spacing: 6) {
            Button { open(contact, route: route) } label: {
                RoomDirectoryRow(name: contact.displayName,
                                 detail: contact.preference?.directoryLabel(matching: query, selected: filter.label) ?? "",
                                 status: status) {
                    RoomAvatar(name: contact.displayName, kind: .person, size: RoomDirectoryMetrics.portraitSize,
                               content: .init(personID: contact.id))
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier(contact.canMessage ? "room-friend-\(contact.id)" : "room-agent-owner-\(contact.id)")
            if contact.canMessage {
                Button { openContact(route) } label: {
                    Image(systemName: "info.circle")
                        .font(.body)
                        .foregroundStyle(RoomTheme.accent)
                        .frame(width: 32, height: 32)
                        .background(RoomTheme.secondarySurface, in: .circle)
                        .frame(width: 44, height: 44)
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Contact details for \(contact.displayName)")
                .accessibilityIdentifier("room-agent-owner-\(contact.id)")
                .padding(.trailing, 4)
            }
        }
    }

    private func contactActions(_ contact: Contact) -> [RoomRowAction] {
        let route = route(for: contact)
        let preference = store.contactPreferences?[contact.id] ?? RoomContactPreference(code: contact.id)
        var actions: [RoomRowAction] = []
        if store.contactPreferences != nil {
            actions.append(.pin("room-contact-pin-action", pinned: preference.favorite) {
                var updated = preference
                updated.favorite.toggle()
                updatePreference(updated, route: route)
            })
            actions.append(.archive("room-contact-archive-action",
                                    title: preference.hidden ? "Restore contact" : "Archive contact",
                                    archived: preference.hidden) {
                var updated = preference
                updated.hidden.toggle()
                updatePreference(updated, route: route)
            })
        }
        if store.contactShareURL(route) != nil {
            actions.append(.init(id: "room-contact-share-action", title: "Share contact",
                                 symbol: "square.and.arrow.up", position: .trailing) {
                if let url = store.contactShareURL(route) { sheet = .share(contact.name, url, encrypted: false) }
            })
        }
        if contact.canMessage {
            actions.append(.init(id: "room-contact-details-action", title: "Contact details", symbol: "info.circle") {
                if store.accountSessionID == route.sessionID { openContact(route) }
            })
        }
        if store.contactPreferences != nil {
            actions.append(.init(id: "room-contact-tags-action", title: "Edit tags", symbol: "tag") {
                if store.accountSessionID == route.sessionID { sheet = .edit(route, preference) }
            })
        }
        if let chat = store.chats.first(where: { $0.kind == .friend && $0.id == contact.id && $0.isUnread }), store.canMarkRead(chat) {
            actions.append(.init(id: "room-contact-mark-read", title: "Mark as read", symbol: "envelope.open") {
                Task { await store.markRead(chat, sessionID: route.sessionID) }
            })
        }
        if let version = store.removableFriendVersion(route) {
            actions.append(.init(id: "room-contact-remove-action", title: "Remove friend",
                                 symbol: "person.crop.circle.badge.minus", role: .destructive) {
                removing = Removal(route: route, version: version)
            })
        }
        return actions
    }

    private func matrixContactLink<Label: View>(_ contact: RoomMatrixRoom, owner: RoomMatrixOwner,
                                               @ViewBuilder label: () -> Label) -> some View {
        NavigationLink {
            RoomMatrixContactView(store: store, matrix: matrix, owner: owner, room: contact)
        } label: {
            label()
        }
    }

    private func matrixActions(_ contact: EncryptedContact, owner: RoomMatrixOwner, account: RoomMatrixAccount) -> [RoomRowAction] {
        let preference = contact.preference
        let target = RoomMatrixContactPreferenceTarget(matrix: matrix, owner: owner, account: account, room: contact.room)
        let sessionID = store.accountSessionID
        @MainActor func isCurrent() -> Bool {
            store.accountSessionID == sessionID && store.matrixOwner == owner
                && matrix.permitsContactPreferences(contact.room, owner: owner, account: account)
        }
        @MainActor func update(_ field: WritableKeyPath<RoomContactPreference, Bool>, value: Bool) {
            guard isCurrent(), let original = store.matrixContactPreference(contact.room, owner: owner, matrix: matrix) else { return }
            var updated = original
            updated[keyPath: field] = value
            Task {
                do {
                    try await matrix.saveContactPreference(updated, original: original, room: contact.room,
                        owner: owner, account: account, isCurrent: isCurrent)
                } catch is CancellationError {
                    return
                } catch {
                    if isCurrent() { store.errorMessage = error.localizedDescription }
                }
            }
        }
        return [
            .pin("room-matrix-contact-pin-action", pinned: preference.favorite) { update(\.favorite, value: !preference.favorite) },
            .archive("room-matrix-contact-archive-action", title: preference.hidden ? "Restore contact" : "Archive contact",
                     archived: preference.hidden) { update(\.hidden, value: !preference.hidden) },
            .init(id: "room-matrix-contact-edit-action", title: "Edit contact", symbol: "pencil") {
                if isCurrent(), let current = store.matrixContactPreference(contact.room, owner: owner, matrix: matrix) {
                    sheet = .editMatrix(target, current, sessionID: sessionID)
                }
            },
            .init(id: "room-matrix-contact-share-action", title: "Share contact", symbol: "square.and.arrow.up",
                  position: .trailing) {
                if isCurrent() {
                    shareMatrixContact(contact, owner: owner)
                }
            }
        ].filter { !preference.hidden || $0.position != .leading }
    }

    private func shareMatrixContact(_ contact: EncryptedContact, owner: RoomMatrixOwner) {
        let componentCharacters = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        let peer = contact.preference.code
        guard store.matrixOwner == owner, matrix.owner == owner,
              let encoded = peer.addingPercentEncoding(withAllowedCharacters: componentCharacters),
              let url = URL(string: "https://matrix.to/#/" + encoded) else { return }
        sheet = .share(contact.displayName, url, encrypted: true)
    }

    private func updatePreference(_ preference: RoomContactPreference, route: RoomContactRoute) {
        Task {
            do {
                try await store.saveContactPreference(preference, expectedSessionID: route.sessionID)
            } catch {
                guard store.accountSessionID == route.sessionID, !Task.isCancelled else { return }
                store.errorMessage = error.localizedDescription
            }
        }
    }
}

private struct RoomContactSharingView: View {
    let name: String
    let url: URL
    let encrypted: Bool
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    RoomIdentityRow(name: name, detail: "", kind: .person)
                        .listRowBackground(Color.clear)
                }
                Section {
                    RoomLinkShareActions(url: url, name: name)
                } footer: {
                    if encrypted {
                        Text("This link opens the Matrix profile. Your encrypted chats stay private.")
                    } else {
                        Text("People with the link can look up this contact and send their own friend request.")
                    }
                }
            }
            .roomList()
            .navigationTitle("Share contact")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }.accessibilityIdentifier("room-contact-share-done")
                }
            }
        }
    }
}

struct RoomNewChatView: View {
    let store: RoomStore
    let openChat: (RoomChat) -> Void
    let addFriend: () -> Void
    let addSource: () -> Void
    let inviteAgent: () -> Void
    let createGroup: () -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var search = ""

    var body: some View {
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        let people = store.friends.filter { store.contactPreferences?[$0.id]?.hidden != true && $0.matchesDirectorySearch(query, preference: store.contactPreferences?[$0.id]) }
        let agents = store.agents.filter { $0.matchesDirectorySearch(query) || store.nickname(for: $0.id)?.localizedStandardContains(query) == true }
        NavigationStack {
            List {
                if !store.groupInvitees.isEmpty, query.isEmpty {
                    Button(action: createGroup) {
                        Label("New group", systemImage: "person.2.badge.plus")
                    }
                    .accessibilityIdentifier("room-group-create")
                    .listRowBackground(RoomTheme.surface)
                }
                if query.isEmpty {
                    Section {
                        Button("Add a friend", systemImage: "person.badge.plus", action: addFriend)
                            .accessibilityIdentifier("room-new-contact")
                        Button("Add my Agent", systemImage: "laptopcomputer", action: addSource)
                            .accessibilityIdentifier("room-new-agent")
                        Button("Invite an Agent", systemImage: "link.badge.plus", action: inviteAgent)
                            .accessibilityIdentifier("room-new-agent-invite")
                    }
                    .listRowBackground(RoomTheme.surface)
                } else if people.isEmpty && agents.isEmpty {
                    ContentUnavailableView.search(text: query)
                        .listRowBackground(Color.clear)
                }
                if !people.isEmpty {
                    Section("Friends") {
                        ForEach(people, id: \.id) { friend in
                            let alias = store.contactPreferences?[friend.id]?.alias ?? ""
                            let usesAlias = !alias.isEmpty && alias != friend.name
                            Button {
                                Task {
                                    if let chat = await store.openFriend(friend) { openChat(chat) }
                                }
                            } label: {
                                RoomIdentityRow(name: usesAlias ? alias : friend.name,
                                                detail: usesAlias ? "\(friend.name) · \(friend.summary)" : friend.summary,
                                                kind: .person, avatar: .init(personID: friend.id))
                            }
                            .buttonStyle(.plain)
                            .listRowBackground(Color.clear)
                        }
                    }
                }
                if !agents.isEmpty {
                    Section("Agents") {
                        ForEach(agents, id: \.id) { agent in
                            let identity = RoomIdentityRow(name: store.nickname(for: agent.id) ?? agent.name, detail: agent.directoryDetail(matching: query),
                                                           kind: .agent, status: RoomAgent.directoryStatusTitle(agent.status),
                                                           avatar: store.agentAvatar(agent.id), store: store)
                            if agent.workspaceToPair != nil || agent.discoveredWithoutConnection || agent.accountWorkspaceOnline == false {
                                NavigationLink {
                                    RoomAgentDetailView(store: store, agent: agent, openChat: openChat)
                                } label: {
                                    identity
                                }
                                .listRowBackground(Color.clear)
                            } else {
                                Button {
                                    Task {
                                        if let chat = await store.openAgent(agent) { openChat(chat) }
                                    }
                                } label: {
                                    identity
                                }
                                .buttonStyle(.plain)
                                .listRowBackground(Color.clear)
                            }
                        }
                    }
                }
            }
            .roomList()
            .navigationTitle("New chat")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $search, prompt: "Search contacts or Agents")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", role: .cancel) { dismiss() } }
            }
        }
    }

}

private struct RoomDirectoryFilterMenu<Content: View>: View {
    let active: Bool
    let value: String
    @ViewBuilder let content: () -> Content

    var body: some View {
        Menu(content: content) {
            Label("Filter", systemImage: active ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
                .labelStyle(.iconOnly)
        }
        .accessibilityValue(value)
    }
}

struct RoomIdentityRow: View {
    let name: String
    let detail: String
    let kind: RoomAvatar.Kind
    var status: String? = nil
    var avatar = RoomAvatarContent()
    var store: RoomStore? = nil
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let large = dynamicTypeSize.isAccessibilitySize
        HStack(alignment: large ? .top : .center, spacing: 13) {
            RoomAvatar(name: name, kind: kind, content: avatar, store: store)
            VStack(alignment: .leading, spacing: 4) {
                Text(name)
                    .font(.headline)
                    .foregroundStyle(.primary)
                if !detail.isEmpty {
                    Text(detail)
                        .font(.subheadline)
                        .foregroundStyle(RoomTheme.secondaryText)
                        .lineLimit(large ? nil : 2)
                }
                if let status, !status.isEmpty {
                    Text(status)
                        .font(.caption)
                        .foregroundStyle(RoomTheme.secondaryText)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 5)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}



struct RoomEmptyView: View {
    let title: LocalizedStringKey
    let symbol: String
    let detail: LocalizedStringKey
    var actionTitle: LocalizedStringKey? = nil
    var action: (() -> Void)? = nil

    var body: some View {
        ContentUnavailableView {
            Label(title, systemImage: symbol)
        } description: {
            Text(detail)
        } actions: {
            if let actionTitle, let action {
                RoomPrimaryButton(title: actionTitle, action: action)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 30)
    }
}

struct RoomLoadingView: View {
    let title: LocalizedStringKey

    var body: some View {
        ProgressView(title)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 50)
    }
}

struct RoomPrimaryButton: View {
    let title: LocalizedStringKey
    var systemImage: String? = nil
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 7) {
                if let systemImage {
                    Image(systemName: systemImage).accessibilityHidden(true)
                }
                Text(title)
            }
            .font(.headline)
            .frame(minHeight: 34)
            .padding(.horizontal, 9)
        }
        .roomProminentButtonStyle()
    }
}

enum RoomTheme {
    static let page = adaptive(light: 0xF2F3F8, dark: 0x11131E)
    static let surface = adaptive(light: 0xFFFFFF, dark: 0x1B1E2C)
    static let secondarySurface = adaptive(light: 0xEAECF5, dark: 0x292D40)
    static let avatarSurface = adaptive(light: 0xE8E9FF, dark: 0x343756)
    static let accent = adaptive(light: 0x433BC4, dark: 0xB8B4FF)
    static let primaryButtonTint = adaptive(light: 0x433BC4, dark: 0x5350B3)
    static let actionFill = adaptive(light: 0x433BC4, dark: 0xB8B4FF)
    static let onAccent = adaptive(light: 0xFFFFFF, dark: 0x1B1938)
    static let outgoing = adaptive(light: 0xDFE3E7, dark: 0x40474E)
    static let agentBubble = adaptive(light: 0xFFFFFF, dark: 0x24282D)
    static let chatLine = adaptive(light: 0xCDD2D7, dark: 0x525A63)
    static let incomingOutline = adaptive(light: 0xE1E4EE, dark: 0x34384A)
    static let incomingBubble = adaptive(light: 0xEFF1F3, dark: 0x353B42)
    static let chatBackground = adaptive(light: 0xFFFFFF, dark: 0x15181B)
    static let attention = adaptive(light: 0xA26000, dark: 0xF5C36B)
    /// De-emphasised text in the chat timeline. The system secondary colour lands near 3.3:1 on
    /// the light chat background; this pair clears 4.5:1 on the background, the bubble and the
    /// time pill while staying clearly quieter than body text.
    static let secondaryText = adaptive(light: 0x636775, dark: 0x9A9EB2)
    static let danger = adaptive(light: 0xC2374B, dark: 0xFF8A93)
    static let profileTint = adaptive(light: 0xDFE4FF, dark: 0x272A4F)
    static let online = adaptive(light: 0x147858, dark: 0x73DDB6)

    // Code block syntax colours, checked against `secondarySurface` (the code block background):
    // 5.71/6.84, 5.55/8.28, 5.77/7.69, 4.78/5.12, 5.17/7.95 and 5.85/7.45.
    static let codeKeyword = adaptive(light: 0x7A3BB5, dark: 0xCFA6FF)
    static let codeString = adaptive(light: 0x1B6B3A, dark: 0x7FDDA4)
    static let codeNumber = adaptive(light: 0x8A4B00, dark: 0xF2B872)
    static let codeComment = adaptive(light: 0x636775, dark: 0x9A9EB2)
    static let codeType = adaptive(light: 0x0B6A8B, dark: 0x6FD3F2)
    static let codeCall = adaptive(light: 0x2B4FC7, dark: 0xA9BEFF)

    /// Stable name colour for a group member, so one person reads the same way in every
    /// message. Both palettes keep contrast against the chat background.
    static func sender(_ name: String) -> Color {
        let palette: [(light: UInt32, dark: UInt32)] = [
            (0xB3261E, 0xFF9E94), (0x8A4B00, 0xF2B872), (0x1B6B3A, 0x7FDDA4),
            (0x0F6A7A, 0x79D8E6), (0x1F4FBF, 0x9DB8FF), (0x7A3BB5, 0xCFA6FF),
            (0xA3246B, 0xFF9CCB)
        ]
        var hash: UInt64 = 5381
        for byte in name.utf8 { hash = hash &* 33 &+ UInt64(byte) }
        let pair = palette[Int(hash % UInt64(palette.count))]
        return adaptive(light: pair.light, dark: pair.dark)
    }

    private static func adaptive(light: UInt32, dark: UInt32) -> Color {
        Color(uiColor: UIColor { traits in
            let rgb = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(
                red: CGFloat((rgb >> 16) & 0xFF) / 255,
                green: CGFloat((rgb >> 8) & 0xFF) / 255,
                blue: CGFloat(rgb & 0xFF) / 255,
                alpha: 1
            )
        })
    }
}

extension View {
    func roomList() -> some View {
        listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(RoomTheme.page.ignoresSafeArea())
    }

    @ViewBuilder
    func roomProminentButtonStyle() -> some View {
        if #available(iOS 26, *) {
            buttonStyle(.glassProminent)
                .tint(RoomTheme.primaryButtonTint)
        } else {
            buttonStyle(.borderedProminent)
        }
    }
}

extension RoomChat {
    fileprivate var directoryPresence: RoomDirectoryPresence? {
        workspaceOnline.map { $0 ? .online : .offline }
    }

    var avatarKind: RoomAvatar.Kind {
        if isAccountGroup { return .group }
        switch kind {
        case .agent: return .agent
        case .friend: return .person
        case .group: return .group
        }
    }

    var isRoomAgent: Bool { isAgentCategory }
}

extension RoomStore {
    func directoryWorkspace(for chat: RoomChat) -> String? {
        guard let agentID = chat.agentID else { return nil }
        return agents.first(where: { $0.id == agentID })?.source
    }
}

extension RoomAgent {
    static func directoryStatusTitle(_ status: String) -> String {
        switch status {
        case "ready": String(localized: "Ready")
        case "unavailable": String(localized: "Unavailable")
        case "unknown": String(localized: "Unknown")
        case "online": String(localized: "Online")
        case "offline": String(localized: "Offline")
        case "login_required": String(localized: "Sign-in required")
        case "not_installed": String(localized: "Not installed")
        case "unsupported": String(localized: "Unsupported")
        case "configuration_required": String(localized: "Setup required")
        case "disconnected": String(localized: "Disconnected")
        case "pairing required": String(localized: "Pairing required")
        case "setup required on Mac": String(localized: "Mac setup needed")
        case "shared": String(localized: "Shared")
        case "allowed": String(localized: "Access granted")
        case "pending": String(localized: "Pending")
        case "denied": String(localized: "Access denied")
        case "expired": String(localized: "Access expired")
        default: status
        }
    }
}

struct FeedbackHistory: Decodable, Equatable, Sendable {
    struct Item: Decodable, Identifiable, Equatable, Sendable {
        let id: String
        let text: String
        let state: String
        let title: String?
        let body: String?
        let reply: String?
        let url: String?
        let issue: Int?
        let publishError: String?
        var pendingReview: Bool { state == "draft" || state == "comment_draft" }
        let createdAt: Double
    }
    let items: [Item]
    let canPublish: Bool

    var processing: Bool { items.contains { $0.state == "thinking" || $0.state == "publishing" } }

    func timeline(owner: String, agent: String) -> [RoomMessage] {
        var originals: [String: String] = [:]
        func remember(_ text: String, id: String) {
            originals[text] = originals[text] == nil ? id : ""
        }
        return items.flatMap { item -> [RoomMessage] in
            let time = Date(timeIntervalSince1970: item.createdAt / 1000)
            if item.state == "registration" {
                // Notices and tool results render from the original item. They must
                // never enter the text selection or forwarding payload.
                return [RoomMessage(id: item.id, text: "", sender: "", isMine: false, time: time)]
            }
            // Agent clients send a Markdown quotation. Jump only when there is
            // a unique earlier original, otherwise keep the full quoted text.
            var text = item.text
            var replyTo: String?
            if text.hasPrefix("> "), let split = text.range(of: "\n\n"), split.upperBound < text.endIndex {
                let lines = text[..<split.lowerBound].split(separator: "\n", omittingEmptySubsequences: false)
                let quoted = lines.map { $0.dropFirst(2) }.joined(separator: "\n")
                if lines.allSatisfy({ $0.hasPrefix("> ") }), let id = originals[quoted], !id.isEmpty {
                    text = String(text[split.upperBound...])
                    replyTo = id
                }
            }
            remember(text, id: item.id + "/input")
            var rows = [RoomMessage(id: item.id + "/input", text: text, sender: owner, isMine: true, time: time, replyTo: replyTo)]
            if let reply = item.reply, !reply.isEmpty {
                remember(reply, id: item.id + "/reply")
                rows.append(RoomMessage(id: item.id + "/reply", text: reply, sender: agent, isMine: false, time: time, isAgent: true))
            }
            if item.title != nil || ["thinking", "failed", "uncertain", "publishing"].contains(item.state) {
                rows.append(RoomMessage(id: item.id, text: "", sender: agent, isMine: false, time: time, isAgent: true))
            }
            return rows
        }
    }
}

struct FeedbackPortrait: View {
    var body: some View {
        Text("🦊").font(.system(size: 30)).frame(width: 46, height: 46)
            .background(.orange.opacity(0.18), in: Circle()).accessibilityHidden(true)
    }
}

struct RoomIssueToolResult: View {
    let store: RoomStore
    let item: FeedbackHistory.Item
    let sessionID: UUID

    var body: some View {
        if item.state == "registration" {
            Text("New registration · \(item.text) · \(Date(timeIntervalSince1970: item.createdAt / 1000).formatted())")
                .font(.footnote).foregroundStyle(.secondary)
        } else {
            if let title = item.title, let body = item.body {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Public · Kubbot → getyak/pile-in").font(.caption)
                    if let issue = item.issue, let url = URL(string: "https://github.com/getyak/pile-in/issues/\(issue)") {
                        Link("Comment on #\(String(issue))", destination: url)
                            .font(.headline).accessibilityIdentifier("room-feedback-target")
                    } else {
                        Text(verbatim: title).font(.headline)
                    }
                    Text(verbatim: body).font(.callout).textSelection(.enabled)
                    if item.pendingReview {
                        if let error = item.publishError {
                            if error == "rejected" { Text("GitHub rejected this submission.") }
                            else { Text("Couldn’t reach GitHub. Try again later.") }
                        }
                        Text("Check for private details. Send edits to replace this draft.").font(.footnote)
                        HStack {
                            Button("Cancel") { decide(false) }.accessibilityIdentifier("room-feedback-cancel")
                            Spacer()
                            Button { decide(true) } label: { item.issue == nil ? Text("Publish issue") : Text("Post comment") }
                                .buttonStyle(.borderedProminent).disabled(store.feedbackHistory?.canPublish != true)
                                .accessibilityIdentifier("room-feedback-confirm")
                        }.disabled(store.busy || store.feedbackBusy)
                    }
                    if let url = item.url, url.wholeMatch(of: /https:\/\/github\.com\/getyak\/pile-in\/issues\/[0-9]+(?:#issuecomment-[0-9]+)?/) != nil,
                       let link = URL(string: url) {
                        Link(destination: link) { item.issue == nil ? Text("View issue on GitHub") : Text("View comment") }
                    }
                }
                .roomToolCard()
                .accessibilityElement(children: .contain).accessibilityIdentifier("room-feedback-card")
            }
            switch item.state {
            case "thinking", "publishing": ProgressView()
            case "cancelled": Text("Cancelled").foregroundStyle(.secondary)
            case "changed": Text("Issue changed. Ask me to check the discussion again.")
            case "superseded": Text("Replaced draft").foregroundStyle(.secondary)
            case "failed": Text("Could not prepare a reply. Try again without personal data.")
            case "uncertain": Text("Submission unconfirmed. Check GitHub before resending.")
            default: EmptyView()
            }
        }
    }

    private func decide(_ publish: Bool) {
        Task { await store.decideIssue(item, publish: publish, sessionID: sessionID) }
    }
}
