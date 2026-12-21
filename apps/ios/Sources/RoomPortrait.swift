import ImageIO
import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct RoomPortraitRequest: Hashable, Sendable {
    enum Route: Hashable, Sendable {
        case workspace(String)
        case group(String, String)
        case shared(String, String?)
        case received(String)
    }

    let sessionID: UUID
    let route: Route
    let avatar: RoomAgentCardProfile.Avatar?
    var revision: String? = nil
}

struct RoomAvatarContent {
    var personID: String? = nil
    var members: [String] = []
    var profile: RoomAgentCardProfile? = nil
    var request: RoomPortraitRequest? = nil
}

enum RoomPortraitImage {
    @MainActor
    static func retry(while current: () -> Bool, load: () async -> UIImage?) async -> UIImage? {
        var delay = Duration.seconds(3)
        while !Task.isCancelled && current() {
            if let image = await load(), !Task.isCancelled, current() { return image }
            do { try await Task.sleep(for: delay) } catch { return nil }
            delay = min(.seconds(60), delay * 2)
        }
        return nil
    }

    static func decode(_ encoded: String?) -> UIImage? {
        guard let encoded, encoded.utf8.count <= 42_668, encoded.hasPrefix("iVBORw0KGgo"),
              let bytes = Data(base64Encoded: encoded), bytes.count <= 32_000 else { return nil }
        return decode(bytes)
    }

    static func decode(_ bytes: Data) -> UIImage? {
        guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              let type = CGImageSourceGetType(source), [UTType.jpeg.identifier, UTType.png.identifier].contains(type as String),
              CGImageSourceGetCount(source) == 1,
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int, (1...256).contains(width),
              let height = properties[kCGImagePropertyPixelHeight] as? Int, (1...256).contains(height),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return nil }
        return UIImage(cgImage: image)
    }
}

struct RoomAvatar: View {
    enum Kind { case person, agent, group, inbox }

    let name: String
    let kind: Kind
    var size: CGFloat = 47
    var content = RoomAvatarContent()
    var store: RoomStore? = nil
    var isProfile = false

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var loaded: (request: RoomPortraitRequest, image: UIImage)?
    @State private var loadFailed = false
    @State private var reloadToken = 0

    /// Request plus a manual retry, so a portrait that gave up while offline gets another
    /// chance when the app comes back to the foreground.
    private struct LoadKey: Hashable {
        let request: RoomPortraitRequest?
        let token: Int
    }

    var body: some View {
        ZStack {
            shape.fill(backgroundFill)
            switch kind {
            case .person:
                if let id = content.personID, !id.isEmpty {
                    person(id)
                } else {
                    initialsFill
                    Text(initials)
                        .font(.system(size: size * 0.36, weight: .semibold, design: .rounded))
                        .foregroundStyle(Self.initialsInk)
                }
            case .agent:
                if let profile = content.profile {
                    RoomAgentPortrait(profile: profile, size: size,
                                      image: loaded.flatMap { $0.request == content.request ? $0.image : nil }
                                          ?? content.request.flatMap { store?.cachedPortrait($0) },
                                      isProfile: isProfile)
                } else {
                    symbol("sparkle")
                }
            case .group:
                groupPortrait
            case .inbox:
                symbol("tray").foregroundStyle(.secondary)
            }
        }
        .frame(width: size, height: size)
        .clipShape(shape)
        .overlay {
            if kind == .agent && !isProfile {
                Circle().strokeBorder(RoomTheme.accent.opacity(0.35), lineWidth: max(1, size * 0.035))
                    .accessibilityHidden(true)
            }
        }
        .accessibilityHidden(true)
        .task(id: LoadKey(request: content.request, token: reloadToken)) {
            guard let request = content.request, let store else { loaded = nil; loadFailed = false; return }
            if let image = await RoomPortraitImage.retry(while: { store.canLoadPortrait(request) },
                                                         load: { await store.loadPortrait(request) }) {
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.22)) {
                    loaded = (request, image)
                }
                loadFailed = false
            } else if !Task.isCancelled {
                loadFailed = true
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, loadFailed { reloadToken += 1 }
        }
    }

    private func person(_ id: String) -> some View {
        Image(RoomPortraitIdentity.person(id)).resizable().scaledToFill()
    }

    /// Stable colour pair for a name, so an identity without a portrait still reads as the same person.
    /// Every pair clears 4.5:1 against `initialsInk` (worst case 5.48:1). A hue sweep with white text
    /// could not: yellow and green topped out near 1.3:1 and 3:1.
    private var initialsFill: some View {
        let hash = name.unicodeScalars.reduce(UInt32(2_166_136_261)) { ($0 ^ $1.value) &* 16_777_619 }
        let pair = Self.initialsGradients[Int(hash) % Self.initialsGradients.count]
        return LinearGradient(colors: [Self.hex(pair.0), Self.hex(pair.1)],
                              startPoint: .topLeading, endPoint: .bottomTrailing)
    }

    private static let initialsGradients: [(UInt32, UInt32)] = [
        (0x6EC6F0, 0x4AA8DE), (0x9DB4F7, 0x7B95EA), (0xF09A9A, 0xE27474), (0xF7BE82, 0xEE9C55),
        (0x9BE0AA, 0x6CC985), (0xC9A8F5, 0xA880E8), (0x86D8E4, 0x5CBBCC), (0xF5A8BE, 0xE8809E)
    ]

    private static let initialsInk = hex(0x1B1D2E)

    private static func hex(_ rgb: UInt32) -> Color {
        Color(.sRGB, red: Double((rgb >> 16) & 0xFF) / 255, green: Double((rgb >> 8) & 0xFF) / 255,
              blue: Double(rgb & 0xFF) / 255, opacity: 1)
    }

    private var shape: AnyShape {
        kind == .group
            ? AnyShape(RoundedRectangle(cornerRadius: groupCorner, style: .circular))
            : AnyShape(Circle())
    }

    private var groupCorner: CGFloat {
        if size >= 76 { return 14 }
        if size <= 44 { return 6 }
        return 8
    }

    private var backgroundFill: Color {
        switch kind {
        case .inbox: return RoomTheme.secondarySurface
        case .group: return groupBackground
        default: return RoomTheme.avatarSurface
        }
    }

    private var groupBackground: Color {
        Color(uiColor: UIColor { traits in
            let rgb: UInt32 = traits.userInterfaceStyle == .dark ? 0x35383B : 0xE6E6E6
            return UIColor(red: CGFloat((rgb >> 16) & 0xFF) / 255, green: CGFloat((rgb >> 8) & 0xFF) / 255,
                           blue: CGFloat(rgb & 0xFF) / 255, alpha: 1)
        })
    }

    /// Group portraits follow the shared Web/Mac rule: an empty 2×2 artwork, one person for
    /// one or two members, a triangle for three, and a centered mosaic for four to nine.
    @ViewBuilder
    private var groupPortrait: some View {
        let layout = RoomGroupAvatarLayout(members: content.members)
        switch layout.mode {
        case .empty:
            groupArtwork
        case .single(let id):
            person(id).frame(width: size, height: size).clipped()
        case .triangle(let members):
            trianglePortrait(members)
        case .grid(let columns, let rows):
            gridPortrait(columns: columns, rows: rows)
        }
    }

    private var groupArtwork: some View {
        GeometryReader { proxy in
            let width = proxy.size.width
            let height = proxy.size.height
            let padding = width * 0.03
            let gap = width * 0.03
            let cell = (width - padding * 2 - gap) / 2
            let corner = max(1.5, width * 0.043)
            let artwork = ["PersonCoral", "PersonSky", "PersonAmber", "PersonViolet"]
            ZStack(alignment: .topLeading) {
                ForEach(0..<4, id: \.self) { index in
                    Image(artwork[index])
                        .resizable().scaledToFill()
                        .frame(width: cell, height: cell)
                        .clipShape(RoundedRectangle(cornerRadius: corner, style: .circular))
                        .offset(x: padding + CGFloat(index % 2) * (cell + gap),
                                y: padding + CGFloat(index / 2) * (cell + gap))
                }
            }
            .frame(width: width, height: height, alignment: .topLeading)
        }
    }

    private func trianglePortrait(_ members: [String]) -> some View {
        GeometryReader { proxy in
            let width = proxy.size.width
            let height = proxy.size.height
            let side = min(width, height) * 0.53
            let border = max(1, min(width, height) * 0.028)
            let corner = max(2, min(8, min(width, height) * 0.105))
            ZStack(alignment: .topLeading) {
                triangleTile(members[0], side: side, corner: corner, border: border)
                    .offset(x: width * 0.235, y: height * 0.01).zIndex(1)
                triangleTile(members[1], side: side, corner: corner, border: border)
                    .offset(x: width * 0.01, y: height * 0.46).zIndex(2)
                triangleTile(members[2], side: side, corner: corner, border: border)
                    .offset(x: width * 0.46, y: height * 0.46).zIndex(3)
            }
            .frame(width: width, height: height, alignment: .topLeading)
        }
    }

    private func triangleTile(_ id: String, side: CGFloat, corner: CGFloat, border: CGFloat) -> some View {
        person(id)
            .frame(width: side, height: side)
            .clipShape(RoundedRectangle(cornerRadius: corner, style: .circular))
            .overlay {
                RoundedRectangle(cornerRadius: corner, style: .circular)
                    .strokeBorder(groupBackground, lineWidth: border)
            }
    }

    private func gridPortrait(columns: Int, rows: [[String]]) -> some View {
        GeometryReader { proxy in
            let width = proxy.size.width
            let height = proxy.size.height
            let padding = width * 0.03
            let gap = width * 0.03
            let count = CGFloat(columns)
            let cell = (width - padding * 2 - gap * (count - 1)) / count
            let rowCount = CGFloat(rows.count)
            let contentHeight = rowCount * cell + max(0, rowCount - 1) * gap
            let top = padding + (height - padding * 2 - contentHeight) / 2
            let corner = max(1.5, width * 0.043)
            ZStack(alignment: .topLeading) {
                ForEach(Array(rows.indices), id: \.self) { rowIndex in
                    let row = rows[rowIndex]
                    let rowWidth = CGFloat(row.count) * cell + CGFloat(max(0, row.count - 1)) * gap
                    let left = padding + (width - padding * 2 - rowWidth) / 2
                    ForEach(Array(row.indices), id: \.self) { columnIndex in
                        person(row[columnIndex])
                            .frame(width: cell, height: cell)
                            .clipShape(RoundedRectangle(cornerRadius: corner, style: .circular))
                            .offset(x: left + CGFloat(columnIndex) * (cell + gap),
                                    y: top + CGFloat(rowIndex) * (cell + gap))
                    }
                }
            }
            .frame(width: width, height: height, alignment: .topLeading)
        }
    }

    private func symbol(_ name: String) -> some View {
        Image(systemName: name).font(.system(size: size * 0.4, weight: .medium)).foregroundStyle(RoomTheme.accent)
    }

    private var initials: String {
        let words = name.split(whereSeparator: \.isWhitespace)
        if words.count > 1 { return words.prefix(2).compactMap(\.first).map(String.init).joined().uppercased() }
        return String(name.prefix(2)).uppercased()
    }
}
