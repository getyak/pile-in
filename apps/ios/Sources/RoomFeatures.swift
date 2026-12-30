import Combine
import PhotosUI
import QuickLook
import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct RoomJumpToLatestButton: View {
    let accessibilityID: String
    var unseenCount = 0
    var inTitle = false
    let action: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var badge: some View {
        Text(unseenCount > 99 ? "99+" : "\(unseenCount)")
            .font(.caption2.weight(.bold))
            .foregroundStyle(RoomTheme.onAccent)
            .padding(.horizontal, 5)
            .padding(.vertical, 2)
            .background(RoomTheme.actionFill, in: .capsule)
            .accessibilityHidden(true)
    }

    var body: some View {
        Button(action: action) {
            let arrow = Label("Jump to latest message", systemImage: "arrow.down")
                .labelStyle(.iconOnly)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(RoomTheme.accent)
            if inTitle {
                HStack(spacing: 4) {
                    arrow
                    if unseenCount > 0 { badge }
                }
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(.rect)
            } else {
                arrow
                    .frame(width: 44, height: 44)
                    .contentShape(.circle)
                    .glassEffect(.regular.interactive(), in: .circle)
            }
        }
        .buttonStyle(.plain)
        .overlay(alignment: .topTrailing) {
            if !inTitle, unseenCount > 0 { badge.offset(x: 6, y: -6) }
        }
        .transition(reduceMotion ? .identity : .scale(scale: 0.86, anchor: .bottomTrailing).combined(with: .opacity))
        .accessibilityIdentifier(accessibilityID)
        .accessibilityValue(unseenCount == 1 ? String(localized: "1 new message") :
            unseenCount > 0 ? String(localized: "\(unseenCount) new messages") : "")
        .padding(.trailing, inTitle ? 8 : 17)
        .padding(.bottom, inTitle ? 0 : 8)
    }
}

struct RoomChatView: View {
    let store: RoomStore
    let chat: RoomChat
    let isActiveChat: Bool
    let allowReadObservation: Bool
    let manualUnreadAtOpen: RoomConversationOpenRead?
    let openContact: (() -> Void)?
    let openProfile: (String, Bool) -> Void
    @State private var timestampReveal: CGFloat = 0
    @State private var selectedMember: RoomMessage?
    @State private var safetyAction: RoomSafetyAction?
    let openDeviceAgent: (RoomAgent, String) -> Void
    let stageForward: (RoomChat, String) -> Bool
    let excerpt: RoomAgentExcerptRoute?
    let stageExcerpt: (RoomAgentExcerptRoute, String) -> Bool
    let isExcerptActive: (RoomAgentExcerptRoute) -> Bool
    let clearExcerpt: (RoomAgentExcerptRoute) -> Void
    @Binding var excerptSubmission: RoomAgentExcerptSubmission?
    let draftActions: RoomDraftActions
    @Binding var draft: String

    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.calendar) private var calendar
    @State private var sending = false
    @State private var sendingAgentID: String?
    @State private var uncertainAgentRemoval: String?
    @State private var uncertainTextRemoval: String?
    @State private var nearBottom = true
    @State private var unseenCount = 0
    @State private var incomingFeedback = 0
    @State private var composerSheet: RoomChatComposerSheet?
    @State private var opensFilesAfterPanel = false
    @State private var dictationError: String?
    @State private var isDictating = false
    @State private var inputPress: RoomDictationPressGesture.Event?
    @State private var quickPhoto: PhotosPickerItem?
    @State private var directFile: RoomDirectFile?
    @State private var directFileURL: URL?
    @State private var fileError: String?
    @State private var pickingScope: RoomFriendsHistoryContext.Scope?

    private var directScope: RoomFriendsHistoryContext.Scope? {
        store.friendMediaScope(in: chat)
    }
    @State private var visibleTailID: String?
    @State private var visibleAgentReplies: Set<String> = []
    @State private var entryReminder: RoomConversationOpenRead?
    @State private var entryRequest: RoomManualUnreadRequest?
    @State private var timelineReadGeneration = 0
    @State private var topVisibleMessageID: String?
    @State private var readingPosition = RoomChatReadingPosition()
    @State private var followingInitialTail = false
    @State private var correctedTailID: String?
    @State private var olderHistoryRequest: OlderHistoryRequest?
    @State private var olderHistoryError: OlderHistoryRequest?
    @State private var attemptedLoad = false
    @State private var historyRetry = 0
    @State private var showsGroupRoster = false
    @State private var agentReply: RoomMessage?
    @State private var comparingDrafts = false
    @State private var photoSelection: RoomChatPhotoSelection?
    @State private var photoSelectionScope: RoomFriendImageScope?
    @State private var photoDraft: RoomFriendPhoto?
    @State private var photoDraftScope: RoomFriendImageScope?
    @State private var photoCaption = ""
    @State private var photoViewer = RoomChatPhotoViewer()
    @State private var photoError: String?
    @State private var mediaPreviewURL: URL?
    @State private var mediaPreviewTask: Task<Void, Never>?
    @State private var mediaPreviewError: String?
    @State private var textAttachmentDraft = RoomOwnedTextAttachmentDraft()
    @State private var textAttachmentDraftScope: RoomOwnedTextAttachmentScope?
    @State private var showsTextFileImporter = false
    @State private var textFilePickerID: UUID?
    @State private var textFileImport: RoomTextFileImport?
    @State private var textAttachmentSendAttempt: UUID?
    @State private var textAttachmentError: String?
    @State private var confirmsDiscardingAttachmentRetry = false
    @State private var pairedReactionPending = false
    @State private var reactionAttempt: ReactionAttempt?
    @State private var groupPinRequest: GroupPinRequest?
    @State private var groupPinJump: GroupPinJump?
    @State private var groupPinContext: GroupPinHistory?
    @State private var groupPinError: String?
    @State private var excerptReview: RoomAgentExcerptReview?
    @State private var excerptAttempt: ExcerptAttempt?
    @State private var composerFocused = false
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @Environment(\.dismiss) private var dismissChat
    @State private var landscapeLineLimit: Int?
    private var compactComposer: Bool {
        verticalSizeClass == .compact && isActiveChat && composerFocused && landscapeLineLimit != nil
    }
    @State private var sendFeedback = 0
    @State private var isComposing = false

    private struct TimelineRow: Identifiable {
        let message: RoomMessage
        let previous: RoomMessage?
        let previousTime: Date?
        var next: RoomMessage? = nil
        var pending: RoomStore.PendingFriendsText? = nil
        var media: RoomStore.PendingMedia? = nil
        var waitingForAgentReceipt = false

        var id: String { message.timelineID }
    }

    @State private var lastRead: (key: TimelineLoad, time: ContinuousClock.Instant)?

    private var timelineLoad: TimelineLoad {
        TimelineLoad(phase: isActiveChat ? scenePhase : .inactive,
                     retry: historyRetry,
                     friendsGeneration: chat.kind == .agent && !chat.isService ? nil : store.friendsTimelineGeneration,
                     agentActivity: chat.kind == .agent ? chat.time : nil,
                     historyVersion: store.synchronizedHistoryVersion(chat.id))
    }

    private struct TimelineLoad: Equatable {
        let phase: ScenePhase
        let retry: Int
        let friendsGeneration: Int?
        let agentActivity: Date?
        let historyVersion: String?
    }

    private struct VisibleRead: Equatable {
        let messageId: String
        let sessionID: UUID
        let generation: Int
        let synchronizes: Bool
    }

    private struct VisibleAgentRead: Equatable {
        let tail: RoomStore.AgentReadTail
        let sessionID: UUID
    }

    private struct OpenRead: Equatable {
        let ticket: RoomConversationOpenRead
        let generation: Int
    }

    private struct OlderHistoryRequest: Equatable {
        let context: RoomFriendsHistoryContext
        let replyID: String?
        let attempt = UUID()
    }

    private var historyContext: RoomFriendsHistoryContext? {
        guard isActiveChat, scenePhase == .active else { return nil }
        return store.friendsHistoryContext(in: chat)
    }

    private var activeHistoryRequest: OlderHistoryRequest? {
        guard let olderHistoryRequest, olderHistoryRequest.context == historyContext else { return nil }
        return olderHistoryRequest
    }

    private struct ReactionAttempt: Equatable {
        let context: RoomFriendReactionContext
        let messageID: String
        let choice: RoomFriendReactionChoice
    }

    private struct GroupPinRequest: Equatable {
        let access: RoomFriendGroupPinAccess
        let messageID: String
        let pinned: Bool
    }

    private struct GroupPinJump: Equatable {
        let access: RoomFriendGroupPinAccess
        let messageID: String
    }

    private struct GroupPinHistory: Identifiable {
        let id: String
        let messages: [RoomMessage]
    }

    private var groupPinAccess: RoomFriendGroupPinAccess? {
        guard isActiveChat, allowReadObservation, scenePhase == .active else { return nil }
        return store.friendGroupPinAccess(in: chat)
    }

    private struct ExcerptAttempt: Equatable {
        let id = UUID()
        let submission: RoomAgentExcerptSubmission
    }

    // A member sheet can obscure the newest message without removing the timeline.
    private var showingGroupDetails: Bool { showsGroupRoster || selectedMember != nil }

    private var canInteractWithReactions: Bool {
        isActiveChat && allowReadObservation && scenePhase == .active && !showingGroupDetails && viewingPhoto == nil
    }

    private var reactionAccess: RoomFriendReactionContext? {
        guard canInteractWithReactions else { return nil }
        return store.friendReactionContext(in: chat)
    }

    private var photoScope: RoomFriendImageScope? {
        isActiveChat ? store.friendImageScope(in: chat) : nil
    }

    private var photoWriteEligible: Bool {
        guard let photoScope else { return false }
        return store.canSendFriendImage(in: chat, scope: photoScope)
    }

    private var textAttachmentScope: RoomOwnedTextAttachmentScope? {
        isActiveChat ? store.ownedTextAttachmentScope(in: chat) : nil
    }

    private var textAttachmentsAvailable: Bool {
        guard let scope = textAttachmentScope else { return false }
        return store.canSendOwnedTextAttachments(in: chat, scope: scope)
    }

    private var viewingPhoto: RoomMessage? {
        guard let photoScope, photoViewer.scope == photoScope,
              scenePhase != .background, let id = photoViewer.messageID else { return nil }
        return messages.first { $0.id == id && $0.friendImage != nil }
    }

    private var canObserveTimeline: Bool {
        allowReadObservation && scenePhase == .active && !showingGroupDetails && viewingPhoto == nil && composerSheet == nil
            && excerptReview == nil && !showsTextFileImporter && !confirmsDiscardingAttachmentRetry && uncertainTextRemoval == nil
            && groupPinContext == nil && !comparingDrafts
    }

    private var visibleRead: VisibleRead? {
        guard canObserveTimeline, timelineReadGeneration > 0,
              let tail = store.friendsReadTailID(in: chat), visibleTailID == tail else { return nil }
        return VisibleRead(messageId: tail, sessionID: store.accountSessionID,
                           generation: store.friendsTimelineGeneration,
                           synchronizes: store.supportsPrivateReadPositions)
    }

    private var visibleAgentRead: VisibleAgentRead? {
        guard canObserveTimeline, let tail = store.agentReadTail(in: chat),
              visibleAgentReplies.contains(tail.messageID) else { return nil }
        return .init(tail: tail, sessionID: store.accountSessionID)
    }

    private var canAcknowledgeVisit: Bool {
        canObserveTimeline && (store.hasFreshReadTimeline(in: chat) || (chat.kind == .agent && !messages.isEmpty))
    }

    private var openRead: OpenRead? {
        guard canAcknowledgeVisit, let ticket = entryReminder, store.canClearManualUnread(ticket, in: chat) else { return nil }
        return .init(ticket: ticket, generation: timelineReadGeneration)
    }

    private var groupDetail: FriendGroupDetail? { store.groupDetails[chat.id] }

    private var messages: [RoomMessage] {
        store.messages[chat.id] ?? []
    }

    /// The other side is still working: its portrait with an animated typing bubble. Only a run
    /// that is actually producing output gets typing dots. Every other live phase says what it
    /// is doing instead, so a run that is blocked on the owner's decision never looks like it is
    /// still writing.
    private func peerTypingRow(phase: AgentRunPhase) -> some View {
        HStack(alignment: .bottom, spacing: RoomBubbleMetrics.avatarSpacing) {
            RoomAvatar(name: chat.title, kind: chat.avatarKind, size: RoomBubbleMetrics.avatarSize,
                       content: store.avatar(for: chat), store: store)
            Group {
                if phase == .running {
                    RoomTypingIndicator()
                } else {
                    HStack(spacing: 6) {
                        // The bubble already carries the phase as its accessibility label.
                        Image(systemName: phase.symbol)
                            .foregroundStyle(phase.roomTint)
                            .accessibilityHidden(true)
                        Text(phase.title)
                            .foregroundStyle(RoomTheme.secondaryText)
                    }
                    .font(.footnote)
                }
            }
            .padding(.horizontal, 15)
            .padding(.vertical, 13)
            .background {
                RoomBubbleShape(isMine: false, grouping: .single).fill(RoomTheme.incomingBubble)
            }
            // The icon is hidden and the text is visible, so without this VoiceOver would read the
            // phase twice: once from the container label and once from the text itself.
            .accessibilityElement(children: .combine)
            .accessibilityLabel(Text(phase.title))
            Spacer(minLength: 0)
        }
        .accessibilityIdentifier("room-chat-typing")
        .transition(reduceMotion ? .opacity : .opacity.combined(with: .move(edge: .bottom)))
    }

    /// Timeline above the read-only banner or the composer, with the send-side tasks.
    private func chatColumn(scroll: ScrollViewProxy, rows: [TimelineRow], tailID: String?, loadingOlder: Bool) -> some View {
        VStack(spacing: 0) {
            if compactComposer { compactChatControls(scroll, hasTail: tailID != nil) }
            if let access = groupPinAccess, let detail = groupDetail, let pins = detail.messagePins {
                groupPinsBar(pins, access: access, canManage: detail.canManageMessagePins == true, scroll: scroll)
                    .id(access)
            }
            timelineScroll(scroll: scroll, rows: rows, tailID: tailID, loadingOlder: loadingOlder)
                // An empty loading stack has no measured rows. Start the first nonempty
                // Agent page with a fresh bottom anchor after the placeholder goes away.
                .id(chat.kind == .agent && rows.isEmpty)
            if let notice = store.sharedReadOnlyNotice(chat) {
                sharedReadOnlyBanner(notice)
            } else {
                VStack(spacing: 0) {
                    if let comparison = draftActions.comparison {
                        RoomDraftComparison(draft: comparison, detail: groupDetail, messages: messages,
                                            showing: $comparingDrafts, choose: draftActions.choose)
                            .onDisappear { comparingDrafts = false }
                    }
                    composer
                }
                .background(chat.kind == .friend ? Color(uiColor: .systemBackground) : RoomTheme.page)
            }
        }
        .task(id: textAttachmentSendAttempt) { await sendTextAttachments(scroll: scroll) }
        .task(id: excerptAttempt) {
            guard let attempt = excerptAttempt else { return }
            let submission = attempt.submission
            defer {
                if excerptAttempt == attempt {
                    excerptAttempt = nil
                    sending = false
                }
            }
            let outcome = await store.sendAgentExcerpt(submission) {
                excerptAttempt == attempt && isExcerptActive(submission.route)
            }
            guard !Task.isCancelled, excerptAttempt == attempt else { return }
            excerptSubmission = outcome.pending(after: submission, previous: excerptSubmission)
            if case .sent = outcome {
                clearExcerpt(submission.route)
            }
        }
    }

    /// The scrolling timeline with its anchors, dialogs and the jump-to-latest control.
    private func timelineScroll(scroll: ScrollViewProxy, rows: [TimelineRow], tailID: String?, loadingOlder: Bool) -> some View {
        // The initial bottom anchor already handles a short page. A fixed
        // scroll target and a visibility callback can otherwise fight each
        // other while SwiftUI measures a conversation shorter than the screen.
        return ScrollView {
            timeline(scroll: scroll, tailID: tailID, loadingOlder: loadingOlder, rows: rows)
                .padding(.horizontal, chat.kind == .friend ? 10 : 14)
                .padding(.top, 12)
                .padding(.bottom, compactComposer ? 0 : 12)
                .frame(maxWidth: 820)
                .frame(maxWidth: .infinity)
        }
        .roomChatTimestampSwipe(reveal: $timestampReveal)
        .scrollPosition(id: followingInitialTail ? .constant(nil) : $topVisibleMessageID,
                        anchor: followingInitialTail ? .bottom : (compactComposer ? .center : .top))
        .onScrollPhaseChange { previous, phase, context in
            if phase == .interacting { followingInitialTail = false }
            readingPosition.setMoving(phase == .interacting || phase == .decelerating)
            // The lazy stack can revise its height during deceleration. Reconcile
            // the end state against the final geometry of the reader's gesture.
            if phase == .idle, previous == .decelerating || previous == .interacting {
                let geometry = context.geometry
                nearBottom = RoomTimelineViewport.isNearBottom(geometry.contentSize.height - geometry.visibleRect.maxY)
            }
        }
        .onScrollTargetVisibilityChange(idType: String.self, threshold: 0.99) { ids in
            guard verticalSizeClass != .compact, isActiveChat, composerFocused, !nearBottom else { return }
            // The first scroll-position target can be a sliver under the navigation bar.
            // A message taller than the viewport can leave no complete targets.
            // Clear the previous candidate in that case.
            let visible = Set(ids)
            let fullRows = rows.compactMap { visible.contains($0.id) ? $0.id : nil }
            readingPosition.updateVisible(fullRows)
        }
        .background {
            RoomChatRotationObserver(anchor: readingPosition.anchor) { anchor in
                guard compactComposer, let id = readingPosition.take(anchor) else { return }
                guard !nearBottom, !followingInitialTail, rows.contains(where: { $0.id == id }) else { return }
                // A one-off proxy scroll can be undone by a stale bound position
                // on the next update (for example when a message arrives).
                topVisibleMessageID = id
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
        .onChange(of: isActiveChat && composerFocused) { _, editing in
            if !editing { readingPosition.clear() }
        }
        .onChange(of: verticalSizeClass == .compact && composerFocused) { _, editing in
            // Rotation and the keyboard can resize the timeline in separate passes.
            // Hold the tail only for a reader who was there before the transition.
            if editing, nearBottom, isActiveChat {
                followingInitialTail = true
                topVisibleMessageID = nil
            }
        }
        .onChange(of: isActiveChat, initial: true) { _, active in
            correctedTailID = nil
            if active, chat.kind == .agent {
                followingInitialTail = true
                topVisibleMessageID = nil
            } else {
                followingInitialTail = false
            }
        }
        .defaultScrollAnchor(.bottom, for: .initialOffset)
        .defaultScrollAnchor(.bottom, for: .alignment)
        .defaultScrollAnchor(followingInitialTail || nearBottom ? .bottom : .top, for: .sizeChanges)
        .scrollDismissesKeyboard(.interactively)
        .sensoryFeedback(.impact(weight: .light), trigger: incomingFeedback)
        // Let the size-change anchor follow the keyboard. Repeated scrollTo calls
        // during the transition would start new layout passes as the offset changes.
        .onScrollGeometryChange(for: RoomTimelineViewport.self) { geometry in
            RoomTimelineViewport(height: geometry.containerSize.height,
                                 gap: geometry.contentSize.height - geometry.visibleRect.maxY,
                                 followingTail: followingInitialTail, editing: composerFocused)
        } action: { previous, current in
            guard isActiveChat, current.height > 0 else { return }
            if nearBottom != current.atEnd { nearBottom = current.atEnd }
            if followingInitialTail {
                // A lazy stack can oscillate between two estimates for the same
                // row. Record the correction before scrolling, once per tail.
                if let id = current.correction(for: rows.last?.id, lastCorrected: correctedTailID) {
                    correctedTailID = id
                }
            } else if previous.atEnd, current.height < previous.height, !current.atEnd {
                withAnimation(reduceMotion ? nil : .snappy) { scroll.scrollTo("timeline-bottom", anchor: .bottom) }
            }
        }
        .onChange(of: correctedTailID) { _, id in
            guard let id, id == rows.last?.id, isActiveChat, followingInitialTail, !composerFocused else { return }
            scroll.scrollTo("timeline-bottom", anchor: .bottom)
        }
        .onChange(of: sendFeedback) {
            withAnimation(reduceMotion ? nil : .snappy) { scroll.scrollTo("timeline-bottom", anchor: .bottom) }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
            // A lazy timeline can finish resizing with the tail behind the keyboard.
            // Correct that once on presentation, never from the changing offset.
            guard isActiveChat, composerFocused, followingInitialTail, !nearBottom, !rows.isEmpty else { return }
            scroll.scrollTo("timeline-bottom", anchor: .bottom)
        }
        .onChange(of: rows.last?.id, initial: chat.kind == .agent) { _, latest in
            if latest != nil, followingInitialTail, chat.kind == .agent {
                scroll.scrollTo("timeline-bottom", anchor: .bottom)
            } else if latest != nil, nearBottom {
                withAnimation(reduceMotion ? nil : .snappy) { scroll.scrollTo("timeline-bottom", anchor: .bottom) }
            }
        }
        .onChange(of: messages.last?.timelineID) { previous, latest in
            guard let previous, let latest,
                  let index = messages.firstIndex(where: { $0.timelineID == previous }) else { return }
            let arrived = messages.dropFirst(index + 1).count { !$0.isMine }
            guard arrived > 0 else { return }
            if nearBottom {
                if rows.last?.id != latest {
                    withAnimation(reduceMotion ? nil : .snappy) { scroll.scrollTo("timeline-bottom", anchor: .bottom) }
                }
            } else {
                unseenCount += arrived
            }
            if isActiveChat, scenePhase == .active { incomingFeedback += 1 }
        }
        .onChange(of: nearBottom) { _, isNear in
            if isNear { unseenCount = 0 }
        }
        .confirmationDialog("Remove this pending message?", isPresented: Binding(
            get: { uncertainTextRemoval != nil },
            set: { if !$0 { uncertainTextRemoval = nil } }
        ), titleVisibility: .visible) {
            Button("Remove from queue", role: .destructive) {
                if let id = uncertainTextRemoval { store.removePendingFriendsText(in: chat, id: id) }
                uncertainTextRemoval = nil
            }
        } message: {
            Text("The message may already have reached the conversation. Removing it only clears this iPhone’s pending copy.")
        }
        .confirmationDialog("Remove this pending message?", isPresented: Binding(
            get: { uncertainAgentRemoval != nil },
            set: { if !$0 { uncertainAgentRemoval = nil } }
        ), titleVisibility: .visible) {
            Button("Remove from queue", role: .destructive) {
                if let id = uncertainAgentRemoval { store.discardAgentMessage(in: chat, id: id) }
                uncertainAgentRemoval = nil
            }
        } message: {
            Text("The message may already have reached the conversation. Removing it only clears this iPhone’s pending copy.")
        }
        .accessibilityIdentifier("room-chat-detail")
        .overlay(alignment: .bottomTrailing) {
            if !compactComposer, !nearBottom, tailID != nil { jumpControl(scroll) }
        }
        .animation(reduceMotion ? nil : .smooth(duration: 0.22), value: nearBottom)
    }

    /// Banner shown instead of the composer while a shared conversation is read-only.
    private func sharedReadOnlyBanner(_ notice: String) -> some View {
        let expired = store.isExpiredSharedChat(chat)
        return VStack(alignment: .leading, spacing: 0) {
            Label(notice, systemImage: expired ? "clock" : "lock")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .accessibilityIdentifier(expired ? "room-shared-chat-expired" : "room-shared-chat-approval-state")
            if let requestId = store.pendingSharedRequest(in: chat) {
                Button {
                    Task { await store.withdrawSharedRequest(requestId, in: chat) }
                } label: {
                    Text("Withdraw request").font(.subheadline.weight(.medium)).frame(minHeight: 44)
                }
                .disabled(store.busy)
                .accessibilityIdentifier("room-shared-chat-withdraw-request")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(.bar)
    }

    /// Phase of the run the other side is still working on, when the timeline knows about one.
    private var peerComposingPhase: AgentRunPhase? {
        guard let last = messages.last else { return nil }
        switch last.agentJobState {
        case "queued": return .queued
        case "running": return .running
        default: break
        }
        if let run = last.trackableRun, let phase = run.phase, !phase.isTerminal { return phase }
        return nil
    }

    private var canOfferAgentExcerpt: Bool {
        allowReadObservation && scenePhase == .active && chat.kind == .agent && !store.agentExcerptOptions.isEmpty
    }

    private var canReviewExcerpt: Bool {
        guard let excerptReview else { return false }
        return canOfferAgentExcerpt && store.isCurrentAgentExcerptOrigin(excerptReview.origin)
    }

    private var groupTarget: String? {
        get { draftActions.context().targetAgentId }
        nonmutating set { draftActions.editContext { $0.targetAgentId = newValue } }
    }

    private var replyID: String? {
        chat.kind == .agent ? agentReply?.id : draftActions.context().replyTo
    }

    private var replyTarget: RoomMessage? {
        get {
            if chat.kind == .agent { return agentReply }
            guard let replyID else { return nil }
            return messages.first { $0.id == replyID }
        }
        nonmutating set {
            if chat.kind == .agent { agentReply = newValue; return }
            draftActions.editContext { $0.replyTo = newValue?.id }
        }
    }

    private var pending: [RoomApproval] {
        store.approvals.filter { $0.threadId == chat.id && $0.isRoomPending }
    }

    var body: some View {
        let tailID = messages.last?.id
        let pendingText = store.pendingFriendsText(in: chat)
        let rows = timelineRows(pendingText: pendingText)
        let read = visibleRead
        let agentRead = visibleAgentRead
        let opened = openRead
        let olderRequest = activeHistoryRequest
        let pickerID = textFilePickerID
        let reaction = reactionAttempt?.context == reactionAccess ? reactionAttempt : nil
        ScrollViewReader { scroll in
            chatColumn(scroll: scroll, rows: rows, tailID: tailID, loadingOlder: olderRequest != nil)
        }
        // Under 260 points the normal title and input can leave less than two
        // lines of conversation. Observe the bottom edge so hiding the title
        // doesn't change the measurement, and keep it when using a hardware keyboard.
        .onGeometryChange(for: Int?.self) { geometry in
            let height = geometry.frame(in: .global).maxY
            // Leave room for the 44-point title and a message at XXXL. The native
            // text view scrolls to the caret without shortening the draft.
            guard height < 260 else { return nil }
            return height < 195 ? 1 : 2
        } action: { landscapeLineLimit = $0 }
        .background(RoomChatBackground())
        .navigationTitle(store.displayTitle(for: chat))
        .navigationBarTitleDisplayMode(.inline)
        .toolbarVisibility(compactComposer ? .hidden : .automatic, for: .navigationBar)
        .toolbarVisibility(.hidden, for: .tabBar)
        .toolbar {
            if let openContact {
                ToolbarItem(placement: .principal) {
                    titleDisclosure(purpose: "View contact details", action: openContact)
                        .accessibilityIdentifier("room-chat-contact")
                }
            } else if chat.isGroupCategory {
                ToolbarItem(placement: .principal) {
                    titleDisclosure(purpose: "View group members", action: openRoster)
                        .accessibilityIdentifier("room-group-roster-button")
                }
            } else if chat.kind == .agent, let id = chat.agentID {
                ToolbarItem(placement: .principal) {
                    titleDisclosure(purpose: "View Agent details") { openProfile(id, true) }
                        .accessibilityIdentifier("room-chat-agent")
                }
            }
            if chat.isGroupCategory {
                ToolbarItem(placement: .topBarTrailing) {
                    RoomGroupMore(action: openRoster)
                }
            }
            if !store.deviceAgents(chat.id).isEmpty {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Section(draft.isEmpty ? String(localized: "Open Agent chat") : String(localized: "Copy draft to Agent chat")) {
                            ForEach(store.deviceAgents(chat.id)) { agent in
                                Button(agent.name) { openDeviceAgent(agent, draft) }
                            }
                        }
                    } label: {
                        Label("Agents", systemImage: "sparkles")
                    }
                    .accessibilityIdentifier("room-device-agents")
                }
            }
            if store.tracksAgentRun(in: chat) {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Stop tracking run", systemImage: "xmark.circle") { store.stopTrackingAgentRun() }
                        .accessibilityIdentifier("room-stop-tracking-run")
                }
            } else if let run = store.scheduledRuns[chat.id], run.phase?.isTerminal == false,
                      store.canTrackAgentRun(in: chat) {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Track scheduled run", systemImage: "clock.arrow.circlepath") {
                        Task { await store.trackAgentRun(run, in: chat) }
                    }
                    .disabled(store.isStartingAgentRunActivity)
                    .accessibilityValue(run.phase.map { Text($0.title) } ?? Text(""))
                    .accessibilityIdentifier("room-track-scheduled-run-\(run.runId)")
                }
            }
        }
        .sheet(item: $composerSheet, onDismiss: {
            if opensFilesAfterPanel {
                opensFilesAfterPanel = false
                if let directScope {
                    pickingScope = directScope
                    showsTextFileImporter = true
                } else if isActiveChat { chooseTextFiles() }
            }
        }) { sheet in
            switch sheet {
            case .attachments:
                if isActiveChat { attachmentPanel(sessionID: store.accountSessionID) }
            case .select(let request):
                if shareableText(for: request) != nil {
                    RoomSelectionPanel(rows: messages.compactMap(\.selectableRow), initial: request.messageID,
                        destinations: forwardDestinations, resolve: { rows in
                            guard isActiveChat, scenePhase == .active, request.sessionID == store.accountSessionID else { return nil }
                            return RoomTextRow.resolve(rows, in: messages.compactMap(\.selectableRow))
                        }, forward: stageForward)
                }
            case .share(let request):
                if let text = shareableText(for: request) {
                    RoomChatSharePanel(text: text, destinations: forwardDestinations, load: {
                        shareableText(for: request)
                    }) { destination in
                        guard let current = shareableText(for: request) else { return false }
                        return stageForward(destination, current)
                    }
                }
            }
        }
        .onChange(of: isActiveChat) { _, active in
            if !active {
                showsGroupRoster = false
                opensFilesAfterPanel = false
                composerSheet = nil
            }
        }
        .onChange(of: store.accountSessionID) { _, _ in
            selectedMember = nil
            showsGroupRoster = false
            sendingAgentID = nil
            uncertainAgentRemoval = nil
            opensFilesAfterPanel = false
            composerSheet = nil
        }
        .onChange(of: composerSheet != nil) { _, presented in
            if presented { composerFocused = false }
        }
        .sheet(item: $selectedMember) { member in
            if let id = member.senderId, let detail = groupDetail {
                RoomGroupMemberCard(store: store, detail: detail, id: id, isAgent: member.isAgent)
                    .presentationDetents([.medium, .large])
            }
        }
        .sheet(isPresented: $showsGroupRoster) {
            if chat.isAccountGroup {
                RoomReadOnlyRoster(members: store.accountRoster(chat.id), encrypted: false)
            } else if let groupDetail {
                RoomGroupRoster(detail: groupDetail, store: store)
            } else {
                RoomReadOnlyRoster(members: nil, encrypted: false, retry: {
                    _ = await store.loadMessages(chat: chat)
                })
            }
        }
        .sheet(isPresented: Binding(get: { viewingPhoto != nil }, set: { if !$0 { photoViewer = RoomChatPhotoViewer() } })) {
            RoomFriendPhotoPreview(photo: photoViewer.photo, image: photoViewer.image, error: photoViewer.error) {
                photoViewer.error = nil
                photoViewer.attempt = UUID()
            }
        }
        .sheet(item: $excerptReview) { review in
            if canReviewExcerpt {
                RoomAgentExcerptView(review: review, store: store) { route, text in
                    guard canReviewExcerpt, excerptReview?.id == review.id else { return false }
                    return stageExcerpt(route, text)
                }
            }
        }
        .onChange(of: canReviewExcerpt) { _, available in
            if !available { excerptReview = nil }
        }
        .onChange(of: excerpt) { previous, next in
            guard let previous, previous != next else { return }
            discardExcerptSubmission(previous)
        }
        .quickLookPreview($mediaPreviewURL)
        .onChange(of: mediaPreviewURL) { previous, _ in
            if let previous { try? FileManager.default.removeItem(at: previous.deletingLastPathComponent()) }
        }
        .onChange(of: store.friendMediaScope(in: chat)) { _, _ in clearMediaPreview() }
        .onChange(of: store.accountSessionID) { _, _ in clearMediaPreview() }
        .modifier(RoomSafetyDialog(action: $safetyAction))
        .alert("Couldn’t open attachment", isPresented: showingMediaError) { Button("OK", role: .cancel) { mediaPreviewError = nil } }
        message: { Text(mediaPreviewError ?? "") }
        .onChange(of: photoScope) { _, _ in clearPhotoAccess() }
        .onChange(of: textAttachmentScope) { _, scope in
            if textAttachmentDraftScope != nil && textAttachmentDraftScope != scope {
                clearTextAttachmentDraft()
            }
        }
        .task(id: textAttachmentScope) {
            guard let scope = textAttachmentScope, textAttachmentDraft.files.isEmpty,
                  let pending = store.pendingTextAttachmentDraft(in: chat, scope: scope) else { return }
            textAttachmentDraft = pending
            textAttachmentDraftScope = scope
        }
        .onDisappear {
            followingInitialTail = false
            clearMediaPreview()
            clearTextAttachmentDraft()
            excerptReview = nil
            if let excerpt, excerptSubmission == nil { discardExcerptSubmission(excerpt) }
        }
        .fileImporter(isPresented: $showsTextFileImporter, allowedContentTypes: pickingScope == nil ? [.text] : [.data],
                      allowsMultipleSelection: pickingScope == nil) { result in
            if let pickingScope {
                guard pickingScope == directScope else { return }
                do { directFileURL = try result.get().first }
                catch { fileError = error.localizedDescription }
            } else { receiveTextFiles(result, pickerID: pickerID) }
        } onCancellation: {
            if textFilePickerID == pickerID { textFilePickerID = nil }
        }
        .onChange(of: quickPhoto) { _, item in
            guard let item, canPickPhoto, isActiveChat else { return }
            quickPhoto = nil
            photoSelectionScope = photoScope
            photoSelection = .picker(item)
        }
        .task(id: directFileURL) { await prepareDirectFile() }
        .onChange(of: directScope) { _, _ in
            directFile = nil
            directFileURL = nil
            fileError = nil
        }
        .task(id: textFileImport?.id) { await importTextFiles() }
        .confirmationDialog("Discard attachment retry?", isPresented: $confirmsDiscardingAttachmentRetry) {
            Button("Discard files", role: .destructive) {
                if let id = textAttachmentDraft.pending?.clientId { store.finishPendingTextAttachments(id, in: chat) }
                clearTextAttachmentDraft()
            }
        } message: {
            Text("The previous send may already have reached the Agent.")
        }
        .onChange(of: reactionAccess) { _, _ in reactionAttempt = nil }
        .onChange(of: viewingPhoto?.friendImage) { previous, image in
            if image == nil || (previous != nil && previous != image) { photoViewer = RoomChatPhotoViewer() }
        }
        .task(id: RoomChatPhotoTaskKey(scope: photoScope, attempt: photoSelection)) { await preparePhoto(photoSelection) }
        .task(id: RoomChatPhotoTaskKey(scope: photoScope,
                                      attempt: RoomChatPhotoReadKey(messageID: viewingPhoto?.id, attempt: photoViewer.attempt))) { await readPhoto() }
        .refreshable { await refreshTimeline() }
        .task(id: olderRequest) {
            guard let olderRequest else { return }
            await loadOlderHistory(olderRequest)
        }
        .task(id: reaction) {
            guard let reaction, reactionAccess == reaction.context else { return }
            await store.updateFriendReaction(reaction.choice, to: reaction.messageID,
                                             in: chat, context: reaction.context)
            if !Task.isCancelled, reactionAttempt == reaction { reactionAttempt = nil }
        }
        .task(id: groupPinRequest) {
            guard let request = groupPinRequest, groupPinAccess == request.access else { return }
            defer { if groupPinRequest == request { groupPinRequest = nil } }
            do {
                try await store.setFriendGroupPin(request.messageID, pinned: request.pinned, in: chat, access: request.access)
            } catch {
                if !Task.isCancelled, groupPinAccess == request.access, !(error is CancellationError) {
                    groupPinError = String(localized: "Couldn’t update the pinned message. Try again.")
                }
            }
        }
        .task(id: groupPinJump) {
            guard let jump = groupPinJump, groupPinAccess == jump.access else { return }
            defer { if groupPinJump == jump { groupPinJump = nil } }
            do {
                let rows = try await store.friendGroupPinContext(jump.messageID, in: chat, access: jump.access)
                guard !Task.isCancelled, groupPinJump == jump, groupPinAccess == jump.access else { return }
                groupPinContext = GroupPinHistory(id: jump.messageID, messages: rows)
            } catch {
                if !Task.isCancelled, groupPinAccess == jump.access, !(error is CancellationError) {
                    groupPinError = String(localized: "The pinned message is unavailable.")
                }
            }
        }
        .onChange(of: groupPinAccess) {
            groupPinRequest = nil
            groupPinJump = nil
            groupPinContext = nil
            groupPinError = nil
        }
        .onChange(of: groupDetail?.messagePins) {
            if let context = groupPinContext, groupDetail?.messagePins?.contains(where: { $0.id == context.id }) != true {
                groupPinContext = nil
            }
        }
        .sheet(item: $groupPinContext) { context in
            if groupPinAccess != nil {
                groupPinHistory(context)
            }
        }
        .alert("Pinned messages", isPresented: Binding(
            get: { groupPinError != nil },
            set: { if !$0 { groupPinError = nil } }
        )) {
            Button("OK", role: .cancel) { groupPinError = nil }
        } message: {
            Text(verbatim: groupPinError ?? "")
        }
        .task(id: read) {
            guard let read else { return }
            await store.observeFriendsRead(chat, messageId: read.messageId, sessionID: read.sessionID)
        }
        .task(id: canObserveTimeline && chat.id == RoomChat.cloudBotID ? visibleAgentReplies : []) {
            if canObserveTimeline, chat.id == RoomChat.cloudBotID {
                await store.observeCloudReplies(visibleAgentReplies)
            }
        }
        .onChange(of: agentRead, initial: true) { _, agentRead in
            guard let agentRead else { return }
            store.observeAgentRead(chat, tail: agentRead.tail, sessionID: agentRead.sessionID)
        }
        .onAppear {
            // NavigationLink can be built before a swipe action sets a reminder.
            // Freeze the version at entry. A reminder set while reading belongs to a later visit.
            entryRequest = store.pendingReminder(atEntryTo: chat)
            entryReminder = entryRequest == nil ? store.manualUnreadAtOpen(chat) ?? manualUnreadAtOpen : nil
        }
        .onChange(of: canAcknowledgeVisit ? entryRequest?.id : nil, initial: true) { _, requestID in
            guard let entryRequest, requestID == entryRequest.id else { return }
            store.visitPendingReminder(entryRequest, in: chat)
        }
        .onChange(of: opened, initial: true) { _, opened in
            guard let opened else { return }
            store.acknowledgeVisit(opened.ticket, in: chat)
        }
        .onChange(of: store.messages[chat.id] == nil) { _, unavailable in
            if unavailable {
                agentReply = nil
                clearPhotoAccess()
            }
        }
        .onChange(of: agentReply.map { reply in messages.contains { $0.id == reply.id } }) { _, visible in
            if visible == false { agentReply = nil }
        }
        .task(id: timelineLoad) {
            guard isActiveChat, scenePhase == .active else { return }
            if let lastRead, lastRead.key == timelineLoad, store.messages[chat.id] != nil {
                // A quick app switch should not restart the polling interval.
                let deadline = lastRead.time.advanced(by: .seconds(chat.kind == .agent ? 3 : 20))
                do { try await Task.sleep(until: deadline, clock: .continuous) } catch { return }
            }
            await refreshTimeline()
            if !Task.isCancelled { store.startFriendsText(in: chat) }
            while !Task.isCancelled {
                do {
                    // Friends timelines also refresh on a new account revision.
                    let synced = store.synchronizedHistoryVersion(chat.id) != nil && store.hasFreshReadTimeline(in: chat)
                    try await Task.sleep(for: .seconds(chat.kind == .agent && (!synced || store.agentMessageQueued(in: chat)) ? 3 : 20))
                } catch {
                    return
                }
                guard !Task.isCancelled else { return }
                await refreshTimeline()
            }
        }
    }

    private func refreshTimeline() async {
        let key = timelineLoad
        let loaded = await store.loadMessages(chat: chat)
        guard !Task.isCancelled else { return }
        attemptedLoad = true
        if loaded {
            lastRead = (key, .now)
            timelineReadGeneration += 1
        }
    }

    private func groupPinsBar(_ pins: [RoomFriendGroupPin], access: RoomFriendGroupPinAccess,
                              canManage: Bool, scroll: ScrollViewProxy) -> some View {
        RoomPinnedMessagesBar(entries: pins.map { .init(id: $0.id, title: $0.name, text: $0.text) },
                              opening: groupPinJump?.messageID, onOpen: { id in
            guard groupPinAccess == access, groupPinJump == nil else { return }
            if let message = messages.first(where: { $0.id == id }) {
                followingInitialTail = false
                withAnimation(reduceMotion ? nil : .snappy) { scroll.scrollTo(message.timelineID, anchor: .center) }
            } else {
                groupPinJump = GroupPinJump(access: access, messageID: id)
            }
        }, onUnpin: canManage && groupPinRequest == nil ? { id in
            changeGroupPin(id, pinned: false, access: access)
        } : nil)
    }

    private func groupPinHistory(_ context: GroupPinHistory) -> some View {
        RoomPinnedMessageHistory(targetID: context.id, entries: context.messages.map {
            .init(id: $0.id, title: $0.sender, text: $0.chatPreview)
        }, dismiss: { groupPinContext = nil })
    }

    private func changeGroupPin(_ messageID: String, pinned: Bool, access: RoomFriendGroupPinAccess) {
        guard groupPinAccess == access, groupPinRequest == nil else { return }
        groupPinRequest = GroupPinRequest(access: access, messageID: messageID, pinned: pinned)
    }

    private func groupPinAction(for message: RoomMessage) -> (pinned: Bool, update: () -> Void)? {
        guard let access = groupPinAccess, groupDetail?.canManageMessagePins == true,
              let pins = groupDetail?.messagePins, groupPinRequest == nil else { return nil }
        let pinned = pins.contains { $0.id == message.id }
        return (pinned, { changeGroupPin(message.id, pinned: !pinned, access: access) })
    }

    private func openRoster() {
        composerFocused = false
        showsGroupRoster = true
    }

    private func titleDisclosure(purpose: LocalizedStringKey, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                RoomAvatar(name: chat.title, kind: chat.avatarKind, size: 30, content: store.avatar(for: chat), store: store)
                VStack(alignment: .leading, spacing: 1) {
                    Text(store.displayTitle(for: chat)).font(.headline).lineLimit(1)
                    if let workspace = store.directoryWorkspace(for: chat), !workspace.isEmpty {
                        Text(workspace).font(.caption2.weight(.medium)).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                Image(systemName: "chevron.forward")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.tertiary)
                    .accessibilityHidden(true)
            }
            .foregroundStyle(.primary)
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityValue(Text(purpose))
    }

    private func timeline(scroll: ScrollViewProxy, tailID: String?, loadingOlder: Bool,
                          rows: [TimelineRow]) -> some View {
        let firstPending = rows.first { $0.pending != nil || $0.media != nil }?.pending
        let offersExcerpt = canOfferAgentExcerpt
        return LazyVStack(spacing: 9) {
            if chat.id == RoomChat.cloudBotID, store.cloudHasMore {
                Button("Load older messages") { Task { await store.loadCloudBot(older: true) } }
                    .accessibilityIdentifier("room-cloud-older")
            }
            if let context = historyContext { olderHistoryControl(context, loading: loadingOlder) }
            if historyContext?.cursor == nil { joinNotices(after: nil) }
            if rows.isEmpty && pending.isEmpty && (groupDetail?.joins ?? []).isEmpty {
                if chat.id == RoomChat.cloudBotID {
                    Label("Ask me anything, even without a connected computer.", systemImage: "bubble.left")
                        .foregroundStyle(.secondary).padding()
                } else {
                    emptyChat
                }
                if showsSharedWelcome, let guide = store.sharedOnboarding(in: chat) {
                    sharedChatWelcome(guide)
                }
            }
            ForEach(rows) { entry in
                VStack(spacing: 5) {
                    if let date = entry.message.time, hasTimeDivider(entry.message, after: entry.previousTime) {
                        let crossesDay = entry.previousTime.map { !calendar.isDate($0, inSameDayAs: date) } ?? false
                        HStack(spacing: 6) {
                            if crossesDay { RoomChatDateHeader(date: date) }
                            RoomChatTimeDivider(date: date, previous: entry.previousTime, hidesDate: crossesDay)
                        }
                        .padding(.vertical, 6)
                    }
                    RoomChatTimestampRow(date: entry.message.time, reveal: timestampReveal) {
                        VStack(spacing: 5) {
                            if let media = entry.media {
                                RoomPendingMediaRow(item: media, retry: { store.startFriendsText(in: chat, retryID: media.id) },
                                                    discard: { store.discardMedia(media, in: chat) })
                            } else if let send = entry.pending {
                                pendingTextBubble(send, entry: entry, isFirst: send.id == firstPending?.id, scroll: scroll)
                                if send.id == firstPending?.id, send.id != rows.last?.pending?.id,
                                   !send.isSending, send.requiresReview || send.submission.attempted || send.submission.rejection != nil {
                                    Text("Later messages are paused until you resolve this one.")
                                        .font(.footnote)
                                        .foregroundStyle(.secondary)
                                        .frame(maxWidth: .infinity, alignment: .trailing)
                                }
                            } else if chat.id == RoomChat.feedbackID,
                                      let item = store.feedbackHistory?.items.first(where: { $0.id == entry.message.id }) {
                                RoomIssueToolResult(store: store, item: item, sessionID: store.accountSessionID)
                            } else if entry.waitingForAgentReceipt {
                                RoomMessageBubble(message: entry.message, showsSender: false, quote: nil,
                                                  avatar: nil, senderKind: .person, store: store,
                                                  usesMarkdownBlocks: false, onJump: {}, onReply: nil,
                                                  onCopy: { UIPasteboard.general.string = entry.message.text },
                                                  onShare: nil, reactions: nil, onOpenPhoto: nil)
                                if store.agentMessageQueued(in: chat) {
                                    Text("Queued for Mac").font(.footnote).foregroundStyle(.secondary)
                                        .frame(maxWidth: .infinity, alignment: .trailing)
                                } else if sendingAgentID != entry.message.id {
                                    let needsSourceCheck = store.agentMessageNeedsSourceCheck(in: chat)
                                    HStack {
                                        Text("Send unconfirmed")
                                        if !needsSourceCheck {
                                            Button("Retry") { transmitAgentMessage(entry.message) }
                                                .accessibilityIdentifier("room-agent-send-retry")
                                        }
                                        Button("Remove") { uncertainAgentRemoval = entry.message.id }
                                    }
                                    .font(.footnote)
                                    .frame(maxWidth: .infinity, alignment: .trailing)
                                }
                            } else {
                                messageRow(entry.message, previous: entry.previous, previousTime: entry.previousTime,
                                           next: entry.next, offersExcerpt: offersExcerpt, scroll: scroll)
                                if chat.kind == .agent, let status = entry.message.ownedWorkspaceStatus {
                                    Text(status).font(.footnote).foregroundStyle(.secondary)
                                        .frame(maxWidth: .infinity, alignment: .trailing)
                                        .accessibilityIdentifier("room-agent-delivery-state")
                                }
                                if chat.kind != .agent, entry.message.id == tailID {
                                    Color.clear.frame(height: 1)
                                        .onScrollVisibilityChange(threshold: 0.5) { visible in
                                            guard messages.last?.id == tailID else { return }
                                            visibleTailID = visible ? tailID : nil
                                        }
                                        .id("timeline-read-" + entry.message.id)
                                        .accessibilityHidden(true)
                                }
                            }
                        }
                        .frame(maxWidth: .infinity)
                    }
                }
                .padding(.top, chat.kind == .friend && joinsBubble(entry.previous, entry.message)
                    && continuesRun(entry.message, after: entry.previous, previousTime: entry.previousTime) ? -7 : 0)
                .id(entry.id)
                // The row is what gets inserted, so the transition has to live here: a
                // transition on the bubble inside it never runs on its own.
                .transition(.asymmetric(
                    insertion: reduceMotion ? .opacity : (entry.message.isMine
                        ? .offset(x: 12, y: 8).combined(with: .opacity)
                        : .scale(scale: 0.94, anchor: .bottomLeading).combined(with: .opacity)),
                    removal: .identity
                ))
                .onScrollVisibilityChange(threshold: 0.001) { visible in
                    if visible && !entry.message.text.isEmpty { store.appeared(in: chat.id, input: false) }
                    guard chat.kind == .agent, (!chat.isService || chat.id == RoomChat.cloudBotID), entry.pending == nil, !entry.waitingForAgentReceipt,
                          !entry.message.isMine, visibleAgentReplies.contains(entry.message.id) != visible else { return }
                    if visible { visibleAgentReplies.insert(entry.message.id) }
                    else { visibleAgentReplies.remove(entry.message.id) }
                }
                joinNotices(after: entry.message.id)
            }
            if let phase = peerComposingPhase {
                peerTypingRow(phase: phase)
            }
            pendingAttachmentAndExcerptRows
            ForEach(pending, id: \.id) { approval in
                VStack(alignment: .leading, spacing: 8) {
                    NavigationLink {
                        RoomApprovalView(store: store, initialApproval: approval)
                    } label: {
                        RoomChatApprovalCard(approval: approval)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("room-chat-approval-\(approval.id)")
                    // The card still opens the full review; the common choices are one tap away.
                    RoomChatApprovalInlineDecision(approval: approval, store: store)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            Color.clear.frame(height: 1)
                .id("timeline-bottom")
                .accessibilityHidden(true)
        }
        .scrollTargetLayout()
        .animation(reduceMotion ? nil : .spring(duration: 0.29, bounce: 0.16), value: sendFeedback)
        .animation(reduceMotion ? nil : .spring(duration: 0.29, bounce: 0.16), value: rows.last?.id)
    }

    @ViewBuilder
    private var pendingAttachmentAndExcerptRows: some View {
        if let scope = textAttachmentScope, textAttachmentDraftScope == scope, let request = textAttachmentDraft.pending {
            localSendPreview {
                Text(request.text)
                ForEach(request.files, id: \.name) { file in RoomTextAttachmentLabel(file: file.summary) }
            }
        }
        if let submission = excerptAttempt?.submission ?? excerptSubmission, isExcerptActive(submission.route) {
            localSendPreview {
                Text(submission.text)
            }
        }
    }

    private func localSendPreview<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .trailing, spacing: 4) {
            VStack(alignment: .trailing, spacing: 6, content: content)
                .padding(10)
                .background(RoomTheme.accent.opacity(0.12), in: .rect(cornerRadius: 16))
            if !sending { Text("Send unconfirmed").font(.footnote).foregroundStyle(.secondary) }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    @ViewBuilder private func joinNotices(after messageID: String?) -> some View {
        if chat.kind == .group, groupPinContext == nil, let detail = groupDetail {
            ForEach((detail.joins ?? []).filter { $0.afterId == messageID }) { item in
                Text("\(Text(verbatim: item.name).foregroundStyle(Color.accentColor)) joined the group")
                    .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity).padding(.vertical, 5)
                    .accessibilityIdentifier("room-group-join")
            }
        }
    }

    private func timelineRows(pendingText: [RoomStore.PendingFriendsText]) -> [TimelineRow] {
        let pendingAgent = store.pendingAgentMessage(in: chat)
        var previous: RoomMessage?
        var previousTime: Date?
        var rows = messages.filter { !$0.hidesForPendingAgentReceipt(pendingAgent?.outgoingClientID) }.map { message in
            let entry = TimelineRow(message: message, previous: previous, previousTime: previousTime)
            previous = message
            if let date = message.time { previousTime = date }
            return entry
        }
        if let preview = pendingAgent, !rows.contains(where: { $0.id == preview.timelineID }) {
            rows.append(TimelineRow(message: preview, previous: previous, previousTime: previousTime,
                                    waitingForAgentReceipt: true))
        }
        let firstLocal = rows.count
        if !pendingText.isEmpty {
            let confirmed = Set(rows.map(\.id))
            for pending in pendingText {
                let item = pending.submission
                let target = item.targetAgentID.map { id in
                    groupDetail?.agents.first { $0.id == id }?.name ?? String(localized: "Group Agent")
                }
                let message = RoomMessage(id: pending.id, text: item.text, sender: store.session?.name ?? "",
                                          isMine: true, time: item.createdAt, outgoingClientID: pending.id,
                                          targetAgentName: target, replyTo: item.replyTo)
                guard !confirmed.contains(message.timelineID) else { continue }
                rows.append(TimelineRow(message: message, previous: previous, previousTime: previousTime, pending: pending))
                previous = message
                previousTime = item.createdAt
            }
        }
        let transfers = store.pendingMedia(in: chat)
        for item in transfers {
            let message = RoomMessage(id: item.id, text: item.file.caption ?? "", sender: store.session?.name ?? "",
                                      isMine: true, time: item.createdAt, outgoingClientID: item.id, replyTo: item.file.replyID)
            guard !rows.contains(where: { $0.id == message.timelineID }) else { continue }
            rows.append(TimelineRow(message: message, previous: nil, previousTime: nil, media: item))
        }
        if !transfers.isEmpty {
            let local = rows[firstLocal...].sorted { ($0.message.time ?? .distantPast) < ($1.message.time ?? .distantPast) }
            rows.removeSubrange(firstLocal...)
            for item in local {
                let before = rows.last?.message
                rows.append(TimelineRow(message: item.message, previous: before, previousTime: before?.time,
                                        pending: item.pending, media: item.media))
            }
        }
        for index in rows.indices.dropLast() {
            let next = rows[index + 1]
            if next.pending == nil, next.media == nil, !next.waitingForAgentReceipt {
                rows[index].next = next.message
            }
        }
        return rows
    }

    private func hasTimeDivider(_ message: RoomMessage, after previous: Date?) -> Bool {
        RoomChatTimeGrouping.startsGroup(at: message.time, after: previous, calendar: calendar)
    }

    private func pendingTextBubble(_ pending: RoomStore.PendingFriendsText, entry: TimelineRow, isFirst: Bool,
                                   scroll: ScrollViewProxy) -> some View {
        let row = entry.message
        let item = pending.submission
        let quote = item.replyTo.flatMap { id in messages.first { $0.id == id } }
        return VStack(alignment: .trailing, spacing: 4) {
            RoomMessageBubble(message: row, showsSender: false, quote: quote,
                              avatar: store.avatar(for: row, in: chat), senderKind: .person, store: store,
                              usesMarkdownBlocks: false, onJump: {
                                  if let quote { followingInitialTail = false; scroll.scrollTo(quote.timelineID, anchor: .center) }
                              }, onReply: nil, onCopy: { UIPasteboard.general.string = row.text },
                              onShare: nil, reactions: nil, onOpenPhoto: nil,
                              direct: chat.kind == .friend, isPendingText: true)
            if !pending.isSending, let rejection = item.rejection {
                Text(rejection)
                Button("Restore to draft") {
                    guard draft.isEmpty, let item = store.removePendingFriendsText(in: chat, id: pending.id) else { return }
                    draft = item.text
                    draftActions.editContext { $0 = .init(replyTo: item.replyTo, targetAgentId: item.targetAgentID) }
                    composerFocused = true
                }
                .disabled(!draft.isEmpty)
                Button("Remove from queue", role: .destructive) {
                    store.removePendingFriendsText(in: chat, id: pending.id)
                }
            } else if !pending.isSending && (pending.requiresReview || item.attempted) {
                Text(pending.requiresReview ? "Review before sending" : "Delivery unconfirmed")
                if isFirst {
                    Button(item.attempted ? "Retry sending" : "Send now") {
                        store.startFriendsText(in: chat, retryID: pending.id)
                    }
                    .accessibilityIdentifier("room-friends-text-retry")
                    Button("Remove from queue", role: .destructive) {
                        if item.attempted { uncertainTextRemoval = pending.id }
                        else { store.removePendingFriendsText(in: chat, id: pending.id) }
                    }
                }
            }
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
    }

    private func olderHistoryControl(_ context: RoomFriendsHistoryContext, loading: Bool) -> some View {
        VStack(spacing: 4) {
            Button {
                requestOlderHistory(context)
            } label: {
                Group {
                    if loading {
                        ProgressView().accessibilityLabel("Loading older messages")
                    } else {
                        Label("Load older messages", systemImage: "arrow.up")
                    }
                }
                .frame(minHeight: 44)
            }
            .buttonStyle(.bordered)
            .disabled(loading)
            .accessibilityIdentifier("room-chat-load-older")
            if olderHistoryError?.context == context, olderHistoryError?.replyID == nil {
                Text("Couldn’t load older messages. Try again.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .accessibilityIdentifier("room-chat-load-older-error")
            }
        }
        .frame(maxWidth: .infinity)
    }

    private func requestOlderHistory(_ context: RoomFriendsHistoryContext, replyID: String? = nil) {
        guard historyContext == context, activeHistoryRequest == nil else { return }
        olderHistoryError = nil
        olderHistoryRequest = OlderHistoryRequest(context: context, replyID: replyID)
    }

    private func loadOlderHistory(_ request: OlderHistoryRequest) async {
        defer { if olderHistoryRequest == request { olderHistoryRequest = nil } }
        do {
            try await store.loadOlderFriendsMessages(in: chat, context: request.context)
            if !Task.isCancelled, olderHistoryRequest == request, topVisibleMessageID == nil {
                topVisibleMessageID = messages.first { $0.id == request.context.cursor }?.timelineID
            }
        } catch {
            if !Task.isCancelled, !(error is CancellationError), historyContext == request.context {
                olderHistoryError = request
            }
        }
    }

    private func sharedChatWelcome(_ guide: RoomShareOnboarding) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            RoomAvatar(name: chat.title, kind: .agent, size: 42, content: store.avatar(for: chat), store: store)
                .modifier(RoomShareMotionEffect(value: guide.motion?.avatar))
                .frame(maxWidth: .infinity, alignment: .leading)
            if guide.hasContent {
                RoomShareGuideContent(guide: guide, disabled: sending || draftActions.hasConflict || excerpt != nil || !draft.isEmpty) { question in
                    guard isActiveChat, !sending, !draftActions.hasConflict, excerpt == nil, draft.isEmpty else { return }
                    draft = question
                    composerFocused = true
                }
            }
        }
        .padding(16)
        .background(RoomTheme.surface, in: .rect(cornerRadius: 16))
        .modifier(RoomShareMotionEffect(value: guide.motion?.entrance))
    }

    @ViewBuilder
    private var emptyChat: some View {
        if store.messages[chat.id] == nil && (chat.kind != .agent || attemptedLoad || historyRetry > 0) {
            Group {
                if attemptedLoad {
                    VStack(spacing: 4) {
                        Text("Couldn’t load messages.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                        Button {
                            guard attemptedLoad, isActiveChat, scenePhase == .active else { return }
                            // Restart the existing timeline task so a retry follows the current chat and session.
                            attemptedLoad = false
                            historyRetry += 1
                        } label: {
                            Label("Try again", systemImage: "arrow.clockwise")
                                .frame(minHeight: 44)
                        }
                        .accessibilityIdentifier("room-chat-retry-messages")
                    }
                } else {
                    ProgressView()
                        .accessibilityLabel("Loading messages")
                        .accessibilityIdentifier("room-chat-loading-messages")
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 16)
        } else if showsEmptyIdentity {
            VStack(spacing: 9) {
                if chat.id == RoomChat.feedbackID { FeedbackPortrait() }
                else if chat.id == RoomChat.guideID || chat.id == RoomChat.cloudBotID { RoomGuidePortrait(size: 52) }
                else {
                    RoomAvatar(name: chat.title, kind: chat.avatarKind, size: 52,
                               content: store.avatar(for: chat), store: store)
                }
                Text(chat.title).font(.title3.weight(.semibold))
                if chat.kind != .agent {
                    // A friend or group chat with nothing in it used to render as a blank timeline.
                    Text(chat.kind == .group ? "No messages here yet. Start the conversation."
                                             : "No messages here yet. Say hello.")
                        .font(.subheadline)
                        .foregroundStyle(RoomTheme.secondaryText)
                        .multilineTextAlignment(.center)
                }
            }
            .padding(.vertical, 18)
            .padding(.horizontal, 32)
            .frame(maxWidth: .infinity)
            .accessibilityIdentifier("room-chat-empty")
        }
    }

    /// Whether the shared welcome card will render under an empty timeline.
    private var showsSharedWelcome: Bool {
        guard let guide = store.sharedOnboarding(in: chat) else { return false }
        return guide.hasContent || guide.motion?.avatar != nil || guide.motion?.entrance != nil
    }

    /// The avatar-and-name placeholder for a chat with no messages. Agent chats keep their
    /// existing rule; friend and group chats must not double up with the welcome card.
    private var showsEmptyIdentity: Bool {
        chat.kind == .agent ? store.sharedOnboarding(in: chat)?.hasContent != true : !showsSharedWelcome
    }

    private func clearMediaPreview() {
        mediaPreviewTask?.cancel()
        mediaPreviewTask = nil
        if let url = mediaPreviewURL { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        mediaPreviewURL = nil
    }

    private var showingMediaError: Binding<Bool> {
        Binding(get: { mediaPreviewError != nil }, set: { if !$0 { mediaPreviewError = nil } })
    }

    private func openMedia(_ file: RoomFriendMediaFile, for message: RoomMessage) {
        clearMediaPreview()
        mediaPreviewTask = Task {
            do {
                let url = try await store.previewFriendMedia(file, messageID: message.id, chat: chat)
                if Task.isCancelled {
                    try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
                } else {
                    mediaPreviewURL = url
                }
            } catch is CancellationError {
            } catch {
                if !Task.isCancelled { mediaPreviewError = error.localizedDescription }
            }
        }
    }

    private func avatarAction(for message: RoomMessage) -> (() -> Void)? {
        guard !message.isMine else { return nil }
        if chat.isAccountGroup { return openRoster }
        switch chat.kind {
        case .friend: return openContact
        case .agent:
            guard let id = chat.agentID else { return nil }
            return { openProfile(id, true) }
        case .group:
            guard let id = message.senderId, let detail = groupDetail else { return nil }
            if !message.isAgent, store.contactProfile(for: .init(code: id, sessionID: store.accountSessionID)) != nil {
                return { openProfile(id, false) }
            }
            guard message.isAgent ? detail.agents.contains(where: { $0.id == id }) : detail.people.contains(where: { $0.code == id }) else { return nil }
            return { selectedMember = message }
        }
    }

    // Keep the sender name and avatar grouped even when media interrupts a text run.
    private func joinsBubble(_ first: RoomMessage?, _ second: RoomMessage?) -> Bool {
        chat.kind != .friend || (first?.separatesDirectRun == false && second?.separatesDirectRun == false)
    }

    /// Two neighbouring rows stay in one run when the same sender wrote both, neither quotes
    /// another message, and no time divider separates them. The Matrix timeline uses the same
    /// rule, so both paths group the same way.
    private func continuesRun(_ later: RoomMessage?, after earlier: RoomMessage?, previousTime: Date?) -> Bool {
        guard let later, let earlier else { return false }
        return RoomChatTimeGrouping.continuesRun(
            sameAuthor: later.hasSameAuthor(as: earlier),
            laterQuotes: later.replyTo != nil, earlierQuotes: earlier.replyTo != nil,
            later: later.time, earlier: previousTime, calendar: calendar)
    }

    @ViewBuilder
    private func messageRow(_ message: RoomMessage, previous: RoomMessage?, previousTime: Date?,
                            next: RoomMessage?, offersExcerpt: Bool, scroll: ScrollViewProxy) -> some View {
        let startsGroup = !continuesRun(message, after: previous, previousTime: previousTime)
        let endsGroup = !continuesRun(next, after: message, previousTime: message.time ?? previousTime)
        let grouping = RoomBubbleGrouping(hasPrevious: !startsGroup && joinsBubble(previous, message),
                                          hasNext: !endsGroup && joinsBubble(message, next))
        let quote = message.replyTo.flatMap { target in messages.first { $0.id == target } }
        let quoteHistory = quote == nil && message.replyTo != nil ? historyContext : nil
        let reactions = reactionControls(for: message)
        let excerptOrigin = offersExcerpt ? store.agentExcerptOrigin(chat: chat, message: message) : nil
        let request = RoomChatShareRequest(messageID: message.id, sessionID: store.accountSessionID, text: message.text)
        let showsSender = startsGroup && !message.isMine && (chat.isGroupCategory || message.sender != chat.title)
        RoomMessageBubble(message: message, showsSender: showsSender, quote: quote,
                avatar: endsGroup ? store.avatar(for: message, in: chat) : nil,
                senderKind: message.isAgent || (chat.isAgentCategory && !message.isMine) ? .agent : .person, store: store,
                usesMarkdownBlocks: message.isAgent || (chat.kind == .agent && !message.isMine),
                onJump: {
                    if let quote {
                        followingInitialTail = false
                        withAnimation(reduceMotion ? nil : .snappy) { scroll.scrollTo(quote.timelineID, anchor: .center) }
                    }
                }, onReply: canQuote(message) ? {
                    guard canQuote(message), messages.contains(where: { $0.id == message.id && $0.text == message.text }) else { return }
                    replyTarget = message
                    composerFocused = true
                } : nil, onCopy: !message.text.isEmpty ? {
                    guard isActiveChat, scenePhase == .active, request.sessionID == store.accountSessionID,
                          messages.contains(where: { $0.id == request.messageID && $0.text == request.text }) else { return }
                    UIPasteboard.general.string = request.text
                } : nil, onShare: message.selectableRow != nil || message.friendImage != nil ? {
                    if let photoScope, message.friendImage != nil {
                        photoViewer = RoomChatPhotoViewer(scope: photoScope, messageID: message.id)
                    } else if shareableText(for: request) != nil {
                        composerSheet = .share(request)
                    }
                } : nil, reactions: reactions, onOpenPhoto: message.friendImage != nil && photoScope != nil ? {
                    photoViewer = RoomChatPhotoViewer(scope: photoScope, messageID: message.id)
                } : nil, safety: safetyOptions(message), direct: chat.kind == .friend, photoScope: photoScope, photoLoader: { scope in
                    try await store.readInlinePhoto(message, chat: chat, scope: scope)
                }, onOpenMedia: store.friendMediaScope(in: chat) != nil ? { file in
                    openMedia(file, for: message)
                } : nil, imagePreview: { file in
                    try await store.previewFriendMedia(file, messageID: message.id, chat: chat, automatic: file.type != "audio")
                }, deviceAgents: store.deviceAgents(chat.id), sendToDeviceAgent: { agent in
                    guard let text = shareableText(for: request) else { return }
                    openDeviceAgent(agent, text)
                }, quoteHistory: quoteHistory.map { context in
                    .init(isLoading: activeHistoryRequest?.replyID == message.id, isBusy: activeHistoryRequest != nil,
                          canRetry: olderHistoryError?.context == context && olderHistoryError?.replyID == message.id,
                          load: { requestOlderHistory(context, replyID: message.id) })
                }, pinAction: groupPinAction(for: message), grouping: grouping,
                showsAvatar: endsGroup && !message.isMine, onAvatar: avatarAction(for: message),
                colorsSenderName: chat.kind == .group, onSelect: message.selectableRow == nil ? nil : {
                    if shareableText(for: request) != nil { composerSheet = .select(request) }
                }, onExcerpt: excerptOrigin.map { origin in
                    {
                        guard canOfferAgentExcerpt, store.isCurrentAgentExcerptOrigin(origin) else { return }
                        excerptReview = RoomAgentExcerptReview(origin: origin, text: message.text)
                    }
                })
        if let reactions, reactions.summary.total > 0 || reactions.unconfirmed {
            reactions
                .disabled(reactions.isDisabled)
        }
        if message.isMine, let run = message.trackableRun, run.phase?.isTerminal == false,
           store.canTrackAgentRun(in: chat) {
            Button {
                Task { await store.trackAgentRun(run, in: chat) }
            } label: {
                Label {
                    Text("Track run")
                } icon: {
                    Image(systemName: "waveform")
                        .symbolEffect(.variableColor.iterative, isActive: !reduceMotion && run.phase == .running)
                }
                .font(.footnote.weight(.semibold))
                .padding(.horizontal, 9)
                .frame(minHeight: 44)
            }
            .buttonStyle(.borderless)
            .disabled(store.isStartingAgentRunActivity)
            .frame(maxWidth: .infinity, alignment: .trailing)
            .accessibilityValue(run.phase.map { Text($0.title) } ?? Text(""))
            .accessibilityIdentifier("room-track-run-\(run.runId)")
        }
    }

    private var reactionsDisabled: Bool { reactionAccess == nil || reactionAttempt != nil }

    private func reactionControls(for message: RoomMessage) -> RoomReactionMenu? {
        if let values = message.pairedReactions {
            return RoomReactionMenu(messageID: message.id, isMine: message.isMine, summary: RoomFriendReactionSummary(values, actorCode: "self"),
                                    unconfirmed: false, isDisabled: pairedReactionPending || !canInteractWithReactions) { choice in
                guard !pairedReactionPending, canInteractWithReactions else { return }
                pairedReactionPending = true
                Task {
                    defer { pairedReactionPending = false }
                    await store.updatePairedReaction(choice, on: message, in: chat)
                }
            }
        }
        guard let context = store.friendReactionContext(in: chat), store.canReact(to: message.id) else { return nil }
        return RoomReactionMenu(messageID: message.id, isMine: message.isMine,
                                      summary: RoomFriendReactionSummary(message.friendReactions, actorCode: context.actorCode),
                                      unconfirmed: reactionAttempt?.messageID != message.id &&
                                          store.hasUnconfirmedFriendReaction(message.id, in: context),
                                      isDisabled: reactionsDisabled) { choice in
            guard reactionAccess == context, reactionAttempt == nil else { return }
            RoomHaptics.impact(.light)
            reactionAttempt = ReactionAttempt(context: context, messageID: message.id, choice: choice)
        }
    }

    private func canQuote(_ message: RoomMessage) -> Bool {
        guard isActiveChat, !sending, store.sharedReadOnlyNotice(chat) == nil else { return false }
        if chat.kind != .agent { return store.supportsFriendReplies }
        return excerpt == nil && textAttachmentDraft.pending == nil && !message.text.isEmpty
    }

    private func safetyOptions(_ message: RoomMessage) -> RoomSafetyOptions? {
        guard !message.isMine, let sender = message.senderId,
              (chat.kind == .friend && chat.id == sender && sender.hasPrefix("AR-"))
                || (chat.kind == .group && chat.id.hasPrefix("fg_")) else { return nil }
        let sessionID = store.accountSessionID
        return RoomSafetyOptions(canBlock: !message.isAgent) { block in
            safetyAction = RoomSafetyAction(block: block, encrypted: false) {
                if block { try await store.setBlocked(true, code: sender, sessionID: sessionID) }
                else { try await store.reportMessage(message, in: chat, sessionID: sessionID) }
            }
        }
    }

    @ViewBuilder
    private var cloudBotStatus: some View {
        if let info = store.cloudAvailability {
            VStack(spacing: 4) {
                Text("Cloud chat via \(info.providerLabel) · \(info.remaining) left today")
                if let turn = store.cloudTurns.last(where: { $0.needsReview == true }) {
                    Button("Delivery uncertain. Acknowledge before sending again.") {
                        Task { await store.acknowledgeCloudTurn(turn.id) }
                    }
                } else if store.cloudBusy {
                    ProgressView().controlSize(.small)
                } else if info.state != "ready" && info.state != "quota" {
                    Text("Cloud chat is temporarily unavailable.")
                }
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            .accessibilityIdentifier("room-cloud-status")
        }
    }

    private var composer: some View {
        VStack(spacing: 2) {
            if chat.id == RoomChat.cloudBotID { cloudBotStatus }
            if let excerpt, isExcerptActive(excerpt) {
                HStack {
                    Text(excerptSubmission == nil ? "Agent excerpt draft" : "Agent excerpt send unconfirmed")
                        .font(.caption.weight(.medium))
                    Spacer()
                    Button("Discard", role: .destructive) { discardExcerptSubmission(excerpt) }
                        .frame(minHeight: 44)
                        .disabled(sending)
                        .accessibilityIdentifier("room-agent-excerpt-discard")
                }
                .padding(.horizontal, 19)
                .accessibilityIdentifier("room-agent-excerpt-draft")
            }
            if chat.kind == .group {
                RoomGroupAgentPicker(detail: groupDetail, store: store,
                                     target: Binding(get: { groupTarget }, set: { groupTarget = $0 }))
                    .disabled(sending)
            }
            if let replyID {
                HStack(spacing: 8) {
                    draftQuote(replyID)
                    Spacer(minLength: 0)
                    Button {
                        self.replyTarget = nil
                        composerFocused = true
                    } label: {
                        Image(systemName: "xmark").frame(width: 44, height: 44)
                    }
                    .buttonStyle(.plain)
                    .disabled(sending)
                    .accessibilityLabel("Remove quote")
                    .accessibilityIdentifier("room-cancel-reply")
                }
                .padding(.horizontal, 19)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("room-reply-preview")
            }
            if let directFile { fileRow(directFile) }
            if directFileURL != nil { ProgressView() }
            if let fileError {
                Text(fileError).font(.caption).foregroundStyle(.secondary)
                    .accessibilityIdentifier("room-direct-file-error")
            }
            if photoDraft != nil { photoDraftRow }
            if textAttachmentDraftScope == textAttachmentScope, !textAttachmentDraft.files.isEmpty {
                textAttachmentDraftRows
            }
            if let textAttachmentStatus {
                Text(textAttachmentStatus).font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 19)
                    .accessibilityIdentifier("room-owned-text-attachment-status")
            }
            if let photoStatus {
                Text(photoStatus).font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 19)
                    .accessibilityIdentifier("room-friend-photo-error")
            }
            if let dictationError {
                Text(dictationError).font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 19)
                    .accessibilityIdentifier("room-chat-dictation-error")
            }
            messageComposer
        }
    }

    private var photoStatus: String? {
        if photoDraft != nil && !photoWriteEligible {
            return String(localized: "Photo sending is unavailable. Remove the photo to send text.")
        }
        if photoDraft != nil && photoCaption.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count > 3990 {
            return String(localized: "Shorten the caption to send this photo.")
        }
        return photoError
    }

    private var textAttachmentStatus: String? {
        if !textAttachmentDraft.files.isEmpty, textAttachmentDraftScope == textAttachmentScope, !textAttachmentsAvailable {
            return String(localized: "The workspace can’t send attachments right now.")
        }
        if textFileImport != nil { return String(localized: "Reading text files…") }
        return textAttachmentError
    }

    private var textAttachmentDraftRows: some View {
        VStack(spacing: 2) {
            ForEach(Array(textAttachmentDraft.files.enumerated()), id: \.offset) { index, file in
                HStack(spacing: 8) {
                    RoomTextAttachmentLabel(file: file.summary)
                    Spacer(minLength: 4)
                    Button {
                        textAttachmentDraft.remove(at: index)
                        textAttachmentError = nil
                    } label: {
                        Image(systemName: "xmark").frame(width: 44, height: 44)
                    }
                    .buttonStyle(.plain)
                    .disabled(sending || textFileImport != nil || textAttachmentDraft.pending != nil)
                    .accessibilityLabel("Remove \(file.name)")
                    .accessibilityIdentifier("room-owned-text-attachment-remove-\(index)")
                }
            }
            if textAttachmentDraft.pending != nil && !sending {
                Button("Discard attachment retry") { confirmsDiscardingAttachmentRetry = true }
                    .frame(minHeight: 44)
            }
        }
        .padding(.horizontal, 19)
        .accessibilityIdentifier("room-owned-text-attachment-draft")
    }

    private var photoDraftRow: some View {
        HStack(spacing: 8) {
            if let photoDraft, let preview = UIImage(data: photoDraft.jpeg) {
                Image(uiImage: preview).resizable().scaledToFit().frame(maxWidth: 68, maxHeight: 52)
                    .clipShape(.rect(cornerRadius: 9))
            }
            Label("Photo attached", systemImage: "photo")
                .font(.subheadline)
            Spacer(minLength: 4)
            Button {
                // An explicit removal restores the caption to the ordinary draft.
                draft = photoCaption
                discardPhotoDraft()
                composerFocused = true
            } label: {
                Image(systemName: "xmark").frame(width: 44, height: 44)
            }
            .buttonStyle(.plain)
            .disabled(sending)
            .accessibilityLabel("Remove photo")
            .accessibilityIdentifier("room-friend-photo-remove")
        }
        .padding(.horizontal, 19)
        .accessibilityIdentifier("room-friend-photo-draft")
    }

    @ViewBuilder
    private func draftQuote(_ id: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if let replyTarget {
                RoomReplyExcerpt(sender: replyTarget.sender, text: replyTarget.chatPreview)
                    .accessibilityHint("Replying")
            } else if let historyContext, store.supportsFriendReplies {
                Button {
                    requestOlderHistory(historyContext, replyID: id)
                } label: {
                    if activeHistoryRequest?.replyID == id {
                        ProgressView().accessibilityLabel("Loading earlier messages")
                    } else if olderHistoryError?.context == historyContext && olderHistoryError?.replyID == id {
                        Label("Retry loading quoted message", systemImage: "arrow.clockwise")
                    } else {
                        Label("Find quoted message", systemImage: "arrow.up")
                    }
                }
                .frame(minHeight: 44)
                .disabled(activeHistoryRequest != nil)
                .accessibilityIdentifier("room-draft-find-quote")
            } else {
                Text("This quote is unavailable. Your draft is still here.")
            }
            if chat.kind != .agent && !store.supportsFriendReplies {
                Text("Replies are unavailable on this server. Remove the quote to send.")
            }
        }
        .font(.footnote)
    }

    private func jumpControl(_ scroll: ScrollViewProxy) -> some View {
        RoomJumpToLatestButton(accessibilityID: "room-chat-latest", unseenCount: unseenCount, inTitle: compactComposer) {
            withAnimation(reduceMotion ? nil : .snappy) { scroll.scrollTo("timeline-bottom", anchor: .bottom) }
        }
    }

    // On a short landscape screen the keyboard and navigation bar can leave less
    // than one line for the conversation. Keep the destination and Back in reach.
    private func compactChatControls(_ scroll: ScrollViewProxy, hasTail: Bool) -> some View {
        HStack(spacing: 0) {
            Button {
                dismissChat()
            } label: {
                Image(systemName: "chevron.backward").font(.body.weight(.semibold))
                    .frame(width: 44, height: 44)
                    .contentShape(.rect)
            }
            .accessibilityLabel("Back")
            .accessibilityIdentifier("room-chat-compact-back")
            Spacer(minLength: 6)
            Text(store.displayTitle(for: chat))
                .font(.headline).lineLimit(1).truncationMode(.middle)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("room-chat-compact-recipient")
            Spacer(minLength: 6)
            if !nearBottom, hasTail { jumpControl(scroll) }
            Button {
                composerFocused = false
            } label: {
                Image(systemName: "keyboard.chevron.compact.down").font(.callout)
                    .frame(width: 44, height: 44)
                    .contentShape(.rect)
            }
            .accessibilityLabel("Hide keyboard")
            .accessibilityIdentifier("room-chat-compact-hide-keyboard")
        }
        .buttonStyle(.plain)
        .foregroundStyle(.primary)
        .background(.bar)
    }

    private var messageComposer: some View {
        let sessionID = store.accountSessionID
        let excerptSending = excerptAttempt != nil || excerptSubmission != nil
        let text = excerptSending ? Binding.constant("") : photoDraft == nil ? $draft : $photoCaption
        let editable = textAttachmentDraft.pending == nil && excerptSubmission == nil && excerptAttempt == nil
        let showSend = sending || directFile != nil || photoDraft != nil || !textAttachmentDraft.files.isEmpty || !text.wrappedValue.isEmpty || !editable || isComposing
        return HStack(alignment: .bottom, spacing: 0) {
            if showsAttachmentOffers {
                Button {
                    composerFocused = false
                    composerSheet = .attachments
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(width: 34, height: 34)
                        .background(LinearGradient(colors: [Color.indigo, Color.blue], startPoint: .topLeading, endPoint: .bottomTrailing), in: .circle)
                        .frame(width: 44, height: 44)
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .disabled(sending || isDictating || !editable || store.messages[chat.id] == nil)
                .accessibilityLabel("Add to message")
                .accessibilityIdentifier("room-chat-add")
            }
            RoomChatInput(placeholder: photoDraft == nil ? String(localized: "Message") : String(localized: "Caption (optional)"),
                          text: text, focused: $composerFocused, isEditable: editable, isComposing: $isComposing,
                          compactLineLimit: compactComposer ? landscapeLineLimit : nil,
                          accessibilityID: "room-message-composer", onSend: send)
                .onAppear { if editable { store.appeared(in: chat.id, input: true) } }
                .contentShape(.rect)
                .gesture(RoomDictationPressGesture { inputPress = $0 })
                .accessibilityHint("Touch and hold to dictate into the draft.")
                .padding(.leading, showsAttachmentOffers ? 4 : 14)
            if editable && photoDraft == nil {
                RoomChatDictationButton(inputPress: inputPress, isEnabled: isActiveChat && !sending && !isComposing && store.messages[chat.id] != nil,
                                        isDictating: $isDictating, onTranscript: { transcript in
                    guard isActiveChat, store.accountSessionID == sessionID,
                          store.sharedReadOnlyNotice(chat) == nil, photoDraft == nil else { return }
                    let separator = draft.isEmpty || draft.last?.isWhitespace == true ? "" : " "
                    draft += separator + transcript
                    dictationError = nil
                }, onFailure: { dictationError = $0 })
                .id(sessionID)
            }
            if !showSend && !isDictating && directScope != nil {
                if canPickPhoto {
                    PhotosPicker(selection: $quickPhoto, matching: .images) {
                        Image(systemName: "photo").font(.system(size: 21, weight: .medium)).frame(width: 44, height: 44)
                    }.buttonStyle(.plain).accessibilityLabel("Photos").accessibilityIdentifier("room-quick-photo")
                }
                if canPickFiles {
                    Button {
                        composerFocused = false
                        pickingScope = directScope
                        showsTextFileImporter = true
                    } label: {
                        Image(systemName: "folder").font(.system(size: 21, weight: .medium)).frame(width: 44, height: 44)
                    }.buttonStyle(.plain).accessibilityLabel("Files & Drives").accessibilityIdentifier("room-quick-file")
                }
            }
            if showSend {
                Button(action: send) {
                    Image(systemName: editable || sending ? "paperplane.fill" : "arrow.clockwise")
                        .font(.body.weight(.semibold))
                        .frame(width: 44, height: 44)
                        .foregroundStyle(RoomTheme.onAccent)
                        .background(RoomTheme.actionFill, in: .circle)
                        .opacity(canSend ? 1 : 0.38)
                }
                .buttonStyle(RoomSendButtonStyle())
                .disabled(!canSend || isComposing)
                .accessibilityLabel(sendAccessibilityLabel)
                .accessibilityIdentifier("room-message-send")
            }
        }
        .padding(.trailing, 5)
        .background(Color(uiColor: .tertiarySystemFill), in: .rect(cornerRadius: 23))
        .tint(RoomTheme.accent)
        .padding(.horizontal, 9)
        .padding(.vertical, 6)
        .onChange(of: isDictating) { _, active in
            if active { dictationError = nil }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: sendFeedback)
        .onChange(of: composerFocused) { _, focused in
            if focused { dictationError = nil }
        }
    }

    private var contactOffers: [RoomFriend] {
        guard excerpt == nil else { return [] }
        return store.friends.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    private var canPickPhoto: Bool {
        (photoWriteEligible || directScope != nil) && photoDraft == nil && photoSelection == nil && directFile == nil && directFileURL == nil
    }

    private var canPickFiles: Bool {
        if directScope != nil { return directFile == nil && directFileURL == nil && photoDraft == nil && photoSelection == nil }
        return textAttachmentsAvailable && textFileImport == nil && textAttachmentDraft.pending == nil &&
            textAttachmentDraft.files.count < RoomOwnedTextAttachment.fileLimit
    }

    private var showsAttachmentOffers: Bool {
        canPickPhoto || canPickFiles || !contactOffers.isEmpty
    }

    private func attachmentPanel(sessionID: UUID) -> some View {
        RoomChatAttachmentPanel(
            allowPhotos: canPickPhoto,
            allowFiles: canPickFiles,
            directFiles: directScope != nil,
            contacts: contactOffers,
            selectPhoto: { item in
                guard isActiveChat, store.accountSessionID == sessionID, canPickPhoto else { return }
                photoSelectionScope = photoScope
                photoSelection = item
                composerSheet = nil
            },
            selectFiles: {
                guard isActiveChat, store.accountSessionID == sessionID, canPickFiles else { return }
                opensFilesAfterPanel = true
                composerSheet = nil
            },
            selectContact: { contact in
                guard isActiveChat, store.accountSessionID == sessionID, contactOffers.contains(where: { $0.id == contact.id }),
                      let link = store.contactShareURL(RoomContactRoute(code: contact.id, sessionID: sessionID)) else { return }
                let card = contact.name + "\n" + link.absoluteString
                if photoDraft != nil {
                    photoCaption = photoCaption.isEmpty ? card : photoCaption + "\n\n" + card
                } else {
                    draft = draft.isEmpty ? card : draft + "\n\n" + card
                }
                composerSheet = nil
            }
        )
    }

    private var forwardDestinations: [RoomChat] {
        let direct = store.friends.map { friend in
            store.chats.first(where: { $0.kind == .friend && $0.id == friend.id })
                ?? RoomChat(id: friend.id, title: friend.name, summary: "", kind: .friend, time: nil, unreadCount: 0)
        }
        return (store.deviceChats + direct + store.chats.filter { $0.kind != .friend })
            .filter { $0.id != chat.id && store.canStageForward(to: $0) }
            .sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
    }

    private func shareableText(for request: RoomChatShareRequest) -> String? {
        guard isActiveChat, request.sessionID == store.accountSessionID,
              let current = messages.first(where: { $0.id == request.messageID }), current.text == request.text,
              current.selectableRow != nil else { return nil }
        return current.text
    }

    private var sendAccessibilityLabel: String {
        if !sending {
            if excerptSubmission != nil { return String(localized: "Retry sending Agent excerpt") }
            if textAttachmentDraft.pending != nil { return String(localized: "Retry message with attachments") }
        }
        return String(localized: "Send")
    }

    private var canSend: Bool {
        let targetAvailable = groupTarget == nil || groupDetail?.callableAgent(groupTarget) != nil
        guard !draftActions.hasConflict, !sending, !isDictating, directFileURL == nil, photoSelection == nil, textFilePickerID == nil, textFileImport == nil,
              targetAvailable, store.messages[chat.id] != nil,
              replyID == nil || chat.kind == .agent || (store.supportsFriendReplies && replyTarget != nil) else { return false }
        if chat.id == RoomChat.cloudBotID && (store.cloudBusy || store.cloudAvailability?.state != "ready" ||
            store.cloudTurns.contains(where: { $0.needsReview == true }) || outgoingText.utf16.count > 4000) { return false }
        if chat.id == RoomChat.feedbackID && (store.feedbackBusy || outgoingText.utf16.count > 4000) { return false }
        if directFile != nil { return directScope != nil && draft.utf16.count <= 4000 }
        if let excerpt {
            return isExcerptActive(excerpt) && (excerptSubmission != nil ||
                (1...RoomAgentExcerptDraft.maximumDraftLength).contains(draft.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count))
        }
        if photoDraft != nil {
            return photoWriteEligible && photoScope == photoDraftScope &&
                photoCaption.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count <= 3990
        }
        if !textAttachmentDraft.files.isEmpty {
            guard textAttachmentsAvailable, textAttachmentDraftScope == textAttachmentScope else { return false }
            if textAttachmentDraft.pending != nil { return true }
        }
        return store.pendingAgentMessage(in: chat) == nil &&
            !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var outgoingText: String {
        guard chat.kind == .agent, let replyTarget else { return draft }
        return replyTarget.quotedReply(draft)
    }

    // Keep the image in place while its pending row becomes a measured photo.
    // A scroll gesture or a jump to an earlier message releases the bottom anchor.
    private func followSentMedia() {
        followingInitialTail = true
        topVisibleMessageID = nil
        sendFeedback += 1
    }

    private func send() {
        guard canSend, !isComposing else { return }
        if var file = directFile {
            file.caption = draft.trimmingCharacters(in: .whitespacesAndNewlines)
            file.replyID = replyTarget?.id
            guard store.queueMedia(file, in: chat, scope: directScope, target: groupTarget) else { return }
            fileError = nil
            directFile = nil
            draft = ""
            draftActions.editContext { $0 = .init() }
            followSentMedia()
            return
        }
        if let excerpt {
            sending = true
            let submission = excerptSubmission ?? RoomAgentExcerptSubmission(route: excerpt, text: draft)
            excerptSubmission = submission
            excerptAttempt = ExcerptAttempt(submission: submission)
            sendFeedback += 1
            return
        }
        if let photoDraft, let scope = photoScope {
            let file = RoomDirectFile(name: "Photo.jpg", mime: "image/jpeg", data: photoDraft.jpeg,
                                      caption: photoCaption.trimmingCharacters(in: .whitespacesAndNewlines), replyID: replyTarget?.id)
            guard store.queueMedia(file, in: chat, photoScope: scope) else { return }
            discardPhotoDraft()
            replyTarget = nil
            followSentMedia()
            return
        }
        if !textAttachmentDraft.files.isEmpty {
            let text = outgoingText
            guard let scope = textAttachmentScope, textAttachmentDraft.request(text: text) != nil else { return }
            replyTarget = nil
            store.retainPendingTextAttachments(textAttachmentDraft, in: chat, scope: scope)
            draft = ""
            sending = true
            textAttachmentError = nil
            textAttachmentSendAttempt = UUID()
            sendFeedback += 1
            return
        }
        let outgoing = outgoingText
        if chat.kind != .agent {
            if store.queueFriendsText(outgoing, in: chat, targetAgentID: groupTarget, replyTo: replyTarget?.id) {
                sendFeedback += 1
                draft = ""
                draftActions.editContext { $0 = .init() }
            }
            return
        }
        guard let preview = store.prepareAgentMessage(chat: chat, text: outgoing) else { return }
        sendFeedback += 1
        draft = ""
        replyTarget = nil
        transmitAgentMessage(preview)
    }

    private func transmitAgentMessage(_ preview: RoomMessage) {
        guard isActiveChat, sendingAgentID == nil, store.pendingAgentMessage(in: chat)?.id == preview.id else { return }
        sendingAgentID = preview.id
        let accountSession = store.accountSessionID
        Task {
            _ = await store.sendAgentMessage(chat: chat, text: preview.text, proposedID: preview.id)
            if store.accountSessionID == accountSession, sendingAgentID == preview.id { sendingAgentID = nil }
        }
    }

    private func discardExcerptSubmission(_ route: RoomAgentExcerptRoute) {
        if excerptAttempt?.submission.route == route || excerptSubmission?.route == route {
            excerptAttempt = nil
            excerptSubmission = nil
            sending = false
        }
        clearExcerpt(route)
    }

    private func chooseTextFiles() {
        guard let scope = textAttachmentScope, textAttachmentsAvailable else { return }
        textAttachmentError = nil
        textAttachmentDraftScope = scope
        textFilePickerID = UUID()
        showsTextFileImporter = true
    }

    private func receiveTextFiles(_ result: Result<[URL], any Error>, pickerID: UUID?) {
        guard let pickerID, pickerID == textFilePickerID, let scope = textAttachmentDraftScope,
              textAttachmentScope == scope else { return }
        textFilePickerID = nil
        switch result {
        case .success(let files):
            textFileImport = RoomTextFileImport(id: pickerID, scope: scope, urls: files)
        case .failure:
            textAttachmentError = String(localized: "Couldn’t read these text files.")
        }
    }

    private func importTextFiles() async {
        guard let request = textFileImport, textAttachmentScope == request.scope else { return }
        defer { if textFileImport?.id == request.id { textFileImport = nil } }
        do {
            let files = try await RoomOwnedTextAttachment.importFiles(request.urls, after: textAttachmentDraft.files)
            guard !Task.isCancelled, textAttachmentScope == request.scope, textFileImport?.id == request.id else { return }
            try textAttachmentDraft.add(files)
        } catch {
            guard !Task.isCancelled, textAttachmentScope == request.scope, textFileImport?.id == request.id else { return }
            switch error as? RoomOwnedTextAttachmentError {
            case .limit: textAttachmentError = String(localized: "Choose up to 3 text files, 8 KB per file and 16 KB total.")
            case .invalid: textAttachmentError = String(localized: "Choose nonempty UTF-8 files with valid names.")
            default: textAttachmentError = String(localized: "Couldn’t read these text files.")
            }
        }
    }

    private func sendTextAttachments(scroll: ScrollViewProxy) async {
        guard let attempt = textAttachmentSendAttempt, let request = textAttachmentDraft.pending,
              let scope = textAttachmentDraftScope, textAttachmentScope == scope else { return }
        defer {
            if textAttachmentSendAttempt == attempt {
                textAttachmentSendAttempt = nil
                sending = false
            }
        }
        do {
            try await store.sendOwnedTextAttachments(request, chat: chat, scope: scope)
            store.finishPendingTextAttachments(request.clientId, in: chat)
            guard !Task.isCancelled, textAttachmentScope == scope, textAttachmentSendAttempt == attempt else { return }
            clearTextAttachmentDraft()
            withAnimation(reduceMotion ? nil : .snappy) { scroll.scrollTo("timeline-bottom", anchor: .bottom) }
        } catch {
            guard !Task.isCancelled, textAttachmentScope == scope, textAttachmentSendAttempt == attempt else { return }
            textAttachmentError = String(localized: "The attachment send couldn’t be confirmed. Retry the same message.")
        }
    }

    private func clearTextAttachmentDraft() {
        if textAttachmentSendAttempt != nil { sending = false }
        showsTextFileImporter = false
        textFilePickerID = nil
        textFileImport = nil
        textAttachmentSendAttempt = nil
        confirmsDiscardingAttachmentRetry = false
        textAttachmentDraft = RoomOwnedTextAttachmentDraft()
        textAttachmentDraftScope = nil
        textAttachmentError = nil
    }

    private func fileRow(_ file: RoomDirectFile) -> some View {
        HStack {
            if file.mime == "image/jpeg", file.name == "Photo.jpg", let image = UIImage(data: file.data) {
                Image(uiImage: image).resizable().scaledToFit().frame(maxWidth: 68, maxHeight: 52)
                    .clipShape(.rect(cornerRadius: 10))
            } else { Image(systemName: "doc.fill").foregroundStyle(RoomTheme.accent) }
            VStack(alignment: .leading) {
                Text(file.name).lineLimit(1).truncationMode(.middle)
                Text(Int64(file.data.count), format: .byteCount(style: .file)).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            if sending { ProgressView() }
            else {
                Button {
                    directFile = nil
                    fileError = nil
                } label: {
                    Image(systemName: "xmark.circle.fill").frame(width: 44, height: 44)
                }.accessibilityLabel("Remove attachment").accessibilityIdentifier("room-direct-file-remove")
            }
        }.padding(.horizontal, 20).accessibilityElement(children: .contain).accessibilityIdentifier("room-direct-file-draft")
    }

    private func prepareDirectFile() async {
        guard let url = directFileURL, let scope = directScope, pickingScope == scope else { return }
        defer { if directFileURL == url { directFileURL = nil } }
        do {
            let file = try await Task.detached { try RoomDirectFile.read(url) }.value
            guard !Task.isCancelled, directScope == scope else { return }
            fileError = nil
            directFile = file
        } catch { if !Task.isCancelled { fileError = error.localizedDescription } }
    }

    private func preparePhoto(_ selected: RoomChatPhotoSelection?) async {
        guard let selected, photoSelectionScope == photoScope, photoScope != nil || directScope != nil else { return }
        let scope = photoScope
        photoError = nil
        defer {
            if photoSelection == selected && photoSelectionScope == scope {
                photoSelection = nil
                photoSelectionScope = nil
            }
        }
        do {
            let photo: RoomFriendPhoto
            switch selected {
            case .picker(let item):
                guard let result = try await item.loadTransferable(type: RoomFriendPhoto.self) else { throw RoomFriendPhoto.unreadable }
                photo = result
            case .recent(let assetID):
                photo = try await RoomFriendPhoto.loadRecent(assetID: assetID)
            }
            guard !Task.isCancelled, photoScope == scope, photoSelection == selected else { return }
            if directScope != nil && !photoWriteEligible {
                directFile = RoomDirectFile(name: "Photo.jpg", mime: "image/jpeg", data: photo.jpeg)
                fileError = nil
                return
            }
            guard scope != nil else { return }
            photoCaption = draft
            draft = ""
            photoDraftScope = scope
            photoDraft = photo
        } catch {
            guard !Task.isCancelled, photoScope == scope, photoSelection == selected else { return }
            photoError = (error as? RoomServerError)?.message ?? RoomFriendPhoto.unreadable.message
        }
    }

    private func readPhoto() async {
        guard let scope = photoScope, let message = viewingPhoto, let descriptor = message.friendImage else { return }
        let attempt = photoViewer.attempt
        do {
            let photo = try await store.readFriendImage(message, chat: chat, scope: scope)
            guard !Task.isCancelled, photoScope == scope, viewingPhoto?.id == message.id, photoViewer.attempt == attempt else { return }
            photoViewer.image = try photo.preview(matching: descriptor)
            photoViewer.photo = photo
        } catch {
            guard !Task.isCancelled, photoScope == scope, viewingPhoto?.id == message.id, photoViewer.attempt == attempt else { return }
            photoViewer.error = error.localizedDescription
        }
    }

    private func clearPhotoAccess() {
        photoSelection = nil
        photoSelectionScope = nil
        photoViewer = RoomChatPhotoViewer()
        discardPhotoDraft()
    }

    private func discardPhotoDraft() {
        photoDraft = nil
        photoDraftScope = nil
        photoCaption = ""
        photoError = nil
    }
}

private struct RoomDraftComparison: View {
    let draft: RoomAccountDraft
    let detail: FriendGroupDetail?
    let messages: [RoomMessage]
    @Binding var showing: Bool
    let choose: (RoomDraftActions.Choice) -> Void
    @State private var copied: RoomAccountDraftValue?

    var body: some View {
        HStack {
            if let other = draft.conflict {
                Text("The draft changed on another device.").font(.footnote).foregroundStyle(.secondary)
                Spacer()
                Button { showing = true } label: {
                    Text("Compare drafts").frame(minHeight: 44).contentShape(Rectangle())
                }
                .accessibilityIdentifier("room-account-draft-compare")
                .sheet(isPresented: $showing) {
                    NavigationStack {
                        ScrollView {
                            VStack(alignment: .leading, spacing: 18) {
                                version(draft.current, local: true)
                                Divider()
                                version(other, local: false)
                            }
                            .padding()
                        }
                        .navigationTitle("Compare drafts")
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) {
                                Button("Close") { showing = false }
                            }
                        }
                    }
                }
            } else {
                Text("Draft selected").font(.footnote).foregroundStyle(.secondary)
                Spacer()
                Button { choose(.undo) } label: {
                    Text("Undo selection").frame(minHeight: 44).contentShape(Rectangle())
                }
                .accessibilityIdentifier("room-account-draft-undo")
            }
        }
        .padding(.horizontal, 18)
        .background(.bar)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("room-account-draft-conflict")
    }

    private func version(_ value: RoomAccountDraftValue, local: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(local ? "This iPhone" : "Other device")
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                if !value.text.isEmpty {
                    Button {
                        UIPasteboard.general.string = value.text
                        copied = value
                    } label: {
                        Label(copied == value ? "Copied" : "Copy", systemImage: copied == value ? "checkmark" : "doc.on.doc")
                            .frame(minHeight: 44)
                    }
                    .accessibilityIdentifier(local ? "room-account-draft-copy-local" : "room-account-draft-copy-remote")
                }
            }
            if let id = value.context.targetAgentId {
                if let detail, let agent = detail.callableAgent(id) {
                    Label(detail.agentLabel(agent), systemImage: "sparkle").font(.subheadline)
                } else {
                    Label("Agent unavailable", systemImage: "exclamationmark.circle").font(.subheadline)
                }
            } else if detail != nil {
                Label("Everyone", systemImage: "person.2").font(.subheadline)
            }
            if let id = value.context.replyTo {
                if let quote = messages.first(where: { $0.id == id }) {
                    RoomReplyExcerpt(sender: quote.sender, text: quote.chatPreview)
                } else {
                    Text("This quote is unavailable. Your draft is still here.").font(.footnote)
                }
            }
            if value.text.isEmpty {
                Text("Empty draft").foregroundStyle(.secondary)
            } else {
                Text(verbatim: value.text).textSelection(.enabled)
            }
            Button {
                showing = false
                choose(local ? .keepLocal : .useRemote)
            } label: {
                Text(local ? "Keep this draft" : "Use the other draft").frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.bordered)
            .accessibilityIdentifier(local ? "room-account-draft-keep-local" : "room-account-draft-use-remote")
        }
    }
}

private struct RoomTextFileImport {
    let id: UUID
    let scope: RoomOwnedTextAttachmentScope
    let urls: [URL]
}

private struct RoomTextAttachmentLabel: View {
    let file: RoomOwnedTextAttachmentSummary

    var body: some View {
        Label {
            VStack(alignment: .leading, spacing: 1) {
                Text(file.name).font(.subheadline)
                Text(ByteCountFormatter.string(fromByteCount: Int64(file.byteSize), countStyle: .binary))
                    .font(.caption).foregroundStyle(.secondary)
            }
        } icon: {
            Image(systemName: "doc.text").accessibilityHidden(true)
        }
        .accessibilityElement(children: .combine)
    }
}

struct RoomReactionMenu: View {
    let messageID: String
    let isMine: Bool
    let summary: RoomFriendReactionSummary
    let unconfirmed: Bool
    let isDisabled: Bool
    let choose: (RoomFriendReactionChoice) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var usedEmoji: [RoomFriendReactionEmoji] {
        RoomFriendReactionEmoji.allCases.filter { summary.counts[$0, default: 0] > 0 }
    }

    private var accessibilitySummary: String {
        let counts = usedEmoji.map { emoji in
            let name = emoji.name
            let count = summary.counts[emoji, default: 0]
            return String(localized: "\(name), \(count)")
        }
        var values = counts
        for own in usedEmoji where summary.ownEmojis.contains(own) {
            values.append(String(localized: "Your reaction: \(own.name)"))
        }
        if unconfirmed { values.append(String(localized: "Reaction unconfirmed")) }
        return values.formatted(.list(type: .and))
    }

    @ViewBuilder var actions: some View {
        if unconfirmed {
            Button("Retry reaction", systemImage: "arrow.clockwise") { choose(.retry) }
                .accessibilityIdentifier("room-friend-reaction-retry")
        } else {
            ForEach(RoomFriendReactionEmoji.allCases, id: \.self) { emoji in
                Button { choose(.select(emoji)) } label: {
                    if summary.ownEmojis.contains(emoji) {
                        Label("\(emoji.rawValue) \(emoji.name)", systemImage: "checkmark")
                    } else {
                        Text("\(emoji.rawValue) \(emoji.name)")
                    }
                }
                .accessibilityLabel(Text(emoji.name))
                .accessibilityAddTraits(summary.ownEmojis.contains(emoji) ? .isSelected : [])
                .accessibilityIdentifier("room-friend-reaction-choice-\(emoji.rawValue)")
                .disabled(!summary.multiplePerSender && summary.ownEmojis.contains(emoji))
            }
            if !summary.multiplePerSender && summary.ownEmoji != nil {
                Button("Remove reaction", systemImage: "minus.circle") { choose(.remove) }
                    .accessibilityIdentifier("room-friend-reaction-remove")
            }
        }
    }

    var body: some View {
        Menu {
            actions
        } label: {
            HStack(spacing: 5) {
                if summary.total == 0 {
                    Image(systemName: "face.smiling")
                } else {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 3) {
                            ForEach(usedEmoji, id: \.self) { emoji in
                                // Only the number rolls; the emoji glyph stays put.
                                HStack(spacing: 2) {
                                    Text(emoji.rawValue)
                                    Text(summary.counts[emoji, default: 0], format: .number)
                                        .contentTransition(.numericText(value: Double(summary.counts[emoji, default: 0])))
                                }
                                .padding(.horizontal, 4)
                                .background(summary.ownEmojis.contains(emoji) ? RoomTheme.accent.opacity(0.16) : .clear, in: .capsule)
                            }
                        }
                        Label(summary.total.formatted(), systemImage: summary.ownEmojis.isEmpty ? "face.smiling" : "checkmark.circle")
                            .contentTransition(.numericText(value: Double(summary.total)))
                    }
                }
                if unconfirmed { Image(systemName: "exclamationmark.circle") }
            }
            .font(.caption.weight(.medium))
            .lineLimit(1)
            .foregroundStyle(!summary.ownEmojis.isEmpty ? RoomTheme.accent : .secondary)
            .padding(.horizontal, 9)
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .animation(reduceMotion ? nil : .spring(duration: 0.32, bounce: 0.35), value: summary.counts)
        .accessibilityLabel("Message reactions")
        .accessibilityValue(Text(accessibilitySummary))
        .accessibilityIdentifier("room-friend-reactions-\(messageID)")
        .frame(maxWidth: .infinity, alignment: isMine ? .trailing : .leading)
    }
}

/// How a recorded approval outcome should read at a glance.
private enum RoomApprovalFactTone {
    case settled, active, failed, neutral

    var symbol: String {
        switch self {
        case .settled: "checkmark.circle.fill"
        case .active: "clock"
        case .failed: "exclamationmark.triangle.fill"
        case .neutral: "info.circle"
        }
    }

    var tint: Color {
        switch self {
        case .settled: RoomTheme.online
        case .active: RoomTheme.attention
        case .failed: RoomTheme.danger
        case .neutral: RoomTheme.secondaryText
        }
    }
}

private extension RoomApproval {
    var roomStateSymbol: String {
        switch state {
        case "accepted", "approved", "allowed", "decided": "checkmark.circle.fill"
        case "declined", "rejected", "denied": "xmark.circle.fill"
        case "closed", "expired", "cancelled", "canceled", "withdrawn": "minus.circle"
        case "unknown": "exclamationmark.circle"
        default: "questionmark.circle"
        }
    }

    var roomStateTone: RoomApprovalFactTone {
        switch state {
        case "accepted", "approved", "allowed", "decided": .settled
        case "unknown": .active
        default: .neutral
        }
    }

    var responseTone: RoomApprovalFactTone {
        switch responseState {
        case "delivered", "not_required": .settled
        case "queued", "sending": .active
        case "failed", "stale": .failed
        default: .neutral
        }
    }

    var executionTone: RoomApprovalFactTone {
        switch executionState {
        case "completed": .settled
        case "queued", "running": .active
        case "failed": .failed
        default: .neutral
        }
    }

    var verificationTone: RoomApprovalFactTone {
        switch verificationState {
        case "verified": .settled
        case "failed": .failed
        default: .neutral
        }
    }
}

private extension RoomFriendReactionEmoji {
    var name: String {
        switch self {
        case .thumbsUp: String(localized: "Thumbs up")
        case .heart: String(localized: "Heart")
        case .laugh: String(localized: "Laugh")
        case .celebrate: String(localized: "Celebrate")
        case .think: String(localized: "Thinking")
        case .eyes: String(localized: "Eyes")
        case .check: String(localized: "Check mark")
        }
    }
}

private struct RoomChatPhotoViewer {
    var scope: RoomFriendImageScope?
    var messageID: String?
    var attempt = UUID()
    var photo: RoomFriendPhoto?
    var image: UIImage?
    var error: String?
}

private struct RoomChatPhotoReadKey: Equatable {
    let messageID: String?
    let attempt: UUID
}

private struct RoomChatPhotoTaskKey<Attempt: Equatable>: Equatable {
    let scope: RoomFriendImageScope?
    let attempt: Attempt
}

private struct RoomMessageBubble: View {
    struct QuoteHistory {
        let isLoading: Bool
        let isBusy: Bool
        let canRetry: Bool
        let load: () -> Void
    }

    let message: RoomMessage
    let showsSender: Bool
    let quote: RoomMessage?
    let avatar: RoomAvatarContent?
    let senderKind: RoomAvatar.Kind
    let store: RoomStore
    let usesMarkdownBlocks: Bool
    let onJump: () -> Void
    let onReply: (() -> Void)?
    let onCopy: (() -> Void)?
    let onShare: (() -> Void)?
    let reactions: RoomReactionMenu?
    let onOpenPhoto: (() -> Void)?
    var safety: RoomSafetyOptions? = nil
    var direct = false
    var photoScope: RoomFriendImageScope? = nil
    var photoLoader: ((RoomFriendImageScope) async throws -> RoomFriendPhoto)? = nil
    var onOpenMedia: ((RoomFriendMediaFile) -> Void)? = nil
    var imagePreview: ((RoomFriendMediaFile) async throws -> URL)? = nil
    var deviceAgents: [RoomAgent] = []
    var sendToDeviceAgent: ((RoomAgent) -> Void)? = nil
    var quoteHistory: QuoteHistory? = nil
    var pinAction: (pinned: Bool, update: () -> Void)? = nil
    var grouping: RoomBubbleGrouping = .single
    var isPendingText = false
    var showsAvatar = false
    var onAvatar: (() -> Void)? = nil
    var colorsSenderName = false
    var onSelect: (() -> Void)? = nil
    var onExcerpt: (() -> Void)? = nil

    @ScaledMetric(relativeTo: .body) private var oppositeInset = 35
    @State private var selectingText = false
    @State private var selection = NSRange(location: 0, length: 0)
    @State private var isGrowing = false
    @State private var growthTask: Task<Void, Never>?

    private var timestampAccessibilityValue: String {
        guard let timestamp = message.formattedTimestamp else { return "" }
        return String(localized: "Message time \(timestamp)")
    }

    var body: some View {
        let blocks = usesMarkdownBlocks && !inlineMedia ? RoomAgentMarkdownBlock.parse(message.text) : nil
        let combinesAccessibilityChildren = introduction == nil && message.replyTo == nil && onOpenPhoto == nil && message.friendWebLink == nil && message.friendMedia == nil && blocks == nil
        HStack(alignment: .bottom, spacing: RoomBubbleMetrics.avatarSpacing) {
            if message.isMine {
                Spacer(minLength: min(oppositeInset, 76))
            } else if showsAvatar, message.senderId?.hasPrefix("DV-") == true {
                Image(systemName: "desktopcomputer.and.iphone")
                    .foregroundStyle(RoomTheme.accent)
                    .frame(width: RoomBubbleMetrics.avatarSize, height: RoomBubbleMetrics.avatarSize)
                    .background(RoomTheme.avatarSurface, in: Circle())
            } else if showsAvatar, let avatar {
                let portrait = RoomAvatar(name: message.sender, kind: senderKind,
                                          size: RoomBubbleMetrics.avatarSize, content: avatar, store: store)
                if let onAvatar {
                    Button(action: onAvatar) {
                        portrait.frame(width: 44, height: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .padding(-5)
                    .accessibilityLabel(Text(message.sender))
                    .accessibilityIdentifier("room-message-avatar-\(message.id)")
                } else {
                    portrait
                }
            } else {
                Color.clear.frame(width: RoomBubbleMetrics.avatarSize, height: 1).accessibilityHidden(true)
            }
            VStack(alignment: message.isMine ? .trailing : .leading, spacing: 3) {
                if showsSender, !message.sender.isEmpty {
                    HStack(spacing: 5) {
                        if senderKind == .agent {
                            Text(message.sender).accessibilityLabel("\(message.sender), Agent")
                                .foregroundStyle(RoomTheme.accent)
                            // The accessibility label already says "Agent"; the badge is the visible half.
                            Text("Agent")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(RoomTheme.accent)
                                .padding(.horizontal, 5)
                                .padding(.vertical, 1.5)
                                .background(RoomTheme.accent.opacity(0.14), in: .capsule)
                                .accessibilityHidden(true)
                        } else if colorsSenderName {
                            Text(message.sender).foregroundStyle(RoomTheme.sender(message.sender))
                        } else {
                            Text(message.sender).foregroundStyle(RoomTheme.secondaryText)
                        }
                    }
                    .font(.caption.weight(.medium))
                    .padding(.leading, 3)
                }
                if let target = message.targetAgentName {
                    Label(target, systemImage: "at")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(RoomTheme.accent)
                        .accessibilityLabel("Sent to \(target)")
                }
                styledContent(blocks: blocks)
                    .font(.body)
                    .lineSpacing(2)
                    .multilineTextAlignment(.leading)
                    .overlay(alignment: .bottomTrailing) {
                        if isGrowing {
                            RoomStreamingCaret()
                                .padding(.trailing, 8)
                                .padding(.bottom, 7)
                        }
                    }
                    .onChange(of: message.text) { old, new in
                        guard !message.isMine, new.count > old.count else { return }
                        isGrowing = true
                        growthTask?.cancel()
                        growthTask = Task {
                            try? await Task.sleep(for: .seconds(1.4))
                            guard !Task.isCancelled else { return }
                            isGrowing = false
                        }
                    }
                    .onDisappear {
                        growthTask?.cancel()
                        growthTask = nil
                        isGrowing = false
                    }
                    .roomMessageReplySwipe(isEnabled: onReply != nil) { onReply?() }
                    .contextMenu {
                        if !deviceAgents.isEmpty, let sendToDeviceAgent {
                            Menu("Copy to Agent chat", systemImage: "sparkles") {
                                ForEach(deviceAgents) { agent in
                                    Button(agent.name) { sendToDeviceAgent(agent) }
                                }
                            }
                        }
                        if let reactions {
                            Menu("React", systemImage: "face.smiling") { reactions.actions }
                                .disabled(reactions.isDisabled)
                                .accessibilityIdentifier("room-message-react")
                        }
                        if let onReply {
                            Button("Reply", systemImage: "arrowshape.turn.up.left", action: onReply)
                                .accessibilityIdentifier("room-message-reply")
                        }
                        if let onCopy {
                            Button("Select text", systemImage: "text.cursor") { selectingText = true }
                                .accessibilityIdentifier("room-message-select-text")
                            Button("Copy", systemImage: "doc.on.doc", action: onCopy)
                                .accessibilityIdentifier("room-message-copy")
                        }
                        if let onSelect {
                            Button("Select messages", systemImage: "checkmark.circle", action: onSelect)
                                .accessibilityIdentifier("room-select-messages")
                        }
                        if let onShare {
                            Button("Forward or share", systemImage: "square.and.arrow.up", action: onShare)
                                .accessibilityIdentifier("room-message-share")
                        }
                        if let onExcerpt {
                            Button("Send excerpt to Agent", systemImage: "text.quote", action: onExcerpt)
                                .accessibilityIdentifier("room-agent-excerpt-open-\(message.id)")
                        }
                        if let safety { safety.buttons }
                        if let pinAction {
                            Button(pinAction.pinned ? "Unpin message" : "Pin message",
                                   systemImage: pinAction.pinned ? "pin.slash" : "pin", action: pinAction.update)
                                .accessibilityIdentifier("room-message-pin")
                        }
                    }
                if let job = message.agentJobState {
                    groupJobLabel(job)
                }
                if message.sharedRequestWithdrawn {
                    Label("Request withdrawn", systemImage: "arrow.uturn.backward")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .accessibilityElement(children: combinesAccessibilityChildren ? .combine : .contain)
            // Agent replies keep their children separate, so the time has to be exposed here
            // as well or VoiceOver never reaches it.
            .accessibilityValue(timestampAccessibilityValue, isEnabled: message.time != nil)
            .accessibilityIdentifier(isPendingText ? "room-friends-pending-text" : "room-message-\(message.id)")
            .accessibilityActions {
                if let onReply { Button("Reply", action: onReply) }
                if let onCopy {
                    Button("Select text") { selectingText = true }
                    Button("Copy", action: onCopy)
                }
                if let onSelect { Button("Select messages", action: onSelect) }
                if let onShare { Button("Forward or share", action: onShare) }
                if let onExcerpt { Button("Send excerpt to Agent", action: onExcerpt) }
                if let pinAction { Button(pinAction.pinned ? "Unpin message" : "Pin message", action: pinAction.update) }
            }
            if !message.isMine { Spacer(minLength: min(oppositeInset, 76)) }
        }
        .sheet(isPresented: $selectingText, onDismiss: { selection = NSRange(location: 0, length: 0) }) {
            NavigationStack {
                SelectableReply(text: message.text, selection: $selection)
                    .padding(.horizontal)
                    .navigationTitle("Select text")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Done") { selectingText = false }
                        }
                    }
            }
            .presentationDetents([.medium, .large])
            .privacySensitive()
        }
        .frame(maxWidth: .infinity)
    }

    private var introduction: RoomAgentIntroduction? {
        guard message.friendImage == nil, message.friendMedia == nil, !message.isAgent else { return nil }
        return store.introduction(in: message.text)
    }

    private var inlineMedia: Bool {
        onOpenPhoto != nil || (onOpenMedia != nil && message.friendMedia?.isEmpty == false)
    }

    @ViewBuilder
    private func styledContent(blocks: [RoomAgentMarkdownBlock]?) -> some View {
        if inlineMedia {
            bubbleContent(blocks: blocks)
        } else if message.replyTo == nil && message.standaloneEmoji {
            Text(message.text).font(.system(size: 48)).padding(.horizontal, 4)
        } else {
            bubbleContent(blocks: blocks).roomMessageBubble(isMine: message.isMine, grouping: grouping)
        }
    }

    private func bubbleContent(blocks: [RoomAgentMarkdownBlock]?) -> some View {
        VStack(alignment: inlineMedia && message.isMine ? .trailing : .leading, spacing: 5) {
            if let quote {
                Button(action: onJump) { RoomReplyExcerpt(sender: quote.sender, text: quote.chatPreview) }
                    .buttonStyle(.plain)
                    .accessibilityHint("Go to the quoted message")
                    .accessibilityValue(timestampAccessibilityValue, isEnabled: onOpenPhoto == nil && message.time != nil)
                    .accessibilityIdentifier("room-reply-quote")
            } else if let quoteHistory {
                Button(action: quoteHistory.load) {
                    Group {
                        if quoteHistory.isLoading {
                            ProgressView().accessibilityLabel("Loading earlier messages")
                        } else if quoteHistory.canRetry {
                            Label("Retry loading quoted message", systemImage: "arrow.clockwise")
                        } else {
                            Label("Find quoted message", systemImage: "arrow.up")
                        }
                    }
                    .frame(minHeight: 44, alignment: .leading)
                }
                .buttonStyle(.plain)
                .font(.caption)
                .disabled(quoteHistory.isBusy)
                .accessibilityHint(quoteHistory.canRetry ? Text("Couldn’t load older messages. Try again.") : Text(""))
                .accessibilityIdentifier("room-reply-load-\(message.id)")
            } else if message.replyTo != nil {
                Text("Replied to an earlier message")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .accessibilityValue(timestampAccessibilityValue, isEnabled: onOpenPhoto == nil && message.time != nil)
                    .accessibilityIdentifier("room-reply-quote")
            }
            if let onOpenPhoto {
                Button(action: onOpenPhoto) {
                    if let descriptor = message.friendImage, let photoScope, let photoLoader {
                        RoomDirectPhotoLabel(descriptor: descriptor) { try await photoLoader(photoScope) }
                            .id(photoScope)
                    } else {
                        Label("Open photo", systemImage: "photo").frame(minHeight: 44)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityValue(timestampAccessibilityValue, isEnabled: message.time != nil)
                .accessibilityIdentifier("room-friend-photo-open-\(message.id)")
                if message.text.hasPrefix("[图片]\n") {
                    rendered(String(message.text.dropFirst("[图片]\n".count))).roomMessageBubble(isMine: message.isMine)
                }
            } else if let card = introduction {
                Button {
                    Task { await store.handleIncomingURL(card.url) }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "sparkles").font(.title2).frame(width: 42, height: 42)
                            .background(RoomTheme.accent.opacity(0.1), in: .circle)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(card.name).font(.headline)
                            Text("Agent card · View contact").font(.caption)
                            Text(card.code).font(.caption.monospaced())
                        }
                        Image(systemName: "chevron.right").font(.caption)
                    }.padding(.vertical, 4)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("room-message-agent-card-\(message.id)")
            } else if let url = message.friendWebLink {
                Link(destination: url) {
                    RoomChatLinkLabel(url: url)
                }
                .accessibilityValue(timestampAccessibilityValue, isEnabled: message.time != nil)
                .accessibilityIdentifier("room-friend-link-open-\(message.id)")
            } else if let blocks {
                let timestampBlock = blocks.firstIndex { $0.style != .divider }
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(blocks.enumerated()), id: \.offset) { index, block in
                        RoomAgentMarkdownBlockView(block: block)
                            .equatable()
                            .accessibilityValue(timestampAccessibilityValue, isEnabled:
                                index == timestampBlock && message.replyTo == nil && message.time != nil)
                    }
                }
            } else if !inlineMedia {
                rendered(message.text)
            }
            if let onOpenMedia, let files = message.friendMedia {
                ForEach(files) { file in
                    if file.type == "audio", let imagePreview {
                        RoomAudioMessage(file: file, load: imagePreview) { onOpenMedia(file) }
                    } else {
                        Button { onOpenMedia(file) } label: {
                            RoomDirectFileLabel(file: file, preview: imagePreview)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("room-friend-media-open-\(file.id)")
                    }
                }
                if inlineMedia && !message.text.isEmpty {
                    rendered(message.text).roomMessageBubble(isMine: message.isMine)
                }
            }
            ForEach(Array(message.textAttachments.enumerated()), id: \.offset) { index, file in
                RoomTextAttachmentLabel(file: file)
                    .accessibilityIdentifier("room-owned-text-attachment-\(message.id)-\(index)")
            }
        }
    }

    @ViewBuilder
    private func groupJobLabel(_ state: String) -> some View {
        let phase: AgentRunPhase? = switch state {
        case "queued": .queued
        case "running": .running
        case "failed": .failed
        default: nil
        }
        if let phase {
            RoomRunPhaseChip(phase: phase)
        }
    }

    private func rendered(_ text: String) -> Text {
        let hasMarkdown = text.contains(where: { "*_[".contains($0) }) || text.utf8.contains(96)
        guard hasMarkdown,
              let markdown = try? AttributedString(
                markdown: text,
                options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
              ) else { return Text(text) }
        return Text(markdown)
    }
}

struct RoomAgentMarkdownBlockView: View, Equatable {
    let block: RoomAgentMarkdownBlock
    var showsCopyButton = true

    var body: some View {
        Group {
            if let item = block.listItem {
                HStack(alignment: .firstTextBaseline, spacing: 7) {
                    Text(verbatim: item.marker)
                        .monospacedDigit()
                        .foregroundStyle(item.showsMarker ? Color.secondary : .clear)
                        .accessibilityHidden(!item.showsMarker)
                    content
                }
                .padding(.leading, CGFloat(min(item.depth, 4)) * 12)
            } else {
                content
            }
        }
        .padding(.leading, block.isQuote ? 13 : 0)
        .padding(.trailing, block.isQuote ? 9 : 0)
        .padding(.vertical, block.isQuote ? 7 : 0)
        .background {
            if block.isQuote {
                RoundedRectangle(cornerRadius: 9)
                    .fill(RoomTheme.secondarySurface.opacity(0.6))
            }
        }
        .overlay(alignment: .leading) {
            if block.isQuote {
                Capsule().fill(RoomTheme.accent.opacity(0.6)).frame(width: 3)
                    .accessibilityHidden(true)
            }
        }
        .accessibilityElement(children: block.style == .table || block.style == .code ? .contain : .combine)
        .accessibilityIdentifier(blockIdentifier)
    }

    private var blockIdentifier: String {
        if block.isQuote { return "room-agent-markdown-quote" }
        if block.listItem != nil { return "room-agent-markdown-list-item" }
        switch block.style {
        case .paragraph: return "room-agent-markdown-paragraph"
        case .heading: return "room-agent-markdown-heading"
        case .code: return "room-agent-markdown-code"
        case .divider: return "room-agent-markdown-divider"
        case .table: return "room-agent-markdown-table"
        }
    }

    @ViewBuilder
    private var content: some View {
        switch block.style {
        case .paragraph:
            Text(block.text)
        case .heading(let level):
            Text(block.text)
                .font(level <= 2 ? .title3.weight(.semibold) : .headline)
                .padding(.top, level <= 2 ? 3 : 1)
                .accessibilityAddTraits(.isHeader)
        case .code:
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 6) {
                    Text(block.language ?? String(localized: "Code"))
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(RoomTheme.secondaryText)
                    Spacer(minLength: 0)
                    if showsCopyButton {
                        Button {
                            UIPasteboard.general.string = String(block.text.characters)
                        } label: {
                            Image(systemName: "doc.on.doc")
                                .font(.caption.weight(.semibold))
                                .frame(minWidth: 44, minHeight: 44)
                                .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(RoomTheme.accent)
                        .accessibilityLabel("Copy code")
                        .accessibilityIdentifier("room-agent-markdown-code-copy")
                    }
                }
                .padding(.horizontal, 10)
                .padding(.top, 6)
                ScrollView(.horizontal) {
                    Text(highlightedCode)
                        .font(.system(.footnote, design: .monospaced))
                        .fixedSize(horizontal: true, vertical: false)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                }
            }
            .background(RoomTheme.secondarySurface, in: .rect(cornerRadius: 10))
        case .divider:
            Divider().accessibilityHidden(true)
        case .table:
            if let table = block.table {
                ScrollView(.horizontal) {
                    Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 7) {
                        GridRow {
                            ForEach(Array(table.header.enumerated()), id: \.offset) { index, cell in
                                tableCell(cell, alignment: table.alignments[index], isHeader: true)
                            }
                        }
                        Divider()
                        ForEach(Array(table.rows.enumerated()), id: \.offset) { _, row in
                            GridRow {
                                ForEach(Array(row.enumerated()), id: \.offset) { index, cell in
                                    tableCell(cell, alignment: table.alignments[index], isHeader: false)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                }
                .background(RoomTheme.secondarySurface.opacity(0.6), in: .rect(cornerRadius: 10))
            }
        }
    }

    /// The code block with comments, strings, numbers and language keywords tinted.
    private var highlightedCode: AttributedString {
        let source = String(block.text.characters)
        guard source.utf8.count <= 16_384 else { return AttributedString(source) }
        var result = AttributedString()
        for token in RoomAgentCodeHighlighter.tokens(in: source, language: block.language) {
            var piece = AttributedString(token.text)
            switch token.kind {
            case .plain: break
            case .keyword: piece.foregroundColor = RoomTheme.codeKeyword
            case .string: piece.foregroundColor = RoomTheme.codeString
            case .number: piece.foregroundColor = RoomTheme.codeNumber
            case .comment: piece.foregroundColor = RoomTheme.codeComment
            case .type: piece.foregroundColor = RoomTheme.codeType
            case .call: piece.foregroundColor = RoomTheme.codeCall
            }
            result.append(piece)
        }
        return result
    }

    private func tableCell(_ text: AttributedString, alignment: RoomAgentMarkdownTable.ColumnAlignment, isHeader: Bool) -> some View {
        let column: HorizontalAlignment = switch alignment {
        case .leading: .leading
        case .center: .center
        case .trailing: .trailing
        }
        return Text(text)
            .font(isHeader ? .footnote.weight(.semibold) : .footnote)
            .gridColumnAlignment(column)
            .accessibilityAddTraits(isHeader ? .isHeader : [])
    }
}

struct RoomAgentDetailView: View {
    let store: RoomStore
    let agent: RoomAgent
    var originatingChat: RoomChat? = nil
    let openChat: (RoomChat) -> Void

    @State private var sheet: Sheet?
    @State private var opening = false
    @State private var editingNickname = false
    @State private var nickname = ""
    @State private var editSession = UUID()
    @State private var detailsSnapshot: RoomOwnedAgentDetails?
    @State private var readingDetails = false
    @State private var detailRequest = UUID()
    @State private var previousReading = false
    private var cardProfile: RoomAgentCardProfile? { detailsSnapshot?.profile }

    private enum Sheet: String, Identifiable {
        case share
        case manage
        case group

        var id: String { rawValue }
    }

    private var currentAgent: RoomAgent? { store.agents.first { $0.id == agent.id } }

    var body: some View {
        let current = currentAgent
        let agent = current ?? self.agent
        ScrollView {
            VStack(spacing: 20) {
                identity(agent, available: current != nil)
                if current == nil {
                    Text("This workspace conversation is unavailable.")
                } else if let origin = agent.workspaceToPair {
                    NavigationLink {
                        RoomSourceView(store: store, openChat: openChat, embedded: true, pairingOrigin: origin,
                                       sourceId: agent.id.split(separator: "/", maxSplits: 1).first.map(String.init))
                    } label: {
                        Label("Pair workspace", systemImage: "laptopcomputer.and.iphone")
                    }
                    .accessibilityIdentifier("room-agent-pair-workspace")
                } else if agent.discoveredWithoutConnection {
                    Text("Set up iPhone access in Pile In on this Mac to message its Agents.")
                } else {
                    actions(agent)
                    if agent.accountWorkspaceOnline == false {
                        Text("The Mac is offline. Try again when it reconnects.")
                            .foregroundStyle(.secondary)
                            .accessibilityIdentifier("room-account-workspace-offline")
                    }
                }
                details(agent)
                if current != nil {
                    sharingActions(agent)
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 24)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
        }
        .background {
            LinearGradient(colors: [RoomTheme.profileTint, RoomTheme.page, RoomTheme.page],
                           startPoint: .top, endPoint: .center)
                .ignoresSafeArea()
        }
        .navigationTitle("Agent")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if current != nil, store.session != nil {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Edit name", systemImage: "pencil") {
                        nickname = store.nickname(for: agent.id) ?? ""
                        editSession = store.accountSessionID
                        editingNickname = true
                    }
                    .accessibilityIdentifier("room-agent-edit-name")
                }
            }
        }
        .alert("Edit name", isPresented: $editingNickname) {
            TextField(agent.name, text: $nickname).accessibilityIdentifier("room-agent-nickname")
            Button("Cancel", role: .cancel) {}
            Button("Save") {
                store.setNickname(nickname, for: agent.id, sessionID: editSession)
            }
            .disabled(nickname.count > 40 || nickname.rangeOfCharacter(from: .controlCharacters) != nil)
            .accessibilityIdentifier("room-agent-name-save")
        } message: {
            Text("Only you see this name on this device. Leave it blank to restore the original name (40 characters max).")
        }
        .refreshable {
            await store.refreshCompanions()
            await readDetails()
        }
        .task(id: current) { await readDetails() }
        .sheet(item: $sheet) { item in
            switch item {
            case .share: RoomAgentSharingView(store: store, agent: agent)
            case .manage: RoomManageSharesView(store: store, agent: agent)
            case .group: NavigationStack { RoomGroupSharingView(store: store, agent: agent, showsDone: true) }
            }
        }
    }

    private func readDetails() async {
        let request = UUID()
        detailRequest = request
        guard let current = currentAgent, !current.isShared else {
            detailsSnapshot = nil
            readingDetails = false
            return
        }
        readingDetails = true
        let result = await store.ownedAgentCard(current)
        guard request == detailRequest else { return }
        readingDetails = false
        guard !Task.isCancelled, currentAgent == current else { return }
        previousReading = result?.agentInfo == nil && detailsSnapshot?.agentInfo != nil
        if !previousReading { detailsSnapshot = result }
    }

    private func identity(_ agent: RoomAgent, available: Bool) -> some View {
        let alias = store.nickname(for: agent.id)
        let active = ["online", "ready"].contains(agent.status)
        return VStack(spacing: 6) {
            RoomAvatar(name: agent.name, kind: .agent, size: 92,
                       content: agent.appearance == nil && !agent.isShared ? .init(profile: cardProfile) : store.agentAvatar(agent.id),
                       store: store, isProfile: true)
                .background(.white, in: .circle)
                .overlay(Circle().stroke(.white.opacity(0.7), lineWidth: 3))
                .shadow(color: .indigo.opacity(0.16), radius: 15, y: 7)
                .frame(maxWidth: .infinity)
                .background { signal.padding(.horizontal, -20) }
                .padding(.bottom, 10)
            Text(alias ?? agent.name)
                .font(.title.bold())
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("room-agent-card-name")
            HStack(spacing: 7) {
                if alias != nil { Text(agent.name) }
                if available, !agent.status.isEmpty {
                    Circle().fill(active ? RoomTheme.online : RoomTheme.secondaryText).frame(width: 7, height: 7)
                    Text(RoomAgent.directoryStatusTitle(agent.status))
                        .foregroundStyle(active ? RoomTheme.online : RoomTheme.secondaryText)
                }
            }
            .font(.subheadline.weight(.medium))
            .foregroundStyle(RoomTheme.secondaryText)
            if !agent.summary.isEmpty, agent.summary != agent.source {
                Text(agent.summary).font(.subheadline).foregroundStyle(RoomTheme.secondaryText)
                    .padding(.top, 4)
                    .accessibilityIdentifier("room-agent-card-description")
            }
        }
        .multilineTextAlignment(.center)
    }

    private var signal: some View {
        Canvas { context, size in
            guard size.width > 0 else { return }
            for band in 0..<16 {
                let phase = CGFloat(band) / 15
                var path = Path()
                for x in stride(from: CGFloat.zero, through: size.width, by: 2) {
                    let t = x / size.width
                    let y = size.height / 2 + 23 * sin(10 * t + phase * 2) + (phase - 0.5) * 36
                    let point = CGPoint(x: x, y: y)
                    if x == 0 { path.move(to: point) } else { path.addLine(to: point) }
                }
                context.stroke(path, with: .linearGradient(
                    Gradient(colors: [.indigo.opacity(0.12), RoomTheme.accent.opacity(0.38), .cyan.opacity(0.26)]),
                    startPoint: .zero, endPoint: CGPoint(x: size.width, y: 0)), lineWidth: 0.8)
            }
        }
        .accessibilityHidden(true)
    }

    @Environment(\.dynamicTypeSize) private var typeSize

    private func actions(_ agent: RoomAgent) -> some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
        return layout {
            Button(action: startChat) {
                Label("Message", systemImage: "bubble.left.fill")
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .foregroundStyle(.white)
                    .background(RoomTheme.primaryButtonTint, in: .rect(cornerRadius: 16))
            }
            .disabled(opening || agent.accountWorkspaceOnline == false)
            .accessibilityIdentifier("room-open-agent-chat")
            Button { sheet = .share } label: {
                Label("Share", systemImage: "square.and.arrow.up")
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .foregroundStyle(RoomTheme.accent)
                    .background(RoomTheme.surface, in: .rect(cornerRadius: 16))
            }
            .accessibilityLabel("Share Agent")
            .accessibilityIdentifier("room-share-agent")
        }
        .buttonStyle(.plain)
        .font(.body.weight(.semibold))
    }

    private func details(_ agent: RoomAgent) -> some View {
        let chats = store.chats.filter { $0.kind == .agent && $0.agentID == agent.id }
        return VStack(spacing: 16) {
            VStack(spacing: 0) {
                if !agent.source.isEmpty {
                    fact("Workspace", "laptopcomputer", agent.source)
                }
                if let connection = store.connectionTitle(for: agent) {
                    if !agent.source.isEmpty { rule }
                    fact("Connection", "point.3.connected.trianglepath.dotted", connection)
                }
            }
            .background(RoomTheme.surface, in: .rect(cornerRadius: 19))
            if currentAgent != nil, !agent.isShared, store.connectionTitle(for: agent) != nil {
                RoomAgentQuotaView(quota: detailsSnapshot?.agentInfo?.quota, loading: readingDetails,
                                   previous: previousReading, offline: agent.status == "offline") {
                    Task { await readDetails() }
                }
            }
            let info = detailsSnapshot?.agentInfo
            let model = info?.model ?? cardProfile?.model?.name
            let provider = info?.provider ?? cardProfile?.model?.provider
            let thinking = info?.thinking ?? cardProfile?.model?.thinking
            VStack(spacing: 0) {
                if let model, !model.isEmpty {
                    fact("Model", "cpu", model).accessibilityIdentifier("room-agent-card-model")
                }
                if let provider, !provider.isEmpty {
                    if model != nil { rule }
                    fact("Provider", "cloud", provider)
                }
                if let thinking, !thinking.isEmpty {
                    if model != nil || provider != nil { rule }
                    fact("Reasoning", "brain", thinking)
                }
                if let harness = cardProfile?.harness, !harness.isEmpty {
                    if model != nil || provider != nil || thinking != nil { rule }
                    fact("Runtime", "terminal", harness)
                }
            }
            .background(RoomTheme.surface, in: .rect(cornerRadius: 19))
            if !chats.isEmpty {
                VStack(spacing: 0) {
                    fact("Conversations", "bubble.left.and.bubble.right", chats.count.formatted())
                    if let date = chats.compactMap(\.time).max() {
                        rule
                        fact("Last activity", "clock", DateFormatter.localizedString(
                            from: date, dateStyle: .short, timeStyle: .short))
                    }
                }
                .background(RoomTheme.surface, in: .rect(cornerRadius: 19))
            }
        }
    }

    private var rule: some View { Divider().padding(.leading, 50) }

    private func fact(_ title: LocalizedStringKey, _ symbol: String, _ value: String) -> some View {
        HStack(spacing: 11) {
            Image(systemName: symbol).foregroundStyle(RoomTheme.accent).frame(width: 22)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 12) {
                    Text(title).fixedSize()
                    Spacer(minLength: 0)
                    Text(value).foregroundStyle(RoomTheme.secondaryText).fixedSize()
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text(title)
                    Text(value).foregroundStyle(RoomTheme.secondaryText)
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .font(.callout)
        .padding(.horizontal, 17)
        .padding(.vertical, 15)
        .accessibilityElement(children: .combine)
    }

    private func sharingActions(_ agent: RoomAgent) -> some View {
        VStack(spacing: 0) {
            if agent.workspaceToPair != nil || agent.discoveredWithoutConnection {
                Button("Share Agent", systemImage: "square.and.arrow.up") { sheet = .share }
                    .accessibilityIdentifier("room-share-agent")
            }
            if store.canManageShares(agent) {
                Button("Manage sharing", systemImage: "person.2.badge.gearshape") { sheet = .manage }
                    .accessibilityIdentifier("room-manage-shares")
            }
            if store.canManageGroupShares(agent) {
                Divider()
                Button("Group sharing", systemImage: "person.3.sequence") { sheet = .group }
                    .accessibilityIdentifier("room-agent-group-sharing")
            }
        }
        .buttonStyle(RoomAgentCardActionStyle())
        .padding(.horizontal, 15)
        .background(RoomTheme.surface, in: .rect(cornerRadius: 20))
    }

    private func startChat() {
        guard !opening, let agent = currentAgent else { return }
        if let originatingChat, originatingChat.kind == .agent, originatingChat.agentID == agent.id {
            openChat(originatingChat)
            return
        }
        opening = true
        Task {
            if let chat = await store.openAgent(agent) { openChat(chat) }
            opening = false
        }
    }
}

private struct RoomAgentQuotaView: View {
    typealias Quota = RoomOwnedAgentDetails.Info.Quota
    let quota: Quota?
    let loading: Bool
    let previous: Bool
    let offline: Bool
    let refresh: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Image(systemName: "gauge.with.dots.needle.50percent").foregroundStyle(RoomTheme.accent)
                Text("Account limits").font(.callout.weight(.semibold))
                Spacer()
                if loading {
                    ProgressView().controlSize(.small)
                } else {
                    Button("Refresh limits", systemImage: "arrow.clockwise", action: refresh)
                        .labelStyle(.iconOnly)
                        .frame(width: 32, height: 28)
                        .accessibilityIdentifier("room-agent-quota-refresh")
                }
            }
            if let quota, quota.status == "available" {
                ForEach(Array(quota.windows.prefix(8).enumerated()), id: \.offset) { _, window in
                    meter(window)
                }
                if let credits = quota.credits {
                    if credits.unlimited { Text("Unlimited credits") }
                    else if let balance = credits.balance { Text("Credits remaining: \(balance)") }
                }
            } else if !loading {
                Text(reason).font(.subheadline).foregroundStyle(RoomTheme.secondaryText)
            }
            if let timestamp = quota?.checkedAt {
                let date = timestamp.formatted(date: .abbreviated, time: .shortened)
                Text(previous || offline || quota?.stale == true ? "Last known: \(date)" : "Checked: \(date)")
                    .font(.caption).foregroundStyle(RoomTheme.secondaryText)
            } else if previous { Text("Last known limits").font(.caption).foregroundStyle(RoomTheme.secondaryText) }
        }
        .padding(16)
        .background(RoomTheme.surface, in: .rect(cornerRadius: 19))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("room-agent-quota")
    }

    private func meter(_ window: Quota.Window) -> some View {
        let percent = min(100, max(0, window.remainingPercent))
        let tint = percent == 0 ? RoomTheme.danger : percent <= 10 ? RoomTheme.attention : RoomTheme.accent
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(period(window.windowMinutes))
                Spacer()
                Text("\(percent.formatted(.number.precision(.fractionLength(0...2))))% left")
                    .monospacedDigit().fontWeight(.semibold).foregroundStyle(tint)
            }
            .font(.subheadline)
            ProgressView(value: percent, total: 100).tint(tint).accessibilityHidden(true)
            if let reset = window.resetsAt {
                let date = reset.formatted(date: .abbreviated, time: .shortened)
                Text(reset > Date() ? "Resets: \(date)" : "Reset time passed. Refresh limits.")
                    .font(.caption).foregroundStyle(RoomTheme.secondaryText)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func period(_ minutes: Double?) -> String {
        guard let minutes, minutes >= 1, minutes <= 525600 else { return String(localized: "Usage limit") }
        if minutes == 10080 { return String(localized: "Weekly") }
        return Duration.seconds(minutes * 60).formatted(.units(allowed: [.days, .hours, .minutes], width: .wide))
    }

    private var reason: LocalizedStringKey {
        if offline { return "Mac offline. Reconnect to check limits." }
        switch quota?.reason {
        case "login_required": return "Sign in on the Mac to check limits."
        case "not_supported": return "This integration doesn’t report limits."
        case "provider_managed": return "Limits are managed by the model provider."
        case "not_provided": return "The provider hasn’t reported limits."
        case "read_failed": return "Couldn’t read limits. Try again."
        default: return "The workspace hasn’t returned limits."
        }
    }
}

private struct RoomAgentCardActionStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.medium))
            .foregroundStyle(RoomTheme.accent)
            .frame(maxWidth: .infinity, minHeight: 46, alignment: .leading)
            .contentShape(.rect)
            .opacity(configuration.isPressed ? 0.65 : 1)
    }
}

struct RoomApprovalView: View {
    let store: RoomStore
    let initialApproval: RoomApproval
    let openChat: ((RoomChat) -> Void)?

    @Environment(\.dynamicTypeSize) private var dynamicType
    @State private var openedSessionID: UUID
    @State private var recordedFriendDecision: RoomApprovalChoice?

    init(store: RoomStore, initialApproval: RoomApproval, openChat: ((RoomChat) -> Void)? = nil) {
        self.store = store
        self.initialApproval = initialApproval
        self.openChat = openChat
        _openedSessionID = State(initialValue: store.accountSessionID)
    }

    private var currentApproval: RoomApproval? {
        guard store.accountSessionID == openedSessionID else { return nil }
        return store.approvals.first { $0.id == initialApproval.id }
    }

    var body: some View {
        RoomApprovalDecisionFlow(store: store, sessionID: openedSessionID,
                                 confirmationID: "room-confirm-choice", onRecorded: record) { review, submitting, changed in
            ScrollView {
                if changed, currentApproval?.isRoomPending != false {
                    Label("This request changed. Review the latest details before deciding.", systemImage: "arrow.clockwise")
                        .font(.subheadline)
                        .frame(maxWidth: 560, alignment: .leading)
                        .padding(.horizontal, 24)
                        .padding(.top, 16)
                        .accessibilityIdentifier("room-approval-changed")
                }
                if let approval = currentApproval {
                    approvalContent(approval, review: review, submitting: submitting)
                } else if let recordedFriendDecision, store.accountSessionID == openedSessionID {
                    RoomEmptyView(title: recordedFriendDecision.id == "accept" ? "Friend added" : "Friend request declined",
                                  symbol: "checkmark.circle", detail: LocalizedStringKey(initialApproval.summary))
                        .accessibilityIdentifier("room-approval-resolved-state")
                } else {
                    RoomEmptyView(title: "Request unavailable", symbol: "tray", detail: "Refresh when the source is reachable.")
                }
            }
        }
        .background(RoomTheme.surface.ignoresSafeArea())
        .navigationTitle("Request")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await store.refresh() }
        .accessibilityIdentifier("room-approval-detail")
    }

    private func record(_ consent: RoomApprovalConsent) {
        if case .friend = consent.scope { recordedFriendDecision = consent.choice }
        if case .group(let id) = consent.scope, consent.choice.id == "join",
           let chat = store.chats.first(where: { $0.id == id && $0.kind == .group }) {
            openChat?(chat)
        }
    }

    private func approvalContent(_ approval: RoomApproval, review: @escaping (RoomApprovalChoice, RoomApproval) -> Void,
                                 submitting: Bool) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 12) {
                approval.inboxGlyph
                VStack(alignment: .leading, spacing: 3) {
                    Text(approval.displayTitle)
                        .font(.headline)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("room-approval-title")
                    if !approval.source.isEmpty {
                        Text(approval.source).font(.subheadline).foregroundStyle(.secondary)
                    }
                }
            }
            if !approval.summary.isEmpty {
                Text(approval.summary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
            }
            if let preview = approval.preview, !preview.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Request details").font(.headline)
                    Text(verbatim: preview).textSelection(.enabled)
                        .accessibilityIdentifier("room-approval-preview")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .background(RoomTheme.page, in: .rect(cornerRadius: 12))
            }
            if approval.sourceConsent == .unavailable {
                Label("Request unavailable", systemImage: "tray")
                    .font(.subheadline)
            } else if approval.isRoomPending && !approval.choices.isEmpty {
                Divider()
                approvalActions(approval, review: review).disabled(submitting)
            } else {
                Label(approval.roomStateTitle, systemImage: approval.roomStateSymbol)
                    .font(.subheadline)
                    .foregroundStyle(approval.roomStateTone.tint)
                    .accessibilityIdentifier("room-approval-resolved-state")
            }
            if !approval.isRoomPending {
                if let response = approval.responseTitle {
                    approvalFact("Response", response, tone: approval.responseTone)
                        .accessibilityIdentifier("room-approval-response")
                }
                if let execution = approval.executionTitle {
                    approvalFact("Execution", execution, tone: approval.executionTone)
                        .accessibilityIdentifier("room-approval-execution")
                }
                if let verification = approval.verificationTitle {
                    approvalFact("Verification", verification, tone: approval.verificationTone)
                        .accessibilityIdentifier("room-approval-verification")
                }
            }
            if submitting { ProgressView("Recording decision") }
        }
        .padding(20)
        .frame(maxWidth: 560)
        .frame(maxWidth: .infinity)
    }

    /// One recorded fact about a decided request, with a tone icon so settled, still-moving
    /// and broken outcomes stop looking identical.
    private func approvalFact(_ title: LocalizedStringKey, _ value: String, tone: RoomApprovalFactTone) -> some View {
        LabeledContent {
            Text(value).multilineTextAlignment(.trailing)
        } label: {
            HStack(spacing: 6) {
                Image(systemName: tone.symbol)
                    .foregroundStyle(tone.tint)
                    .accessibilityHidden(true)
                Text(title)
            }
        }
    }

    @ViewBuilder
    private func approvalActions(_ approval: RoomApproval,
                                 review: @escaping (RoomApprovalChoice, RoomApproval) -> Void) -> some View {
        if approval.isCardAccessRequest {
            let durations: Set<String> = ["1d", "7d", "30d"]
            let timed = approval.choices.filter { durations.contains($0.id) }
            let directActions = dynamicType.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
            directActions {
                ForEach(approval.choices.filter { !durations.contains($0.id) }) { choice in
                    approvalButton(choice, for: approval, review: review)
                }
            }
            if !timed.isEmpty {
                Menu {
                    ForEach(timed) { choice in
                        Button(approval.displayTitle(for: choice)) { review(choice, approval) }
                            .accessibilityIdentifier("room-choice-\(choice.id)")
                    }
                } label: {
                    Label("Choose access duration", systemImage: "clock")
                        .font(.subheadline.weight(.medium))
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .accessibilityIdentifier("room-approval-duration")
            }
        } else {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(approval.choices) { choice in approvalButton(choice, for: approval, review: review) }
            }
        }
    }

    private func approvalButton(_ choice: RoomApprovalChoice, for approval: RoomApproval,
                                review: @escaping (RoomApprovalChoice, RoomApproval) -> Void) -> some View {
        Button(role: choice.reviewRole) {
            review(choice, approval)
        } label: {
            Text(approval.displayTitle(for: choice))
                .font(.subheadline.weight(.semibold))
                .frame(maxWidth: .infinity, minHeight: 36)
        }
        .buttonStyle(.bordered)
        .tint(choice.reviewRole == .destructive || choice.id == "decline" ? RoomTheme.danger : RoomTheme.accent)
        .accessibilityIdentifier("room-choice-\(choice.id)")
    }
}

private extension RoomShareAudience {
    var title: LocalizedStringResource {
        switch self {
        case .friend: "One friend"
        case .email: "Verified email"
        case .publicLink: "Anyone with the link"
        }
    }

    var symbol: String {
        switch self {
        case .friend: "person"
        case .email: "envelope"
        case .publicLink: "link"
        }
    }

    var accessDescription: LocalizedStringResource {
        switch self {
        case .friend: "Only the selected friend can start a chat after signing in."
        case .email: "Only someone signed in with the matching verified email can start a chat."
        case .publicLink: "Guests can open the card without signing in. You approve each guest’s first message."
        }
    }
}

struct RoomIntroductionView: View {
    let card: RoomAgentIntroduction
    let showContact: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    Image(systemName: "sparkles")
                        .font(.system(size: 32)).foregroundStyle(RoomTheme.accent)
                        .frame(width: 72, height: 72).background(RoomTheme.profileTint, in: .circle)
                    Text(card.name).font(.title.bold())
                    Text(card.code).font(.callout.monospaced()).foregroundStyle(RoomTheme.secondaryText)
                    Text("The sender provided this name. Check with the contact before requesting access.")
                        .font(.subheadline).foregroundStyle(RoomTheme.secondaryText)
                    RoomPrimaryButton(title: "View contact", systemImage: "person.crop.circle", action: showContact)
                        .accessibilityIdentifier("room-introduction-contact")
                }
                .multilineTextAlignment(.center)
                .padding(24).background(RoomTheme.surface, in: .rect(cornerRadius: 26)).padding(20)
            }
            .background(RoomTheme.page.ignoresSafeArea())
            .navigationTitle("Agent card").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

struct RoomAgentSharingView: View {
    let store: RoomStore
    let agent: RoomAgent

    @Environment(\.dismiss) private var dismiss
    @State private var sessionID: UUID
    @State private var inviting = false

    init(store: RoomStore, agent: RoomAgent) {
        self.store = store
        self.agent = agent
        _sessionID = State(initialValue: store.accountSessionID)
    }

    var body: some View {
        Group {
            if sessionID != store.accountSessionID {
                Color.clear
            } else if inviting {
                RoomShareAgentView(store: store, agent: agent)
            } else if let current = store.agents.first(where: { $0.id == agent.id }) {
                RoomAgentSharePanel(store: store, agent: current, sessionID: sessionID,
                                    close: { dismiss() }, invite: { inviting = true })
            } else {
                ContentUnavailableView("Agent unavailable", systemImage: "person.crop.circle.badge.questionmark")
            }
        }
        .onChange(of: store.accountSessionID) { dismiss() }
    }
}

private struct RoomAgentSharePanel: View {
    let store: RoomStore
    let agent: RoomAgent
    let sessionID: UUID
    let close: () -> Void
    let invite: () -> Void
    @State private var recipient: String?
    @State private var showCode = false
    @State private var copied = false
    @State private var failed = false
    @State private var sendingCard = false
    @State private var qr: UIImage?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let card = store.introduction(for: agent)
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    VStack(spacing: 10) {
                        RoomAvatar(name: agent.name, kind: .agent, size: 76, content: store.agentAvatar(agent.id),
                                   store: store, isProfile: true)
                            .shadow(color: .indigo.opacity(0.12), radius: 8, y: 4)
                        Text(agent.name).font(.title2.bold()).multilineTextAlignment(.center)
                            .accessibilityIdentifier("room-agent-share-identity")
                        if let qr, card != nil {
                            Button { showCode = true } label: {
                                Image(uiImage: qr).interpolation(.none).resizable().scaledToFit()
                                    .frame(maxWidth: 208, maxHeight: 208)
                                    .padding(4).background(.white, in: .rect(cornerRadius: 16))
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Show QR code")
                            .accessibilityIdentifier("room-share-qr")
                        }
                        Label("Pile In · Agent", systemImage: "sparkles")
                            .font(.footnote.weight(.semibold)).foregroundStyle(RoomTheme.accent)
                    }
                    .padding(.vertical, 24)
                    .padding(.horizontal, 16)
                    .frame(maxWidth: .infinity)
                    .background(RoomTheme.surface, in: .rect(cornerRadius: 28))
                    .shadow(color: .indigo.opacity(0.07), radius: 18, y: 8)
                    if let card {
                        actions(card)
                        Text("The card includes the Agent’s name and a link to its owner. It doesn’t grant chat access.")
                            .font(.footnote).foregroundStyle(RoomTheme.secondaryText).multilineTextAlignment(.center)
                    } else {
                        Text("The owner’s profile link is unavailable.").foregroundStyle(.secondary)
                        ShareLink(item: agent.name) { Label("Share name", systemImage: "square.and.arrow.up") }
                    }
                    if store.canShareAgent(agent) {
                        Button(action: invite) {
                            Label("Invite to chat", systemImage: "person.badge.plus")
                                .frame(maxWidth: .infinity, minHeight: 48)
                                .background(RoomTheme.surface, in: .rect(cornerRadius: 16))
                        }
                        .accessibilityIdentifier("room-agent-invite-access")
                    }
                }
                .padding(.horizontal, 24).padding(.vertical, 14)
                .frame(maxWidth: 480).frame(maxWidth: .infinity)
            }
            .background(LinearGradient(colors: [RoomTheme.profileTint, RoomTheme.page],
                                        startPoint: .topLeading, endPoint: .bottomTrailing).ignoresSafeArea())
            .navigationTitle("Share Agent")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done", action: close).accessibilityIdentifier("room-agent-share-done")
                }
            }
            .sheet(isPresented: $showCode) {
                if let card { RoomShareQRCode(url: card.url, name: card.name) }
            }
            .task(id: card?.url) {
                copied = false
                qr = nil
                if let card, let png = RoomShareQRCode.png(for: card.url) { qr = UIImage(data: png) }
            }
        }
        .disabled(sendingCard)
        .interactiveDismissDisabled(sendingCard)
        .alert("Couldn’t queue this card. Check the contact and try again.", isPresented: $failed) {
            Button("OK") {}
        }
    }

    private func actions(_ card: RoomAgentIntroduction) -> some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
        return layout {
            NavigationLink {
                RoomShareFriendPicker(store: store, friendID: $recipient, sendCard: { friend in
                    guard !sendingCard else { return }
                    sendingCard = true
                    Task {
                        let queued = await store.queueIntroduction(card, agent: agent, recipient: friend.id, sessionID: sessionID)
                        sendingCard = false
                        if queued { close() } else { failed = true }
                    }
                })
            } label: { tile("Contacts", "person.2.fill", primary: true) }
            .accessibilityIdentifier("room-agent-card-contacts")
            Button {
                UIPasteboard.general.url = card.url
                copied = true
                AccessibilityNotification.Announcement(String(localized: "Link copied")).post()
            } label: { tile(copied ? "Copied" : "Copy link", copied ? "checkmark" : "link") }
            .accessibilityIdentifier("room-share-copy")
            ShareLink(item: card.url, subject: Text(card.name), message: Text(card.name)) {
                tile("Share link", "square.and.arrow.up")
            }
            .accessibilityIdentifier("room-share-link")
        }
        .buttonStyle(.plain)
        .id(card.url)
    }

    private func tile(_ title: LocalizedStringKey, _ icon: String, primary: Bool = false) -> some View {
        VStack(spacing: 7) {
            Image(systemName: icon).font(.title3)
            Text(title).font(.footnote.weight(.semibold)).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity, minHeight: 80)
        .foregroundStyle(primary ? .white : RoomTheme.accent)
        .background(primary ? RoomTheme.primaryButtonTint : RoomTheme.surface, in: .rect(cornerRadius: 19))
    }
}

struct RoomShareAgentView: View {
    let store: RoomStore
    let agent: RoomAgent

    @Environment(\.dismiss) private var dismiss
    @State private var audience = RoomShareAudience.friend
    @State private var friendID: String?
    @State private var email = ""
    @State private var legacyName = ""
    @State private var legacyDescription = ""
    @State private var editedDescription: String?
    @State private var welcome = ""
    @State private var starters = ["", "", ""]
    @State private var entrance: RoomShareEffect?
    @State private var avatarEffect: RoomShareEffect?
    @State private var cue: RoomShareEffect?
    @State private var previewPlayback = 0
    @State private var retryEarlierShare = false
    @State private var shareDuration = ""
    @State private var requireApproval = false
    @State private var share: RoomShare?
    @State private var generating = false
    @State private var problem: String?

    private var selectedFriend: RoomFriend? {
        store.acceptedFriends.first { $0.id == friendID }
    }

    private var target: RoomShareTarget? {
        switch audience {
        case .friend: selectedFriend.map(RoomShareTarget.friend)
        case .email: store.supportsEmailSharing(agent) ? RoomShareTarget.normalizedEmail(email).map(RoomShareTarget.email) : nil
        case .publicLink: .publicLink
        }
    }

    private var pendingDraft: RoomAgentShareDraft? { target.flatMap { store.pendingShareDraft(agent, target: $0) } }
    private var canRetryEarlierShare: Bool { target.map { store.canRetryEarlierShare(agent, target: $0) } ?? false }
    private var retryingEarlierShare: Bool { canRetryEarlierShare && retryEarlierShare }
    private var needsLegacyDraft: Bool {
        retryingEarlierShare || (target.map { store.needsLegacyShareDraft(agent, target: $0) } ?? false)
    }
    private var trimmedName: String {
        (pendingDraft?.name ?? (needsLegacyDraft ? legacyName : agent.name)).trimmingCharacters(in: .whitespacesAndNewlines)
    }
    private var canEditGuide: Bool {
        store.supportsShareOnboarding(agent) && pendingDraft == nil && !needsLegacyDraft
    }

    private var trimmedDescription: String {
        let current = canEditGuide ? editedDescription ?? agent.summary : agent.summary
        return (pendingDraft?.description ?? (needsLegacyDraft ? legacyDescription : current))
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var guide: RoomShareOnboarding? {
        if let pendingDraft { return pendingDraft.onboarding }
        guard canEditGuide else { return nil }
        return RoomShareOnboarding(welcome: welcome, starters: starters,
            motion: .init(entrance: entrance?.rawValue, avatar: avatarEffect?.rawValue, cue: cue?.rawValue))
    }

    private var guideIsValid: Bool {
        let prompts = guide?.starters ?? []
        return welcome.utf16.count <= 200 && starters.allSatisfy { $0.utf16.count <= 160 } &&
            Set(prompts).count == prompts.count
    }

    private var canCreate: Bool {
        !generating && !store.busy && store.canShareAgent(agent) && target != nil &&
            (1...80).contains(trimmedName.utf16.count) && trimmedDescription.utf16.count <= 400 &&
            (!canEditGuide || guideIsValid)
    }

    var body: some View {
        NavigationStack {
            Form {
                if let share {
                    receiptSection(share)
                } else {
                    audienceSection
                    recipientSection
                    detailsSection
                    if canEditGuide { advancedSection }
                    if canEditGuide || guide != nil { guidePreview }
                    if let pendingDraft {
                        Section {
                            LabeledContent("Link expires",
                                value: pendingDraft.duration.flatMap(RoomShareRenewalDuration.init(rawValue:))?.title ?? String(localized: "No deadline"))
                            if audience != .publicLink {
                                LabeledContent("First message",
                                    value: pendingDraft.requireApproval ? String(localized: "Requires approval") : String(localized: "Can start immediately"))
                            }
                        }
                        .listRowBackground(RoomTheme.surface)
                    }
                    if pendingDraft == nil && !retryingEarlierShare && audience != .publicLink && store.supportsShareApproval(agent) {
                        Section {
                            Toggle("Require approval for the first message", isOn: $requireApproval)
                                .listRowBackground(RoomTheme.surface)
                                .accessibilityIdentifier("room-agent-share-require-approval")
                        } footer: {
                            Text("Recipients can accept the invitation before you approve their first message.")
                        }
                        .disabled(generating)
                    }
                    if pendingDraft == nil && !retryingEarlierShare && store.supportsShareExpiration(agent) {
                        Section {
                            Picker("Link expires", selection: $shareDuration) {
                                Text("No deadline").tag("")
                                Text("1 day").tag("1d")
                                Text("7 days").tag("7d")
                                Text("30 days").tag("30d")
                            }
                            .listRowBackground(RoomTheme.surface)
                            .accessibilityIdentifier("room-agent-share-duration")
                        } footer: {
                            Text("After expiration, recipients can still read existing conversations.")
                        }
                        .disabled(generating)
                    }
                    if let problem {
                        Text(problem)
                            .foregroundStyle(.red)
                            .listRowBackground(RoomTheme.surface)
                    }
                    if generating {
                        ProgressView("Creating link")
                            .listRowBackground(RoomTheme.surface)
                    }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .scrollContentBackground(.hidden)
            .background(RoomTheme.page.ignoresSafeArea())
            .navigationTitle("Share Agent")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done", role: .cancel) { dismiss() }
                        .disabled(generating)
                        .accessibilityIdentifier("room-agent-share-done")
                }
                if share == nil {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(action: createLink) {
                            Text(pendingDraft != nil || needsLegacyDraft ? "Retry link" : "Create link")
                        }
                        .disabled(!canCreate)
                        .accessibilityIdentifier("room-create-agent-share")
                    }
                }
            }
        }
        .interactiveDismissDisabled(generating)
    }

    private var audienceSection: some View {
        Section("Who can start a chat") {
            ForEach(RoomShareAudience.allCases, id: \.self) { option in
                Button {
                    audience = option
                    problem = nil
                } label: {
                    HStack(alignment: .top, spacing: 12) {
                        Image(systemName: option.symbol)
                            .foregroundStyle(RoomTheme.accent)
                            .frame(width: 24)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(option.title).font(.headline)
                            Text(option.accessDescription).font(.footnote).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: audience == option ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(audience == option ? RoomTheme.accent : Color.secondary)
                            .accessibilityHidden(true)
                    }
                    .foregroundStyle(.primary)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(.rect)
                    .accessibilityElement(children: .combine)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(audience == option ? .isSelected : [])
                .accessibilityIdentifier("room-agent-share-audience-\(option.rawValue)")
            }
            .listRowBackground(RoomTheme.surface)
        }
        .disabled(generating)
    }

    @ViewBuilder private var recipientSection: some View {
        switch audience {
        case .friend:
            Section("Recipient") {
                if store.acceptedFriends.isEmpty {
                    let hint: LocalizedStringKey = store.supportsEmailSharing(agent)
                        ? "You can share with a verified email before you add friends." : "No accepted friends"
                    Text(hint)
                        .foregroundStyle(.secondary)
                        .listRowBackground(RoomTheme.surface)
                } else {
                    NavigationLink {
                        RoomShareFriendPicker(store: store, friendID: $friendID)
                    } label: {
                        if let selectedFriend {
                            RoomIdentityRow(name: selectedFriend.name, detail: selectedFriend.id, kind: .person, avatar: .init(personID: selectedFriend.id))
                        } else {
                            Label("Choose a friend", systemImage: "person.crop.circle")
                        }
                    }
                    .listRowBackground(RoomTheme.surface)
                    .accessibilityIdentifier("room-agent-share-choose-friend")
                }
            }
            .disabled(generating)
        case .email:
            Section("Recipient") {
                if store.supportsEmailSharing(agent) {
                    TextField("Recipient email address", text: $email)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .listRowBackground(RoomTheme.surface)
                        .accessibilityIdentifier("room-agent-share-email")
                } else {
                    Text("Update the source Mac to share by email.")
                        .foregroundStyle(.secondary)
                        .listRowBackground(RoomTheme.surface)
                }
            }
            .disabled(generating)
        case .publicLink:
            EmptyView()
        }
    }

    private var detailsSection: some View {
        Section {
            if canRetryEarlierShare {
                Toggle("Retry an earlier link", isOn: $retryEarlierShare)
                    .listRowBackground(RoomTheme.surface)
            }
            if needsLegacyDraft {
                TextField("Original Agent name", text: $legacyName)
                    .accessibilityIdentifier("room-share-agent-name")
                    .listRowBackground(RoomTheme.surface)
                TextField("Original description", text: $legacyDescription, axis: .vertical)
                    .accessibilityIdentifier("room-share-agent-description")
                    .listRowBackground(RoomTheme.surface)
            } else {
                Text(trimmedName)
                    .accessibilityIdentifier("room-share-agent-name")
                    .listRowBackground(RoomTheme.surface)
                if canEditGuide {
                    TextField("What this Agent helps with", text: Binding(
                        get: { editedDescription ?? agent.summary }, set: { editedDescription = $0 }), axis: .vertical)
                        .accessibilityIdentifier("room-share-agent-description")
                        .listRowBackground(RoomTheme.surface)
                    TextField("Welcome message", text: $welcome, axis: .vertical)
                        .accessibilityIdentifier("room-share-agent-welcome")
                        .listRowBackground(RoomTheme.surface)
                    ForEach(starters.indices, id: \.self) { index in
                        TextField("Starter question \(index + 1)", text: $starters[index])
                            .accessibilityIdentifier("room-share-agent-starter-\(index)")
                            .listRowBackground(RoomTheme.surface)
                    }
                    if !guideIsValid || trimmedDescription.utf16.count > 400 {
                        Text("Use distinct questions. Limits: 400 for the description, 200 for the welcome, and 160 per question.")
                            .font(.footnote).foregroundStyle(.red)
                    }
                } else if !trimmedDescription.isEmpty {
                    Text(trimmedDescription)
                        .accessibilityIdentifier("room-share-agent-description")
                        .listRowBackground(RoomTheme.surface)
                }
            }
        } header: {
            Text(canEditGuide ? "Basic settings" : "Card details")
        } footer: {
            if needsLegacyDraft {
                Text("Enter the original card details to retry the unconfirmed link.")
            } else if pendingDraft != nil {
                Text("Retrying the previous link with its saved card details.")
            } else if canEditGuide {
                if audience == .publicLink {
                    Text("Anyone with the link can see the description, welcome message, and starter questions.")
                } else {
                    Text("Anyone with the link can see the description. Only invited recipients see the welcome message and starter questions.")
                }
            } else {
                Text("Anyone with the link can see the Agent name, description, and your display name.")
            }
        }
        .disabled(generating)
    }

    private var advancedSection: some View {
        Section {
            DisclosureGroup("Advanced animations") {
                effectPicker("Card entrance", selection: $entrance, effects: [.fade, .rise])
                    .accessibilityIdentifier("room-share-motion-entrance")
                effectPicker("Avatar motion", selection: $avatarEffect, effects: [.float, .pulse])
                    .accessibilityIdentifier("room-share-motion-avatar")
                effectPicker("Start button", selection: $cue, effects: [.glow])
                    .accessibilityIdentifier("room-share-motion-cue")
            }
            .accessibilityIdentifier("room-share-advanced")
            .listRowBackground(RoomTheme.surface)
        }
        .disabled(generating)
    }

    private func effectPicker(_ title: LocalizedStringKey, selection: Binding<RoomShareEffect?>,
                              effects: [RoomShareEffect]) -> some View {
        Picker(title, selection: selection) {
            Text("Off").tag(nil as RoomShareEffect?)
            ForEach(effects) { effect in
                Text(effect.label).tag(Optional(effect))
            }
        }
    }

    private var guidePreview: some View {
        Section {
            DisclosureGroup("Recipient preview") {
                VStack(alignment: .leading, spacing: 12) {
                    RoomAgentCardIdentityView(name: trimmedName, description: trimmedDescription,
                                              profile: nil, size: 52, avatar: store.agentAvatar(agent.id),
                                              store: store, shareAvatarEffect: guide?.motion?.avatar)
                        .modifier(RoomIdentitySurface())
                        .frame(maxWidth: .infinity)
                    if let guide { RoomShareGuideContent(guide: guide) }
                    Label("Open conversation", systemImage: "bubble.left")
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .foregroundStyle(RoomTheme.accent)
                        .modifier(RoomShareMotionEffect(value: guide?.motion?.cue))
                }
                .modifier(RoomShareMotionEffect(value: guide?.motion?.entrance))
                .id(previewPlayback)
                if guide?.motion != nil {
                    Button("Replay animations") { previewPlayback += 1 }
                        .accessibilityIdentifier("room-share-replay")
                }
            }
            .accessibilityIdentifier("room-share-preview")
            .listRowBackground(RoomTheme.surface)
        }
    }

    private func receiptSection(_ share: RoomShare) -> some View {
        Section {
            RoomShareAccessRow(share: share, friends: store.friends)
                .accessibilityIdentifier("room-agent-share-receipt-\(share.audience ?? "")")
                .listRowBackground(RoomTheme.surface)
            if !share.isExpired {
                RoomLinkShareActions(url: share.url, name: share.name ?? trimmedName,
                                     shareIdentifier: "room-agent-share-link")
                    .id(share.id)
            }
        } header: {
            Text("Link created")
        } footer: {
            if let audience = share.resolvedAudience {
                Text(audience.accessDescription)
            }
        }
    }

    private func createLink() {
        guard canCreate, let target else { return }
        let displayName = trimmedName
        let displayDescription = trimmedDescription
        let retryEarlier = retryingEarlierShare
        let duration = pendingDraft == nil && !retryEarlier ? (shareDuration.isEmpty ? nil : shareDuration) : pendingDraft?.duration
        let approval = pendingDraft?.requireApproval ?? (!retryEarlier && audience != .publicLink && requireApproval)
        let onboarding = guide
        generating = true
        problem = nil
        Task {
            share = await store.shareAgent(agent, target: target, name: displayName, description: displayDescription,
                shareDuration: duration, requireApproval: approval, onboarding: onboarding, retryEarlierShare: retryEarlier) {
                problem = $0
            }
            generating = false
        }
    }
}

private struct RoomShareFriendPicker: View {
    let store: RoomStore
    @Binding var friendID: String?
    var sendCard: ((RoomFriend) -> Void)? = nil
    @State private var confirmRecipient: RoomFriend?

    @Environment(\.dismiss) private var dismiss
    @State private var search = ""

    private var results: [RoomFriend] {
        guard !search.isEmpty else { return store.acceptedFriends }
        return store.acceptedFriends.filter { $0.name.localizedStandardContains(search) || $0.id.localizedStandardContains(search) }
    }

    var body: some View {
        List {
            if results.isEmpty {
                if search.isEmpty {
                    Text("No accepted friends")
                        .foregroundStyle(.secondary)
                } else {
                    ContentUnavailableView.search(text: search)
                        .listRowBackground(Color.clear)
                }
            }
            ForEach(results) { friend in
                Button {
                    if sendCard != nil { confirmRecipient = friend }
                    else {
                        friendID = friend.id
                        dismiss()
                    }
                } label: {
                    HStack {
                        RoomIdentityRow(name: friend.name, detail: friend.id, kind: .person, avatar: .init(personID: friend.id))
                        if friendID == friend.id {
                            Image(systemName: "checkmark")
                                .foregroundStyle(RoomTheme.accent)
                                .accessibilityHidden(true)
                        }
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(friendID == friend.id ? .isSelected : [])
                .accessibilityIdentifier("room-agent-share-friend-\(friend.id)")
                .listRowBackground(RoomTheme.surface)
            }
        }
        .roomList()
        .navigationTitle("Choose a friend")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $search, prompt: "Search friends")
        .alert("Send Agent card?", isPresented: Binding(get: { confirmRecipient != nil }, set: { if !$0 { confirmRecipient = nil } }),
               presenting: confirmRecipient) { friend in
            Button("Send") { sendCard?(friend) }.accessibilityIdentifier("room-agent-card-send")
            Button("Cancel", role: .cancel) {}
        } message: { friend in
            Text("\(friend.name) · \(friend.id)")
        }
    }
}

private struct RoomShareAccessRow: View {
    let share: RoomShare
    let friends: [RoomFriend]

    private var recipient: String? {
        if let label = share.management?.recipientName ?? share.management?.recipientHint { return label }
        guard let recipient = share.recipient else { return nil }
        switch share.resolvedAudience {
        case .friend:
            guard let friend = friends.first(where: { $0.id == recipient }) else { return recipient }
            return "\(friend.name) · \(recipient)"
        case .email:
            return recipient
        case .publicLink, nil:
            return nil
        }
    }

    private var shareStatus: LocalizedStringKey? {
        switch share.management?.status {
        case "awaiting_recipient": "Invitation unclaimed"
        case "accepted": "Invitation claimed"
        case "awaiting_approval": "Awaiting first message approval"
        case "authorized": "Conversation access granted"
        case "denied": "Conversation access refused"
        case "declined": "Invitation declined"
        case "access_expired": "Conversation access expired"
        case "link_expired": "Sharing link expired"
        case "revoked": "Sharing link revoked"
        case "public_link": "Link ready to share"
        case "relationship_ended": "Friendship ended"
        case "recipient_unavailable": "Recipient no longer has access"
        default: nil
        }
    }

    var body: some View {
        let audience = share.resolvedAudience
        Label {
            VStack(alignment: .leading, spacing: 4) {
                if let name = share.name, !name.isEmpty {
                    Text(name).font(.headline)
                }
                Text(audience?.title ?? "Share audience unavailable")
                    .font(share.name == nil ? .headline : .subheadline)
                if let recipient {
                    Text(recipient)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                } else if audience == nil {
                    Text("Check access on the source Mac.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                if share.requiresApproval == true {
                    Text("First message requires owner approval")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                if let shareStatus {
                    Text(shareStatus)
                        .font(.footnote.weight(.medium))
                        .accessibilityIdentifier("room-agent-share-management-status")
                }
                if let acceptedAt = share.management?.acceptedAt {
                    Text("Claimed \(acceptedAt.formatted(date: .abbreviated, time: .shortened))")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                if let authorizedUntil = share.management?.authorizedUntil {
                    Text("Chat access until \(authorizedUntil.formatted(date: .abbreviated, time: .shortened))")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                if let count = share.management?.pendingRequests {
                    Text("Visitor requests waiting: \(count)")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                if let expiresAt = share.expiresAt {
                    let date = expiresAt.formatted(date: .abbreviated, time: .shortened)
                    Text(share.isExpired ? String(localized: "Link expired on \(date)") : String(localized: "Link expires on \(date)"))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .accessibilityIdentifier("room-agent-share-expiration")
                }
            }
        } icon: {
            Image(systemName: audience?.symbol ?? "questionmark.circle")
                .foregroundStyle(RoomTheme.accent)
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct RoomManageSharesView: View {
    let store: RoomStore
    let agent: RoomAgent

    private enum Review {
        case revoke(RoomShare)
        case renew(RoomShare)

        var title: LocalizedStringKey {
            switch self {
            case .revoke: "Revoke this share?"
            case .renew: "Extend this link?"
            }
        }
    }

    @Environment(\.dismiss) private var dismiss
    @State private var shares: [RoomShare]?
    @State private var sharesVerified = false
    @State private var review: Review?
    @State private var changing = false
    @State private var loading = false
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            List {
                if let problem {
                    Text(problem)
                        .foregroundStyle(.red)
                        .listRowBackground(RoomTheme.surface)
                    if shares == nil {
                        Button("Try again") { Task { await reload() } }
                            .listRowBackground(RoomTheme.surface)
                    }
                }
                if let shares {
                    if shares.isEmpty {
                        RoomEmptyView(title: "No active shares", symbol: "link", detail: "Links you create for this Agent appear here.")
                            .listRowBackground(Color.clear)
                    } else {
                        ForEach(shares) { share in
                            VStack(alignment: .leading, spacing: 8) {
                                RoomShareAccessRow(share: share, friends: store.friends)
                                    .accessibilityIdentifier("room-agent-share-active-\(share.resolvedAudience?.rawValue ?? "unknown")-\(share.id)")
                                if sharesVerified, share.resolvedAudience != nil && !share.isExpired {
                                    RoomLinkShareActions(url: share.url, name: share.name ?? agent.name)
                                        .id(share.id)
                                }
                                if store.hasPendingShareRenewal(share, agent: agent) {
                                    Button { renew(share) } label: {
                                        Label("Retry link extension", systemImage: "arrow.clockwise").frame(minHeight: 44)
                                    }
                                    .disabled(changing || loading)
                                    .accessibilityIdentifier("room-retry-share-renew-\(share.id)")
                                } else if sharesVerified, share.renewable == true, share.expiresAt != nil {
                                    Button { review = .renew(share) } label: {
                                        Label("Extend link", systemImage: "calendar.badge.plus").frame(minHeight: 44)
                                    }
                                    .disabled(changing || loading)
                                    .accessibilityIdentifier("room-renew-share-\(share.id)")
                                }
                                if sharesVerified {
                                    Button("Revoke", role: .destructive) { review = .revoke(share) }
                                        .disabled(changing || loading)
                                        .accessibilityIdentifier("room-revoke-share-\(share.id)")
                                }
                            }
                            .buttonStyle(.borderless)
                            .listRowBackground(RoomTheme.surface)
                        }
                    }
                } else if problem == nil {
                    RoomLoadingView(title: "Loading shares")
                        .listRowBackground(Color.clear)
                }
            }
            .roomList()
            .navigationTitle("Sharing")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done", role: .cancel) { dismiss() }
                        .disabled(changing)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        Task { await reload() }
                    } label: {
                        Label("Refresh shares", systemImage: "arrow.clockwise")
                    }
                    .disabled(loading || changing)
                    .accessibilityIdentifier("room-refresh-agent-shares")
                }
            }
            .task {
                await reload()
                while store.ownedShareStatusesRevision != nil && !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(30)) } catch { return }
                    await reload()
                }
            }
            .refreshable { await reload() }
            .onChange(of: store.ownedShareStatusesRevision) { _, _ in
                Task { await reload() }
            }
            .onChange(of: store.accountSessionID) { _, _ in
                shares = nil
                sharesVerified = false
                review = nil
                dismiss()
            }
            .confirmationDialog(review?.title ?? "Sharing", isPresented: Binding(
                get: { review != nil },
                set: { if !$0 { review = nil } }
            ), titleVisibility: .visible, presenting: review) { selection in
                switch selection {
                case .revoke(let share):
                    Button("Revoke", role: .destructive) { revoke(share) }
                        .accessibilityIdentifier("room-confirm-share-revoke")
                case .renew(let share):
                    if let expiresAt = share.expiresAt {
                        ForEach(RoomShareRenewalDuration.allCases, id: \.rawValue) { duration in
                            let end = expiresAt.addingTimeInterval(Double(duration.days) * 86_400)
                            let date = end.formatted(date: .abbreviated, time: .shortened)
                            Button("\(duration.title) · \(date)") { renew(share, duration: duration) }
                                .accessibilityIdentifier("room-confirm-share-renew-\(duration.rawValue)")
                        }
                    }
                }
                Button("Cancel", role: .cancel) {}
            } message: { selection in
                switch selection {
                case .revoke:
                    Text("The link stops granting access to this Agent.")
                case .renew:
                    Text("The extension starts at the current deadline. Conversation grants follow their own deadlines.")
                }
            }
        }
        .interactiveDismissDisabled(changing)
    }

    private func reload() async {
        guard !loading, !changing, !Task.isCancelled else { return }
        let session = store.accountSessionID
        loading = true
        defer { loading = false }
        problem = nil
        let current = await store.listShares(agent, reportError: { error in
            if store.accountSessionID == session && !Task.isCancelled { problem = error }
        })
        guard store.accountSessionID == session, !Task.isCancelled else { return }
        sharesVerified = current != nil
        if let current {
            shares = current
        } else {
            let pending = shares?.filter { store.hasPendingShareRenewal($0, agent: agent) } ?? []
            shares = pending.isEmpty ? nil : pending
            review = nil
        }
    }

    private func revoke(_ share: RoomShare) {
        guard !loading, !changing else { return }
        changing = true
        problem = nil
        Task {
            if await store.revokeShare(share, agent: agent, reportError: { problem = $0 }) {
                shares?.removeAll { $0.id == share.id }
            }
            changing = false
        }
    }

    private func renew(_ share: RoomShare, duration: RoomShareRenewalDuration? = nil) {
        guard !loading, !changing else { return }
        let session = store.accountSessionID
        changing = true
        problem = nil
        Task {
            let updated = await store.renewShare(share, agent: agent, duration: duration, reportError: { error in
                if store.accountSessionID == session { problem = error }
            })
            changing = false
            guard store.accountSessionID == session else { return }
            let renewalFailure = updated ? nil : problem
            await reload()
            if problem == nil { problem = renewalFailure }
        }
    }
}

struct RoomInfoRow: View {
    let label: LocalizedStringKey
    let value: String

    var body: some View {
        LabeledContent {
            Text(value)
                .multilineTextAlignment(.trailing)
                .foregroundStyle(.secondary)
        } label: {
            Text(label)
        }
        .padding(14)
    }
}

@MainActor struct RoomSafetyOptions {
    let canBlock: Bool
    let perform: (Bool) -> Void

    @ViewBuilder var buttons: some View {
        Button("Report message", systemImage: "flag") { perform(false) }
            .accessibilityIdentifier("room-message-report")
        if canBlock {
            Button("Block sender", systemImage: "hand.raised", role: .destructive) { perform(true) }
                .accessibilityIdentifier("room-message-block")
        }
    }
}

struct RoomSafetyAction: Identifiable {
    let id = UUID()
    let block: Bool
    let encrypted: Bool
    let perform: @MainActor () async throws -> Void
}

struct RoomSafetyDialog: ViewModifier {
    @Binding var action: RoomSafetyAction?
    @State private var result: LocalizedStringKey?

    func body(content: Content) -> some View {
        content.alert(action?.block == true ? "Block sender?" : "Report message?", isPresented: Binding(
            get: { action != nil }, set: { if !$0 { action = nil } }), presenting: action) { request in
            Button(request.block ? "Block" : "Report", role: .destructive) {
                Task {
                    do {
                        try await request.perform()
                        result = request.block ? "Sender blocked" : "Report submitted"
                    } catch is CancellationError {} catch { result = "Couldn’t complete the request. Try again." }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: { request in
            if request.encrypted {
                if request.block { Text("Hide this sender’s messages on your Matrix account.") }
                else { Text("Send the event ID to your Matrix server for review. Decrypted text stays on your device.") }
            } else if request.block {
                Text("Remove this contact, stop new requests and hide their group messages.")
            } else {
                Text("Pile In will review this message within 24 hours. Reports are private.")
            }
        }
        .alert(Text(result ?? ""), isPresented: Binding(get: { result != nil }, set: { if !$0 { result = nil } })) {
            Button("OK", role: .cancel) {}
        }
    }
}
