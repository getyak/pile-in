import SwiftUI

/// The keyboard and the navigation bar can temporarily reduce the timeline's
/// height to zero. Restore a reading position only after UIKit finishes rotating.
struct RoomChatRotationObserver: UIViewControllerRepresentable {
    let anchor: RoomChatReadingPosition.Anchor?
    let restore: (RoomChatReadingPosition.Anchor) -> Void

    final class Observer: UIViewController {
        var configuration: RoomChatRotationObserver?

        override func viewWillTransition(to size: CGSize, with coordinator: any UIViewControllerTransitionCoordinator) {
            super.viewWillTransition(to: size, with: coordinator)
            guard let anchor = configuration?.anchor else { return }
            coordinator.animate(alongsideTransition: nil) { [weak self] context in
                guard !context.isCancelled else { return }
                self?.configuration?.restore(anchor)
            }
        }
    }

    func makeUIViewController(context: Context) -> Observer {
        let observer = Observer()
        observer.view.backgroundColor = .clear
        return observer
    }

    func updateUIViewController(_ observer: Observer, context: Context) {
        observer.configuration = self
    }
}

struct RoomPinnedMessageEntry: Identifiable {
    let id: String
    let title: String
    let text: String?
}

struct RoomPinnedMessagesBar: View {
    let entries: [RoomPinnedMessageEntry]
    var opening: String?
    let onOpen: (String) -> Void
    var onUnpin: ((String) -> Void)?
    @State private var isExpanded = false

    var body: some View {
        if !entries.isEmpty {
            VStack(spacing: 0) {
                Button {
                    isExpanded.toggle()
                } label: {
                    HStack(spacing: 8) {
                        Label("Pinned messages", systemImage: "pin")
                        Text(entries.count.formatted()).monospacedDigit().foregroundStyle(.secondary)
                        Spacer(minLength: 0)
                        Image(systemName: isExpanded ? "chevron.up" : "chevron.down")
                            .accessibilityHidden(true)
                    }
                    .font(.subheadline.weight(.medium))
                    .padding(.horizontal, 16)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("room-message-pins")
                .accessibilityValue(isExpanded ? Text("Expanded") : Text("Collapsed"))

                if isExpanded {
                    ViewThatFits(in: .vertical) {
                        list
                        ScrollView { list }
                    }
                    .frame(maxHeight: 220)
                    .accessibilityIdentifier("room-message-pins-list")
                }
                Divider()
            }
            .background(.bar)
        }
    }

    private var list: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(entries) { entry in
                HStack(spacing: 4) {
                    Button {
                        onOpen(entry.id)
                    } label: {
                        HStack(spacing: 8) {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(verbatim: entry.title).font(.caption.weight(.semibold)).lineLimit(1)
                                if let text = entry.text {
                                    Text(verbatim: text).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                                }
                            }
                            Spacer(minLength: 0)
                            if opening == entry.id {
                                ProgressView().accessibilityLabel("Opening message")
                            } else {
                                Image(systemName: "arrow.right").font(.caption).accessibilityHidden(true)
                            }
                        }
                        .frame(minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(opening != nil)
                    .accessibilityIdentifier("room-message-pin-open-\(entry.id)")
                    if let onUnpin {
                        Button {
                            onUnpin(entry.id)
                        } label: {
                            Label("Unpin message", systemImage: "pin.slash")
                                .labelStyle(.iconOnly)
                                .frame(width: 44, height: 44)
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(.secondary)
                        .accessibilityIdentifier("room-message-pin-remove-\(entry.id)")
                    }
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 6)
    }
}

struct RoomPinnedMessageHistory: View {
    let targetID: String
    let entries: [RoomPinnedMessageEntry]
    let dismiss: () -> Void

    var body: some View {
        NavigationStack {
            ScrollViewReader { scroll in
                ScrollView {
                    LazyVStack(spacing: 8) {
                        ForEach(entries) { entry in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(verbatim: entry.title).font(.caption.weight(.medium)).foregroundStyle(.secondary)
                                if let text = entry.text { Text(verbatim: text) }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                            .background(entry.id == targetID ? RoomTheme.accent.opacity(0.12) : RoomTheme.surface,
                                        in: .rect(cornerRadius: 12))
                            .id(entry.id)
                        }
                    }
                    .padding()
                }
                .task(id: targetID) { scroll.scrollTo(targetID, anchor: .center) }
            }
            .navigationTitle("Pinned message")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done", action: dismiss) }
            }
            .accessibilityIdentifier("room-message-pin-context")
        }
    }
}
import UIKit

struct RoomChatTimeDivider: View {
    let date: Date
    let previous: Date?
    /// A day header alongside already names the day, so the divider only keeps the time.
    var hidesDate = false

    @Environment(\.calendar) private var calendar

    var body: some View {
        let sameDay = previous.map { calendar.isDate($0, inSameDayAs: date) } ?? false
        Text(date.formatted(date: hidesDate || sameDay || calendar.isDateInToday(date) ? .omitted : .abbreviated, time: .shortened))
            .font(.caption.weight(.medium))
            .foregroundStyle(RoomTheme.secondaryText)
            .accessibilityIdentifier("room-chat-time-divider")
    }
}

struct RoomChatTimestampRow<Content: View>: View {
    let date: Date?
    let reveal: CGFloat
    @ViewBuilder let content: () -> Content

    @ScaledMetric(relativeTo: .caption) private var gutter: CGFloat = 82

    var body: some View {
        content()
            .offset(x: date != nil ? -gutter * reveal : 0)
            .overlay(alignment: .trailing) {
                if let date, reveal > 0 {
                    Text(date, style: .time)
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .frame(width: gutter - 8, alignment: .trailing)
                        .opacity(reveal)
                        .offset(x: 10 * (1 - reveal))
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
    }
}

extension View {
    func roomComposerSurface(focused: Bool, reduceMotion: Bool) -> some View {
        padding(5)
            .glassEffect(.regular, in: .capsule)
            .overlay {
                Capsule()
                    .strokeBorder(RoomTheme.accent.opacity(focused ? 0.46 : 0), lineWidth: 1)
                    .animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: focused)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
    }

    func roomChatTimestampSwipe(reveal: Binding<CGFloat>) -> some View {
        modifier(RoomChatTimestampSwipe(reveal: reveal))
    }

}

struct RoomSendButtonStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.9 : 1)
            .opacity(configuration.isPressed ? 0.86 : 1)
            .animation(reduceMotion ? nil : .spring(duration: 0.27, bounce: 0.24), value: configuration.isPressed)
    }
}

private struct RoomChatTimestampSwipe: ViewModifier {
    @Binding var reveal: CGFloat
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .gesture(RoomChatTimestampPan(reveal: $reveal, reduceMotion: reduceMotion))
            .onDisappear { reveal = 0 }
    }
}

private struct RoomChatTimestampPan: UIGestureRecognizerRepresentable {
    @Binding var reveal: CGFloat
    let reduceMotion: Bool

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        pan.maximumNumberOfTouches = 1
        pan.cancelsTouchesInView = false
        return pan
    }

    func handleUIGestureRecognizerAction(_ recognizer: UIPanGestureRecognizer, context: Context) {
        switch recognizer.state {
        case .began, .changed:
            let distance = -recognizer.translation(in: recognizer.view).x
            reveal = min(1, max(0, distance / 82))
        case .ended, .cancelled, .failed:
            withAnimation(reduceMotion ? nil : .spring(duration: 0.33, bounce: 0.22)) { reveal = 0 }
        default:
            break
        }
    }

    @MainActor
    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            guard let pan = gestureRecognizer as? UIPanGestureRecognizer else { return false }
            let velocity = pan.velocity(in: pan.view)
            return -velocity.x > abs(velocity.y) * 1.5
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                               shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
            other.view is UIScrollView && other is UIPanGestureRecognizer
        }
    }
}

struct RoomChatInput: View {
    let placeholder: String
    @Binding var text: String
    @Binding var focused: Bool
    let isEditable: Bool
    var isComposing: Binding<Bool> = .constant(false)
    var compactLineLimit: Int?
    let accessibilityID: String
    let onSend: () -> Void

    var body: some View {
        RoomChatTextView(placeholder: placeholder, text: $text, focused: $focused, isEditable: isEditable,
                         isComposing: isComposing, compactLineLimit: compactLineLimit,
                         accessibilityID: accessibilityID, onSend: onSend)
            // Keep padding outside the scrollable area on a short screen, so the
            // previous line doesn't peek through when the caret moves to the end.
            .padding(.vertical, compactLineLimit == nil ? 0 : 10)
            .frame(minHeight: 44)
            .overlay(alignment: .topLeading) {
                if text.isEmpty {
                    Text(placeholder)
                        .foregroundStyle(.secondary)
                        .padding(.top, 10)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
    }
}

private struct RoomChatTextView: UIViewRepresentable {
    let placeholder: String
    @Binding var text: String
    @Binding var focused: Bool
    let isEditable: Bool
    @Binding var isComposing: Bool
    let compactLineLimit: Int?
    let accessibilityID: String
    let onSend: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> Input {
        let view = Input()
        view.delegate = context.coordinator
        view.font = .preferredFont(forTextStyle: .body)
        view.adjustsFontForContentSizeCategory = true
        view.backgroundColor = .clear
        view.textColor = .label
        view.textContainerInset = UIEdgeInsets(top: 10, left: 0, bottom: 10, right: 0)
        view.textContainer.lineFragmentPadding = 0
        view.returnKeyType = .send
        view.accessibilityIdentifier = accessibilityID
        return view
    }

    func updateUIView(_ view: Input, context: Context) {
        context.coordinator.parent = self
        view.accessibilityLabel = placeholder
        view.isEditable = isEditable
        let inset: CGFloat = compactLineLimit == nil ? 10 : 0
        if view.textContainerInset.top != inset {
            view.textContainerInset = UIEdgeInsets(top: inset, left: 0, bottom: inset, right: 0)
            view.invalidateIntrinsicContentSize()
        }
        if view.markedTextRange == nil && view.text != text {
            view.text = text
            view.invalidateIntrinsicContentSize()
        }
        guard view.isFirstResponder != focused else { return }
        Task { @MainActor [weak view] in
            guard let view, view.window != nil else { return }
            if focused && view.isEditable { view.becomeFirstResponder() }
            else if !focused { view.resignFirstResponder() }
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: Input, context: Context) -> CGSize? {
        guard let width = proposal.width, width > 0 else { return nil }
        let ideal = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        let lineHeight = uiView.font?.lineHeight ?? 22
        let insets = uiView.textContainerInset
        let maximum = ceil(lineHeight * CGFloat(compactLineLimit ?? 6) + insets.top + insets.bottom)
        let minimum: CGFloat = compactLineLimit == nil ? 44 : ceil(lineHeight)
        return CGSize(width: width, height: min(maximum, max(minimum, ceil(ideal.height))))
    }

    final class Input: UITextView {
        fileprivate var isPasting = false

        override func paste(_ sender: Any?) {
            isPasting = true
            defer { isPasting = false }
            super.paste(sender)
        }
    }

    @MainActor
    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: RoomChatTextView

        init(_ parent: RoomChatTextView) { self.parent = parent }

        func textViewDidBeginEditing(_ textView: UITextView) { parent.focused = true }
        func textViewDidEndEditing(_ textView: UITextView) {
            parent.focused = false
            parent.isComposing = false
        }

        func textViewDidChange(_ textView: UITextView) {
            let composing = textView.markedTextRange != nil
            if parent.isComposing != composing { parent.isComposing = composing }
            if !composing { parent.text = textView.text }
            textView.invalidateIntrinsicContentSize()
        }

        func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
            guard text == "\n", textView.markedTextRange == nil, (textView as? Input)?.isPasting == false else { return true }
            parent.onSend()
            return false
        }
    }
}
