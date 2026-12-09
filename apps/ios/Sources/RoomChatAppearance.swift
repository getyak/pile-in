import SwiftUI
import UIKit

/// Shared geometry for every chat bubble. The corner rules follow the grouping behaviour of
/// modern messenger bubbles: a run of messages from one sender keeps the large radius on the
/// far side and a small radius where the next bubble of the same run touches it, and only the
/// last bubble of a run carries the tail.
enum RoomBubbleMetrics {
    static let mainRadius: CGFloat = 17
    static let groupedRadius: CGFloat = 8
    static let tailWidth: CGFloat = 8
    static let tailHeight: CGFloat = 14
    static let textInset: CGFloat = 12
    static let verticalInset: CGFloat = 8
    static let avatarSize: CGFloat = 34
    static let avatarSpacing: CGFloat = 4
}

/// Where a bubble sits inside a run of messages from the same sender.
struct RoomBubbleGrouping: Equatable {
    var hasPrevious: Bool
    var hasNext: Bool

    static let single = RoomBubbleGrouping(hasPrevious: false, hasNext: false)

    var showsTail: Bool { !hasNext }
}

enum RoomBubbleTail: Equatable {
    case none, leading, trailing
}

/// Rounded bubble with an optional tail. The tail always lives inside the shape's rect: the
/// body is inset by `RoomBubbleMetrics.tailWidth` on the tail side, which keeps grouped
/// bubbles the same width whether or not they draw the tail.
struct RoomBubbleShape: Shape {
    /// Side the tail belongs to. The column is reserved even when no tail is drawn, so every
    /// bubble of a run lines up.
    var side: RoomBubbleTail
    var drawsTail: Bool
    var topTailSide: CGFloat
    var topFarSide: CGFloat
    var bottomTailSide: CGFloat
    var bottomFarSide: CGFloat

    init(isMine: Bool, grouping: RoomBubbleGrouping) {
        side = isMine ? .trailing : .leading
        drawsTail = grouping.showsTail
        topTailSide = grouping.hasPrevious ? RoomBubbleMetrics.groupedRadius : RoomBubbleMetrics.mainRadius
        bottomTailSide = grouping.hasNext ? RoomBubbleMetrics.groupedRadius : RoomBubbleMetrics.mainRadius
        topFarSide = RoomBubbleMetrics.mainRadius
        bottomFarSide = RoomBubbleMetrics.mainRadius
    }

    func path(in rect: CGRect) -> Path {
        let inset = RoomBubbleMetrics.tailWidth
        let body: CGRect
        switch side {
        case .none: body = rect
        case .leading: body = CGRect(x: rect.minX + inset, y: rect.minY, width: rect.width - inset, height: rect.height)
        case .trailing: body = CGRect(x: rect.minX, y: rect.minY, width: rect.width - inset, height: rect.height)
        }
        let topLeading = side == .leading ? topTailSide : topFarSide
        let topTrailing = side == .trailing ? topTailSide : topFarSide
        let bottomLeading = side == .leading ? bottomTailSide : bottomFarSide
        let bottomTrailing = side == .trailing ? bottomTailSide : bottomFarSide
        var path = UnevenRoundedRectangle(
            topLeadingRadius: topLeading,
            bottomLeadingRadius: bottomLeading,
            bottomTrailingRadius: bottomTrailing,
            topTrailingRadius: topTrailing
        ).path(in: body)
        guard drawsTail else { return path }
        path.addPath(tailPath(in: body))
        return path
    }

    /// Both branches wind clockwise so a single fill covers body and tail without a hole.
    private func tailPath(in body: CGRect) -> Path {
        var path = Path()
        let width = RoomBubbleMetrics.tailWidth
        let height = min(RoomBubbleMetrics.tailHeight, body.height / 2)
        switch side {
        case .trailing:
            let top = CGPoint(x: body.maxX - 1, y: body.maxY - height)
            let tip = CGPoint(x: body.maxX + width, y: body.maxY)
            let base = CGPoint(x: body.maxX - width * 0.6, y: body.maxY)
            path.move(to: top)
            path.addQuadCurve(to: tip, control: CGPoint(x: body.maxX - 1, y: body.maxY - 2))
            path.addLine(to: base)
            path.closeSubpath()
        case .leading:
            let top = CGPoint(x: body.minX + 1, y: body.maxY - height)
            let tip = CGPoint(x: body.minX - width, y: body.maxY)
            let base = CGPoint(x: body.minX + width * 0.6, y: body.maxY)
            path.move(to: top)
            path.addLine(to: base)
            path.addLine(to: tip)
            path.addQuadCurve(to: top, control: CGPoint(x: body.minX + 1, y: body.maxY - 2))
            path.closeSubpath()
        case .none:
            break
        }
        return path
    }
}


extension View {
    /// Chat bubble background. `grouping` describes the run of messages from one sender.
    func roomMessageBubble(isMine: Bool, grouping: RoomBubbleGrouping = .single) -> some View {
        let tailInset = RoomBubbleMetrics.tailWidth
        return padding(.leading, RoomBubbleMetrics.textInset + (isMine ? 0 : tailInset))
            .padding(.trailing, RoomBubbleMetrics.textInset + (isMine ? tailInset : 0))
            .padding(.vertical, RoomBubbleMetrics.verticalInset)
            .background {
                RoomBubbleShape(isMine: isMine, grouping: grouping)
                    .fill(isMine ? RoomTheme.outgoing : RoomTheme.incomingBubble)
            }
    }
}

/// Soft vertical wash behind a conversation, lighter than the page around it.
struct RoomChatBackground: View {
    var body: some View {
        LinearGradient(
            colors: [RoomTheme.chatBackground, RoomTheme.page],
            startPoint: .top,
            endPoint: .bottom
        )
        .ignoresSafeArea()
    }
}

/// Centered day separator shown when the timeline crosses into another calendar day.
struct RoomChatDateHeader: View {
    let date: Date

    @Environment(\.calendar) private var calendar

    var body: some View {
        // Plain centred text, not another capsule: the time divider right below already has one.
        Text(title)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(RoomTheme.secondaryText)
            .frame(maxWidth: .infinity)
            .padding(.top, 6)
            .padding(.bottom, 2)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier("room-chat-date-header")
    }

    private var title: String {
        if calendar.isDateInToday(date) { return String(localized: "Today") }
        if calendar.isDateInYesterday(date) { return String(localized: "Yesterday") }
        return date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
    }
}

/// Three dots that swell in sequence while the other side is writing.
struct RoomTypingIndicator: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let period: Double = 0.7
    private static let minDiameter: CGFloat = 5.5
    private static let maxDiameter: CGFloat = 8.5

    var body: some View {
        Group {
            if reduceMotion {
                dots(progress: 0.5)
            } else {
                TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { timeline in
                    let progress = timeline.date.timeIntervalSinceReferenceDate
                        / Self.period
                    dots(progress: progress)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("Typing"))
    }

    private func dots(progress: Double) -> some View {
        HStack(spacing: 5.5) {
            ForEach(0..<3, id: \.self) { index in
                let value = Self.amplitude(progress: progress + Double(index) * 0.2)
                Circle()
                    .fill(RoomTheme.accent.opacity(0.55 + 0.45 * value))
                    .frame(width: Self.minDiameter + (Self.maxDiameter - Self.minDiameter) * value,
                           height: Self.minDiameter + (Self.maxDiameter - Self.minDiameter) * value)
            }
        }
        .frame(height: Self.maxDiameter)
    }

    /// 0…1 swell curve: rise for the first 40% of the period, fall for the next 40%, rest.
    private static func amplitude(progress: Double) -> Double {
        let value = progress - floor(progress)
        if value < 0.4 { return value / 0.4 }
        if value < 0.8 { return 1 - (value - 0.4) / 0.4 }
        return 0
    }
}

/// Swipe a message to the right to reply, with an arrow that arms past the threshold.
private struct RoomMessageReplySwipe: ViewModifier {
    let isEnabled: Bool
    let onReply: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var offset: CGFloat = 0
    @State private var armed = false

    private static let threshold: CGFloat = 64
    private static let limit: CGFloat = 92

    func body(content: Content) -> some View {
        let decorated = content
            .offset(x: offset)
            .overlay(alignment: .leading) {
                if offset > 1 {
                    Image(systemName: "arrowshape.turn.up.left.fill")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(armed ? RoomTheme.accent : Color.secondary)
                        .scaleEffect(armed ? 1.15 : 0.85)
                        .opacity(min(1, offset / 24))
                        .frame(width: 44, height: 44)
                        .offset(x: -offset + min(offset, 30) - 30)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
        return Group {
            if isEnabled {
                decorated.gesture(RoomMessageReplyPan(
                    onChange: { translation in
                        let damped = translation <= 0 ? 0 : min(Self.limit, translation * 0.75)
                        offset = damped
                        let nowArmed = damped >= Self.threshold * 0.75
                        if nowArmed != armed {
                            armed = nowArmed
                            if nowArmed { RoomHaptics.impact(.light) }
                        }
                    },
                    onEnd: { committed in
                        let shouldReply = committed && armed
                        withAnimation(reduceMotion ? nil : .spring(duration: 0.32, bounce: 0.2)) {
                            offset = 0
                            armed = false
                        }
                        if shouldReply {
                            RoomHaptics.impact(.medium)
                            onReply()
                        }
                    }
                ))
            } else {
                decorated
            }
        }
    }
}

private struct RoomMessageReplyPan: UIGestureRecognizerRepresentable {
    let onChange: (CGFloat) -> Void
    let onEnd: (Bool) -> Void

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        pan.maximumNumberOfTouches = 1
        // A horizontal drag that really is a reply swipe must not also fire the control it started
        // on, so the recognizer cancels the bubble's touches once it recognizes. This is UIKit's
        // default; the swipe used to opt out of it, which left links, attachments and inline
        // approval buttons tracking a drag that had already become a reply.
        pan.cancelsTouchesInView = true
        return pan
    }

    func handleUIGestureRecognizerAction(_ recognizer: UIPanGestureRecognizer, context: Context) {
        switch recognizer.state {
        case .began, .changed:
            onChange(recognizer.translation(in: recognizer.view).x)
        case .ended:
            onEnd(true)
        case .cancelled, .failed:
            onEnd(false)
        default:
            break
        }
    }

    @MainActor
    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            guard let pan = gestureRecognizer as? UIPanGestureRecognizer else { return false }
            let velocity = pan.velocity(in: pan.view)
            guard velocity.x > abs(velocity.y) * 1.5 else { return false }
            // A horizontally scrollable view inside the bubble owns the drag: a code block or a
            // wide table must scroll sideways instead of arming a reply. The walk stops at the
            // view the gesture is attached to, so the timeline's own scroll view is never
            // considered even if its content ever gets wider than the screen.
            guard let view = pan.view else { return true }
            var candidate: UIView? = view.hitTest(pan.location(in: view), with: nil)
            while let current = candidate {
                if let scroll = current as? UIScrollView, scroll.contentSize.width > scroll.bounds.width + 1 {
                    return false
                }
                if current === view { break }
                candidate = current.superview
            }
            return true
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                               shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
            other.view is UIScrollView && other is UIPanGestureRecognizer
        }
    }
}

extension View {
    func roomMessageReplySwipe(isEnabled: Bool, onReply: @escaping () -> Void) -> some View {
        modifier(RoomMessageReplySwipe(isEnabled: isEnabled, onReply: onReply))
    }
}

/// Small status chip for an Agent run phase, readable without opening the Live Activity.
struct RoomRunPhaseChip: View {
    let phase: AgentRunPhase
    var isStale: Bool = false

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let presentation = AgentRunActivityPresentation(phase: phase, isStale: isStale)
        HStack(spacing: 5) {
            Image(systemName: presentation.symbol)
                .symbolEffect(.variableColor.iterative, isActive: !reduceMotion && phase == .running)
            Text(presentation.title)
        }
        .font(.caption.weight(.medium))
        .foregroundStyle(phase.roomTint)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(phase.roomTint.opacity(0.14), in: .capsule)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("room-run-phase-chip")
    }
}

extension AgentRunPhase {
    /// Chat-side tone for a run phase: same grouping as the Live Activity (blocked and failed
    /// share one tone, waiting for input has its own). The Live Activity draws its own widget
    /// palette, so the hues differ; only the meaning is shared.
    var roomTint: Color {
        switch self {
        case .running, .verifying: RoomTheme.accent
        case .waitingForInput: RoomTheme.attention
        case .blocked, .failed: RoomTheme.danger
        case .completed: RoomTheme.online
        default: RoomTheme.secondaryText
        }
    }
}

/// In-chat card for a request that still needs a decision. The decision itself stays in
/// `RoomApprovalView`, which re-reads the request from its source before submitting.
struct RoomChatApprovalCard: View {
    let approval: RoomApproval

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                RoomAvatar(name: approval.source, kind: .inbox, size: 36)
                VStack(alignment: .leading, spacing: 2) {
                    Text(approval.displayTitle)
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    Text(approval.source)
                        .font(.caption)
                        .foregroundStyle(RoomTheme.secondaryText)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                Text(approval.roomStateTitle)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(RoomTheme.attention)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(RoomTheme.attention.opacity(0.14), in: .capsule)
            }
            if !approval.summary.isEmpty {
                Text(approval.summary)
                    .font(.footnote)
                    .foregroundStyle(RoomTheme.secondaryText)
                    .lineLimit(3)
                    .multilineTextAlignment(.leading)
            }
            HStack(spacing: 6) {
                Image(systemName: "checkmark.shield")
                Text("Review request")
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(RoomTheme.accent)
            .frame(minHeight: 30)
        }
        .padding(14)
        .background(RoomTheme.surface, in: .rect(cornerRadius: 20))
        .overlay {
            RoundedRectangle(cornerRadius: 20)
                .strokeBorder(RoomTheme.attention.opacity(0.35), lineWidth: 1)
                .allowsHitTesting(false)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Inline decision for a request that is still waiting in the chat timeline. The full review
/// stays one tap away on the card above; these controls cover the same choices the detail page
/// offers and go through the same consent check, confirmation step and haptics as
/// `RoomApprovalView`.
struct RoomChatApprovalInlineDecision: View {
    let approval: RoomApproval
    let store: RoomStore

    @Environment(\.dynamicTypeSize) private var dynamicType
    @State private var consent: RoomApprovalConsent?
    @State private var submission: RoomApprovalConsent?
    @State private var showsChangedNotice = false

    /// Nothing can be decided from the timeline when the request itself is not submittable.
    private var canDecide: Bool {
        approval.isRoomPending && !approval.originalAppOnly && approval.sourceConsent != .unavailable
    }

    /// Up to three choices become buttons; the rest move into a menu. The last choice always
    /// stays a button: sources append the refusal last (`apps/personal/server/decisions.mjs`
    /// pushes `reject` after up to eight allow options), so a truncated row must never leave
    /// the reader with allow-only buttons.
    private var buttonChoices: [RoomApprovalChoice] {
        guard approval.choices.count > 3, let last = approval.choices.last else { return approval.choices }
        return Array(approval.choices.prefix(2)) + [last]
    }

    private var menuChoices: [RoomApprovalChoice] {
        guard approval.choices.count > 3 else { return [] }
        let shown = Set(buttonChoices.map(\.id))
        return approval.choices.filter { !shown.contains($0.id) }
    }

    @ViewBuilder
    var body: some View {
        if canDecide, !approval.choices.isEmpty {
            let layout = dynamicType.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
            VStack(alignment: .leading, spacing: 8) {
                layout {
                    ForEach(buttonChoices) { choice in
                        Button(role: role(for: choice)) { review(choice) } label: {
                            Text(approval.displayTitle(for: choice))
                                .font(.subheadline.weight(.semibold))
                                .multilineTextAlignment(.center)
                                .lineLimit(3)
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.bordered)
                        .disabled(submission != nil)
                        .accessibilityIdentifier("room-chat-approval-choice-\(choice.id)")
                    }
                }
                // The overflow menu gets its own row: four controls in one row on a 393pt
                // screen leave the labels wrapped into three or four lines each.
                if !menuChoices.isEmpty {
                    Menu {
                        ForEach(menuChoices) { choice in
                            Button(approval.displayTitle(for: choice), role: role(for: choice)) { review(choice) }
                                .accessibilityIdentifier("room-chat-approval-choice-\(choice.id)")
                        }
                    } label: {
                        Label("More choices", systemImage: "ellipsis")
                            .font(.subheadline.weight(.semibold))
                            .frame(minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                    .disabled(submission != nil)
                    .accessibilityIdentifier("room-chat-approval-more")
                }
                if showsChangedNotice {
                    Label("This request changed. Review the latest details before deciding.", systemImage: "arrow.clockwise")
                        .font(.footnote)
                        .foregroundStyle(RoomTheme.attention)
                        .accessibilityIdentifier("room-approval-changed")
                }
            }
            .confirmationDialog("Confirm your decision", isPresented: Binding(
                get: { consent != nil },
                set: { if !$0 { consent = nil } }
            ), titleVisibility: .visible, presenting: consent) { reviewed in
                Button(reviewed.approval.displayTitle(for: reviewed.choice), role: role(for: reviewed.choice)) {
                    submit(reviewed)
                }
                .disabled(!store.isCurrentApprovalConsent(reviewed))
                .accessibilityIdentifier("room-chat-approval-confirm")
                Button("Cancel", role: .cancel) {}
            } message: { reviewed in
                Text(verbatim: [reviewed.approval.displayTitle, reviewed.approval.source]
                    .filter { !$0.isEmpty }.joined(separator: "\n"))
            }
            .task(id: submission?.id) {
                guard let reviewed = submission else { return }
                // A session switch while the dialog was open must not read as a failed decision.
                guard store.accountSessionID == reviewed.sessionID else {
                    submission = nil
                    announceChange()
                    return
                }
                RoomHaptics.impact(.light)
                let result = await store.decide(reviewed)
                guard !Task.isCancelled, submission?.id == reviewed.id else { return }
                switch result {
                case .recorded:
                    RoomHaptics.notify(.success)
                    showsChangedNotice = false
                case .changed:
                    RoomHaptics.notify(.warning)
                    announceChange()
                case .failed: RoomHaptics.notify(.error)
                }
                submission = nil
            }
        }
    }

    /// Refusals are the destructive choice. Sources name them `deny` (guest cards) or `reject`
    /// (tool decisions); anything else stays a normal button.
    private func role(for choice: RoomApprovalChoice) -> ButtonRole? {
        ["deny", "reject"].contains(choice.id) ? .destructive : nil
    }

    private func review(_ choice: RoomApprovalChoice) {
        guard let reviewed = store.approvalConsent(for: approval, choice: choice) else {
            announceChange()
            return
        }
        showsChangedNotice = false
        consent = reviewed
    }

    private func submit(_ reviewed: RoomApprovalConsent) {
        guard submission == nil else { return }
        guard store.isCurrentApprovalConsent(reviewed) else { announceChange(); return }
        consent = nil
        submission = reviewed
    }

    /// Shown on screen as well as announced: a button that does nothing looks broken to anyone
    /// who is not using VoiceOver.
    private func announceChange() {
        showsChangedNotice = true
        AccessibilityNotification.Announcement(String(localized: "This request changed. Review the latest details before deciding.")).post()
    }
}

/// Blinking caret shown while an Agent reply is still growing on this device.
struct RoomStreamingCaret: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Group {
            if reduceMotion {
                caret
            } else {
                TimelineView(.animation(minimumInterval: 1.0 / 20.0)) { timeline in
                    let phase = timeline.date.timeIntervalSinceReferenceDate
                        .truncatingRemainder(dividingBy: 1.0)
                    caret.opacity(phase < 0.55 ? 1 : 0.15)
                }
            }
        }
        .accessibilityHidden(true)
    }

    private var caret: some View {
        RoundedRectangle(cornerRadius: 1.5)
            .fill(RoomTheme.accent)
            .frame(width: 3, height: 16)
    }
}

@MainActor
enum RoomHaptics {
    static func impact(_ style: UIImpactFeedbackGenerator.FeedbackStyle = .light) {
        UIImpactFeedbackGenerator(style: style).impactOccurred()
    }

    static func notify(_ type: UINotificationFeedbackGenerator.FeedbackType) {
        UINotificationFeedbackGenerator().notificationOccurred(type)
    }

    static func selection() {
        UISelectionFeedbackGenerator().selectionChanged()
    }
}
