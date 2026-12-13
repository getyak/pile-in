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
    func roomPinnedMenu(_ title: String, actions: [RoomRowAction]) -> some View {
        modifier(RoomPinnedMenu(title: title, actions: actions))
    }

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

// List promotes contextMenu to the entire row. Keep the interaction on each
// portrait so a long press never targets the first neighbor in the strip.
private struct RoomPinnedMenu: ViewModifier {
    let title: String
    let actions: [RoomRowAction]
    @State private var presented = false

    func body(content: Content) -> some View {
        content
            .highPriorityGesture(LongPressGesture().onEnded { _ in presented = true })
            .sensoryFeedback(.selection, trigger: presented) { _, visible in visible }
            .confirmationDialog(Text(verbatim: title), isPresented: $presented, titleVisibility: .visible) {
                ForEach(actions) { $0.button() }
            }
            .accessibilityActions {
                ForEach(actions) { action in
                    Button(action.title, action: action.perform)
                }
            }
    }
}

struct RoomPinnedStrip<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        ScrollView(.horizontal) {
            HStack(alignment: .top, spacing: 4) { content }
                .scrollTargetLayout()
                .padding(.vertical, 5)
        }
        .padding(.horizontal, 12)
        .scrollTargetBehavior(.viewAligned)
        .fixedSize(horizontal: false, vertical: true)
        .scrollIndicators(.hidden)
    }
}

struct RoomPinnedIdentity<Avatar: View>: View {
    let name: String
    var unread: String? = nil
    var unreadCount: Int? = nil
    var presence: RoomDirectoryPresence? = nil
    @ViewBuilder let avatar: Avatar

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        VStack(spacing: 7) {
            avatar
                .roomDirectoryPresence(presence)
                .overlay(alignment: .topLeading) {
                    Image(systemName: "pin.fill")
                        .font(.system(size: 9, weight: .bold))
                        .rotationEffect(.degrees(32))
                        .foregroundStyle(RoomTheme.onAccent)
                        .frame(width: 17, height: 17)
                        .background(RoomTheme.accent, in: Circle())
                        .overlay(Circle().stroke(RoomTheme.page, lineWidth: 2))
                        .offset(x: -2, y: -1)
                }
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
                .lineLimit(dynamicTypeSize.isAccessibilitySize ? 3 : 1)
                .minimumScaleFactor(0.87)
                .truncationMode(.tail)
        }
        .containerRelativeFrame(.horizontal) { available, _ in
            let columns = dynamicTypeSize.isAccessibilitySize ? 2 : max(3, floor(available / 87))
            return (available + 4) / CGFloat(columns) - 4
        }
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

/// The three dots on the app icon, projected onto a shallow tilted orbit.
struct RoomAgentMark: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var phase
    @Environment(\.colorScheme) private var scheme
    @State private var start = Date.now
    @State private var settled = false
    var connecting = false

    private struct Orb: Identifiable {
        let id: Int
        let x, y, z, radius: Double
    }

    var body: some View {
        let still = reduceMotion || phase != .active || (settled && !connecting)
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: still)) { tick in
            let t = still ? 0 : max(0, tick.date.timeIntervalSince(start))
            let arrival = still ? 0 : pow(max(0, 1 - t / 0.85), 3)
            let turn = connecting ? sin(t * 2.2) : 0
            let orbs = positions(t, arrival, turn)
            ZStack {
                Ellipse()
                    .fill(RadialGradient(colors: [RoomTheme.accent.opacity(0.22), .clear],
                                         center: .center, startRadius: 0, endRadius: 114))
                    .frame(width: 240, height: 116)
                ForEach(orbs) { orb in
                    Ellipse()
                        .fill(Color.indigo.opacity(0.22))
                        .frame(width: orb.radius * 1.5, height: 9)
                        .blur(radius: 6)
                        .offset(x: orb.x, y: 57 + orb.z * 5)
                    sphere(orb, gaze: turn, blink: connecting && t.truncatingRemainder(dividingBy: 3.1) > 2.97)
                        .offset(x: orb.x, y: orb.y)
                        .zIndex(2 + orb.z)
                }
                ForEach(0..<3) { i in
                    Image(systemName: "sparkle")
                        .font(.system(size: [17, 10, 12][i], weight: .medium))
                        .foregroundStyle(RoomTheme.accent.opacity(i == 0 ? 0.85 : 0.44))
                        .scaleEffect(0.9 + 0.18 * cos(3 * t + Double(i)))
                        .offset(x: [-84, -98, 86][i], y: [-28, -9, -40][i])
                }
            }
            .frame(width: 248, height: 154)
        }
        .task {
            do { try await Task.sleep(for: .seconds(1)) } catch { return }
            settled = true
        }
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }

    private func positions(_ t: Double, _ arrival: Double, _ turn: Double) -> [Orb] {
        (0..<3).map { i in
            let angle = Double(i) * 2 * .pi / 3 + 0.42 * turn - arrival * 0.8
            let depth = -cos(angle)
            let x = sin(angle) * (55 + 30 * arrival)
            let float = connecting ? 5 * sin(t * 3 + Double(i) * 2) : 0
            let y = depth * 34 + float - 7 - arrival * 16
            let size = [41.0, 31, 35][i] * (1 + depth * 0.09)
            return Orb(id: i, x: x, y: y, z: depth, radius: size)
        }
    }

    private func sphere(_ orb: Orb, gaze: Double, blink: Bool) -> some View {
        let colors: [[Color]] = [
            [Color.white, Color(red: 0.95, green: 0.95, blue: 1), Color(red: 0.66, green: 0.65, blue: 0.94)],
            [Color(red: 1, green: 1, blue: 0.86), Color(red: 0.88, green: 0.98, blue: 0.39), Color(red: 0.55, green: 0.72, blue: 0.09)],
            [Color(red: 0.77, green: 0.76, blue: 1), Color(red: 0.4, green: 0.37, blue: 1), Color(red: 0.17, green: 0.13, blue: 0.67)]
        ]
        let r = orb.radius
        let ink = orb.id == 2 ? Color.white : Color(red: 0.14, green: 0.11, blue: 0.38)
        return Circle()
            .fill(RadialGradient(colors: colors[orb.id], center: UnitPoint(x: 0.31, y: 0.21),
                                 startRadius: 0, endRadius: r * 1.55))
            .overlay {
                Circle().strokeBorder(.white.opacity(0.4), lineWidth: 1)
                Capsule().fill(.white.opacity(0.65)).frame(width: r * 0.42, height: r * 0.14)
                    .rotationEffect(.degrees(-37)).offset(x: -r * 0.5, y: -r * 0.62)
                HStack(spacing: r * 0.31) {
                    ForEach(0..<2) { _ in
                        Capsule().fill(ink).frame(width: r * 0.16, height: r * (blink ? 0.06 : 0.34))
                    }
                }
                .rotationEffect(.degrees(orb.x * 0.17))
                .offset(x: -orb.x * 0.15 + gaze * 3, y: orb.id == 0 ? 2 : -3)
            }
            .frame(width: r * 2, height: r * 2)
            .shadow(color: .indigo.opacity(scheme == .dark ? 0.32 : 0.19), radius: 6, y: 5)
    }
}

struct RoomRestoringView: View {
    let store: RoomStore
    @State private var slow = false
    @State private var retrying = false
    @State private var confirmLogout = false

    var body: some View {
        let failed = store.restoreFailed && !retrying
        NavigationStack {
            List {
                RoomDirectoryHeading(title: "Chats").roomDirectoryHeadingRow()
                VStack(spacing: 16) {
                    RoomAgentMark(connecting: !failed)
                    if failed {
                        Text("Can’t connect to Pile In").font(.title3.bold())
                        Text("Check your connection. We’ll keep trying.").foregroundStyle(.secondary)
                        RoomPrimaryButton(title: "Try again") {
                            retrying = true
                            Task {
                                await store.refreshFriendDirectory()
                                retrying = false
                            }
                        }
                        .accessibilityIdentifier("room-restore-retry")
                        Button("Sign out", role: .destructive) { confirmLogout = true }
                            .buttonStyle(.borderless)
                            .frame(minHeight: 44)
                            .confirmationDialog("Sign out?", isPresented: $confirmLogout) {
                                Button("Sign out", role: .destructive) { Task { await store.signOut() } }
                            }
                    } else if slow || retrying {
                        Text("Connecting…").font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                    }
                }
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
            }
            .roomList()
            .navigationTitle("")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarVisibility(.visible, for: .navigationBar)
        }
        .task {
            do { try await Task.sleep(for: .milliseconds(1200)) } catch { return }
            slow = true
        }
    }
}

struct RoomAgentWelcome: View {
    let browse: (() -> Void)?
    let connect: () -> Void
    let shared: () -> Void
    let friend: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            RoomAgentMark()
            Text(browse == nil ? "Add your first Agent" : "Start with an Agent")
                .font(.title2.bold())
                .multilineTextAlignment(.center)
                .padding(.top, 14)
            Text("Start a task here and get the reply on your phone.")
                .font(.subheadline)
                .foregroundStyle(RoomTheme.secondaryText)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 280)
                .padding(.top, 7)
            VStack(spacing: 0) {
                if let browse {
                    option("Choose an Agent", "See your available Agents", "sparkles", "agents", browse)
                    Divider().padding(.leading, 68)
                }
                option("Connect a computer", "macOS, Linux or Windows", "laptopcomputer", "computer", connect)
                Divider().padding(.leading, 68)
                option("Use a friend’s Agent", "Open a shared Agent link", "link", "shared", shared)
            }
            .background(RoomTheme.surface, in: .rect(cornerRadius: 23))
            .padding(.vertical, 24)
            Button(action: friend) { Label("Add a friend", systemImage: "person.badge.plus").frame(minHeight: 44) }
                .font(.body.weight(.medium))
                .foregroundStyle(RoomTheme.accent)
                .accessibilityIdentifier("room-welcome-friend")
        }
        .buttonStyle(.plain)
        .frame(maxWidth: 500)
        .frame(maxWidth: .infinity)
    }

    private func option(_ title: LocalizedStringKey, _ detail: LocalizedStringKey, _ icon: String,
                        _ id: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: icon).font(.title3.weight(.medium))
                    .foregroundStyle(RoomTheme.accent)
                    .frame(width: 42, height: 42)
                    .background(RoomTheme.avatarSurface, in: .circle)
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.headline)
                    Text(detail).font(.subheadline).foregroundStyle(RoomTheme.secondaryText)
                }
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(.tertiary)
            }
            .padding(16)
            .contentShape(Rectangle())
        }
        .accessibilityIdentifier("room-welcome-" + id)
    }
}
