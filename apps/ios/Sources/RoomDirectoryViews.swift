import SwiftUI

struct RoomRowAction: Identifiable {
    enum Position { case leading, trailing, menu }

    static let readTint = Color(red: 0.12, green: 0.42, blue: 0.39)

    let id: String
    let title: LocalizedStringKey
    let symbol: String
    var position: Position = .menu
    var tint: Color = RoomTheme.accent
    var role: ButtonRole? = nil
    var performsOnFullSwipe = false
    let perform: () -> Void

    func button(inSwipe: Bool = false) -> some View {
        // A swipe can open a confirmation, so only the menu advertises a destructive role.
        Button(role: inSwipe ? nil : role, action: perform) {
            Label(title, systemImage: symbol)
        }
        .tint(role == .destructive ? .red : tint)
        .accessibilityIdentifier(id)
    }

    static func pin(_ id: String, pinned: Bool, perform: @escaping () -> Void) -> Self {
        .init(id: id, title: pinned ? "Unpin" : "Pin", symbol: pinned ? "pin.slash" : "pin",
              position: .leading, performsOnFullSwipe: true, perform: perform)
    }

    static func archive(_ id: String, title: LocalizedStringKey, archived: Bool, perform: @escaping () -> Void) -> Self {
        .init(id: id, title: title, symbol: archived ? "tray.and.arrow.up" : "archivebox",
              position: .trailing, tint: Color(red: 0.32, green: 0.39, blue: 0.54), perform: perform)
    }
}

extension View {
    func roomRowMenu(_ actions: [RoomRowAction]) -> some View {
        contextMenu {
            ForEach(actions) { $0.button() }
        }
        .accessibilityActions {
            ForEach(actions) { action in
                Button(action.title, action: action.perform)
            }
        }
    }

    func roomRowActions(_ actions: [RoomRowAction]) -> some View {
        let leading = actions.filter { $0.position == .leading }
        let trailing = actions.filter { $0.position == .trailing }
        return roomRowMenu(actions)
            .swipeActions(edge: .leading, allowsFullSwipe: leading.first?.performsOnFullSwipe == true) {
                ForEach(leading) { $0.button(inSwipe: true) }
            }
            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                ForEach(trailing) { $0.button(inSwipe: true) }
            }
    }

    func roomDirectoryListRow() -> some View {
        listRowInsets(EdgeInsets(top: 3, leading: 14, bottom: 3, trailing: 14))
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .background(RoomTheme.surface, in: .rect(cornerRadius: 17))
            .navigationLinkIndicatorVisibility(.hidden)
    }

    func roomDirectoryGroupedRow() -> some View {
        listRowInsets(EdgeInsets(top: 3, leading: 9, bottom: 3, trailing: 9))
            .listRowBackground(RoomTheme.surface)
            .listRowSeparatorTint(RoomTheme.incomingOutline)
            .navigationLinkIndicatorVisibility(.hidden)
    }

    func roomDirectoryHeadingRow() -> some View {
        listRowInsets(EdgeInsets(top: 6, leading: 21, bottom: 8, trailing: 21))
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
    }

    func roomPinnedListRow() -> some View {
        listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 7, trailing: 0))
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
    }
}

struct RoomDirectoryHeading: View {
    let title: LocalizedStringKey
    var activeFilter: String?
    var clearFilters: (() -> Void)?

    var body: some View {
        if let activeFilter, let clearFilters {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 12) {
                    heading.fixedSize()
                    Spacer(minLength: 0)
                    reset(activeFilter, action: clearFilters).fixedSize()
                }
                VStack(alignment: .leading, spacing: 0) {
                    heading
                    reset(activeFilter, action: clearFilters)
                }
            }
        } else {
            heading
        }
    }

    private var heading: some View {
        Text(title)
            .font(.largeTitle.weight(.bold))
            .tracking(-0.8)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
    }

    private func reset(_ selection: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 7) {
                Text(selection)
                    .font(.subheadline.weight(.medium))
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                Image(systemName: "xmark.circle.fill")
                    .symbolRenderingMode(.hierarchical)
            }
            .foregroundStyle(RoomTheme.accent)
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Clear filters")
        .accessibilityValue(selection)
        .accessibilityIdentifier("room-directory-clear-filters")
    }
}

enum RoomDirectoryMetrics {
    static let portraitSize: CGFloat = 43
    static let pinnedPortraitSize: CGFloat = 48
    static let rowHeight: CGFloat = 60
}

enum RoomDirectoryPresence: String {
    case ready, online, offline, disconnected

    var label: String {
        switch self {
        case .ready: String(localized: "Ready")
        case .online: String(localized: "Online")
        case .offline: String(localized: "Offline")
        case .disconnected: String(localized: "Disconnected")
        }
    }
}

private extension View {
    /// Presence dot scaled to the portrait it sits on, so a 72pt profile and a 43pt row
    /// read as the same badge instead of one oversized dot and one speck.
    func roomDirectoryPresence(_ presence: RoomDirectoryPresence?) -> some View {
        overlay(alignment: .bottomTrailing) {
            if let presence {
                GeometryReader { proxy in
                    let side = proxy.size.width
                    // 43pt is the directory row size, where the badge stays at its original 13/8pt.
                    let badge = min(max(side * 0.3, 9), 22)
                    let dot = badge * 0.62
                    Circle()
                        .fill(RoomTheme.page)
                        .frame(width: badge, height: badge)
                        .overlay {
                            if presence == .offline || presence == .disconnected {
                                Circle().strokeBorder(.secondary, lineWidth: max(1, badge * 0.115))
                                    .frame(width: dot * 1.125, height: dot * 1.125)
                            } else {
                                Circle().fill(RoomTheme.online).frame(width: dot, height: dot)
                            }
                        }
                        .frame(width: side, height: side, alignment: .bottomTrailing)
                        .accessibilityHidden(true)
                }
            }
        }
    }
}

struct RoomDirectoryRowLayout<Avatar: View, Details: View>: View {
    var presence: RoomDirectoryPresence? = nil
    @ViewBuilder let avatar: Avatar
    @ViewBuilder let details: Details

    var body: some View {
        HStack(spacing: 12) {
            avatar.roomDirectoryPresence(presence)
            details
                .frame(maxWidth: .infinity, alignment: .leading)
                .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 8)
        .frame(minHeight: RoomDirectoryMetrics.rowHeight)
        .contentShape(.rect(cornerRadius: 17))
        .accessibilityElement(children: .combine)
    }
}

struct RoomDirectorySubtitle: View {
    let source: String
    let detail: String
    var unread = false

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if !source.isEmpty || !detail.isEmpty {
            Group {
                if !source.isEmpty && !detail.isEmpty && source != detail {
                    ViewThatFits(in: .horizontal) {
                        Text("\(Text(source).fontWeight(.medium)) · \(detail)")
                            .fixedSize(horizontal: true, vertical: false)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(source).fontWeight(.medium)
                            Text(detail)
                        }
                    }
                } else {
                    Text(source.isEmpty ? detail : source)
                }
            }
            .font(.subheadline)
            .foregroundStyle(unread ? Color.primary : RoomTheme.secondaryText)
            .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
        }
    }
}

struct RoomDirectoryActionLabel: View {
    let title: LocalizedStringKey
    let symbol: String

    var body: some View {
        RoomDirectoryRowLayout {
            Image(systemName: symbol)
                .frame(width: RoomDirectoryMetrics.portraitSize)
                .accessibilityHidden(true)
        } details: {
            Text(title)
        }
        .font(.subheadline.weight(.medium))
        .foregroundStyle(RoomTheme.accent)
    }
}

struct RoomPinnedStrip<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Image(systemName: "pin.fill")
                    .imageScale(.small)
                    .accessibilityHidden(true)
                Text("Pinned")
            }
                .font(.caption.weight(.semibold))
                .foregroundStyle(RoomTheme.secondaryText)
                .padding(.leading, 21)
                .accessibilityAddTraits(.isHeader)
            ScrollView(.horizontal) {
                HStack(alignment: .top, spacing: 10) { content }
                    .padding(.horizontal, 15)
                    .padding(.vertical, 4)
            }
            .fixedSize(horizontal: false, vertical: true)
            .scrollIndicators(.hidden)
        }
    }
}

struct RoomPinnedIdentity<Avatar: View>: View {
    let name: String
    var unread: String? = nil
    var unreadCount: Int? = nil
    var presence: RoomDirectoryPresence? = nil
    @ViewBuilder let avatar: Avatar

    @ScaledMetric(relativeTo: .footnote) private var width: CGFloat = 106
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        VStack(spacing: 7) {
            avatar
                .roomDirectoryPresence(presence)
                .overlay(alignment: .topTrailing) {
                    if unread != nil {
                        RoomChatUnreadIndicator(count: unreadCount)
                            .padding(2)
                            .background(RoomTheme.page, in: Capsule())
                            .accessibilityHidden(true)
                    }
                }
            Text(name)
                .font(.footnote.weight(.medium))
                .multilineTextAlignment(.center)
                .lineLimit(dynamicTypeSize.isAccessibilitySize ? 3 : 2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(width: width)
        .padding(.vertical, 3)
        .foregroundStyle(.primary)
        .contentShape(.rect)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(name)
        .accessibilityValue([String(localized: "Pinned"), unread, presence?.label]
            .compactMap { $0 }.formatted(.list(type: .and)))
    }
}

struct RoomChatUnreadIndicator: View {
    let count: Int?

    var body: some View {
        if let count {
            Text(count > 99 ? "99+" : count.formatted())
                .font(.caption2.monospacedDigit().weight(.semibold))
                .foregroundStyle(RoomTheme.onAccent)
                .padding(.horizontal, 5)
                .padding(.vertical, 2)
                .background(RoomTheme.actionFill, in: Capsule())
        } else {
            Circle().fill(RoomTheme.accent).frame(width: 8, height: 8)
        }
    }
}

struct RoomDirectoryRow<Avatar: View>: View {
    let name: String
    var detail = ""
    var status = ""
    var pinned = false
    var presence: RoomDirectoryPresence? = nil
    @ViewBuilder let avatar: Avatar

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let subtitle = [status, detail].filter { !$0.isEmpty }.joined(separator: " · ")
        RoomDirectoryRowLayout(presence: presence) {
            avatar
        } details: {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(name)
                        .font(.body.weight(.semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
                    if pinned {
                        Image(systemName: "pin.fill")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .accessibilityLabel("Pinned")
                    }
                }
                if !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.subheadline)
                        .foregroundStyle(RoomTheme.secondaryText)
                        .lineLimit(dynamicTypeSize.isAccessibilitySize ? 2 : 1)
                }
            }
        }
    }
}

struct RoomIdentitySurface: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var settled = false

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: 26)
        content
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(alignment: .topTrailing) {
                shape.fill(
                    LinearGradient(colors: [RoomTheme.profileTint, RoomTheme.surface, RoomTheme.surface],
                                   startPoint: .topLeading, endPoint: .bottomTrailing)
                )
                Canvas { context, size in
                    let center = CGPoint(x: size.width * 0.9, y: 13)
                    for radius in [CGFloat(35), 57, 80] {
                        let ring = CGRect(x: center.x - radius, y: center.y - radius,
                                          width: radius * 2, height: radius * 2)
                        context.stroke(Path(ellipseIn: ring), with: .color(RoomTheme.accent.opacity(0.16)), lineWidth: 1)
                    }
                    let dot = CGRect(x: center.x - 43, y: center.y + 38, width: 6, height: 6)
                    context.fill(Path(ellipseIn: dot), with: .color(RoomTheme.accent.opacity(0.42)))
                }
                .frame(height: 106)
                .scaleEffect(settled || reduceMotion ? 1 : 0.85, anchor: .topTrailing)
                .offset(x: settled || reduceMotion ? 0 : 12)
                .opacity(settled || reduceMotion ? 1 : 0.4)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            }
            .clipShape(shape)
            .overlay { shape.strokeBorder(RoomTheme.incomingOutline).allowsHitTesting(false).accessibilityHidden(true) }
            .onAppear {
                withAnimation(reduceMotion ? nil : .spring(duration: 0.58, bounce: 0.23)) { settled = true }
            }
    }
}

struct RoomRestoringView: View {
    var body: some View {
        VStack(spacing: 17) {
            Image("PileInMark")
                .resizable()
                .scaledToFit()
                .frame(width: 76, height: 76)
                .accessibilityHidden(true)
            ProgressView("Restoring your session…")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.secondary)
                .tint(RoomTheme.accent)
        }
        .multilineTextAlignment(.center)
        .modifier(RoomIdentitySurface())
        .frame(maxWidth: 270)
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(RoomTheme.page.ignoresSafeArea())
    }
}
