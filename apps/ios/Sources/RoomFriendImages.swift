import AVFoundation
import CoreTransferable
import Foundation
import ImageIO
import Photos
import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct RoomFriendImageScope: Hashable, Sendable {
    let sessionID: UUID
    let peer: String
    let relationshipVersion: Int
}

struct RoomFriendImageSend: Sendable {
    let clientID: String
    let photo: RoomFriendPhoto
    let caption: String
    let replyTo: String?
}

struct RoomFriendImageRead: Decodable, Sendable {
    let image: RoomFriendImageDescriptor
    let base64: String

    func photo(matching expected: RoomFriendImageDescriptor) throws -> RoomFriendPhoto {
        let maximum = ((RoomFriendImageDescriptor.byteLimit + 2) / 3) * 4
        guard image == expected, image.isSupported, base64.utf8.count <= maximum,
              let jpeg = Data(base64Encoded: base64), jpeg.count == image.bytes,
              jpeg.base64EncodedString() == base64 else { throw RoomFriendPhoto.unreadable }
        return RoomFriendPhoto(jpeg: jpeg)
    }
}

struct RoomFriendPhoto: Transferable, Sendable {
    let jpeg: Data

    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(exportedContentType: .jpeg) { $0.jpeg }
        FileRepresentation(importedContentType: .image) { received in
            try normalize(received.file)
        }
    }

    static var unreadable: RoomServerError {
        RoomServerError(status: 0, message: String(localized: "This photo couldn’t be read."))
    }

    private static var tooLarge: RoomServerError {
        RoomServerError(status: 0, message: String(localized: "This photo is too large. Choose a smaller photo."))
    }

    @MainActor
    static func loadRecent(assetID: String) async throws -> Self {
        let status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        guard status == .authorized || status == .limited,
              let asset = PHAsset.fetchAssets(withLocalIdentifiers: [assetID], options: nil).firstObject,
              asset.mediaType == .image else { throw unreadable }
        let options = PHImageRequestOptions()
        options.deliveryMode = .highQualityFormat
        options.isNetworkAccessAllowed = true
        let data: Data? = await withCheckedContinuation { continuation in
            PHImageManager.default().requestImageDataAndOrientation(for: asset, options: options) { data, _, _, _ in
                continuation.resume(returning: data)
            }
        }
        try Task.checkCancellation()
        guard let data, !data.isEmpty else { throw unreadable }
        guard data.count <= 32 * 1024 * 1024 else { throw tooLarge }
        return try await normalize(data)
    }

    private static func normalize(_ data: Data) async throws -> Self {
        let noCache = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithData(data as CFData, noCache) else { throw unreadable }
        return try normalize(source)
    }

    private static func normalize(_ url: URL) throws -> Self {
        guard let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= 32 * 1024 * 1024 else {
            throw tooLarge
        }
        let noCache = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithURL(url as CFURL, noCache) else { throw unreadable }
        return try normalize(source)
    }

    private static func normalize(_ source: CGImageSource) throws -> Self {
        guard let type = CGImageSourceGetType(source) as String?,
              [UTType.jpeg, .png, .heic, .heif, .tiff, .webP, .gif].contains(where: { $0.identifier == type }),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0 else { throw unreadable }
        guard width <= 64_000_000 / height else { throw tooLarge }

        for dimension in [RoomFriendImageDescriptor.dimensionLimit, 1200, 900] {
            let options = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                           kCGImageSourceCreateThumbnailWithTransform: true,
                           kCGImageSourceThumbnailMaxPixelSize: dimension] as CFDictionary
            guard let photo = CGImageSourceCreateThumbnailAtIndex(source, 0, options) else { throw unreadable }
            for quality in [0.82, 0.62, 0.42] {
                let result = NSMutableData()
                guard let destination = CGImageDestinationCreateWithData(result, UTType.jpeg.identifier as CFString, 1, nil) else {
                    throw unreadable
                }
                CGImageDestinationAddImage(destination, photo, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
                guard CGImageDestinationFinalize(destination) else { throw unreadable }
                if result.length <= RoomFriendImageDescriptor.byteLimit {
                    return Self(jpeg: result as Data)
                }
            }
        }
        throw tooLarge
    }

    func preview(matching expected: RoomFriendImageDescriptor) throws -> UIImage {
        guard let source = CGImageSourceCreateWithData(jpeg as CFData, nil),
              CGImageSourceGetType(source) as String? == UTType.jpeg.identifier,
              CGImageSourceGetCount(source) == 1,
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              properties[kCGImagePropertyPixelWidth] as? Int == expected.width,
              properties[kCGImagePropertyPixelHeight] as? Int == expected.height,
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { throw Self.unreadable }
        return UIImage(cgImage: image)
    }
}

struct RoomFriendPhotoPreview: View {
    let photo: RoomFriendPhoto?
    let image: UIImage?
    let error: String?
    let retry: () -> Void

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if let image {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFit()
                        .accessibilityLabel("Photo")
                        .accessibilityIdentifier("room-friend-photo-preview")
                } else if let error {
                    ContentUnavailableView {
                        Label("Photo unavailable", systemImage: "photo")
                    } description: {
                        Text(error)
                    } actions: {
                        Button("Retry", action: retry)
                            .accessibilityIdentifier("room-friend-photo-retry")
                    }
                } else {
                    ProgressView().accessibilityLabel("Loading photo")
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding()
            .background(RoomTheme.page)
            .navigationTitle("Photo")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }
                }
                if let photo, image != nil {
                    ToolbarItem(placement: .primaryAction) {
                        ShareLink(item: photo, preview: SharePreview(Text("Photo"))) {
                            Label("Share photo", systemImage: "square.and.arrow.up")
                        }
                        .accessibilityIdentifier("room-friend-photo-share")
                    }
                }
            }
        }
    }
}

/// A fresh selection owns both identifiers. Retries resume the same upload and send.
struct RoomDirectFile: Sendable {
    let id = UUID().uuidString.lowercased()
    let clientID = UUID().uuidString.lowercased()
    let name: String
    let mime: String
    let data: Data
    var caption: String?
    var replyID: String?

    static func read(_ url: URL) throws -> RoomDirectFile {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        let limit = RoomFriendMediaFile.maximumBytes
        let expected = try handle.seekToEnd()
        try handle.seek(toOffset: 0)
        guard expected > 0, expected <= limit, url.lastPathComponent.utf16.count <= 180 else {
            throw RoomServerError(status: 400, message: String(localized: "Choose a nonempty file up to 16 MB with a shorter name."))
        }
        var data = Data()
        while let part = try handle.read(upToCount: min(65536, limit + 1 - data.count)), !part.isEmpty {
            data.append(part)
            if data.count > limit { throw CocoaError(.fileReadTooLarge) }
        }
        guard data.count == expected else { throw CocoaError(.fileReadCorruptFile) }
        let type = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType
        return RoomDirectFile(name: url.lastPathComponent, mime: type ?? "application/octet-stream", data: data)
    }
}

private struct RoomFileDetails: View {
    let name: String
    let bytes: Int
    let icon: String
    var download = true

    private var ext: String { (name as NSString).pathExtension.uppercased() }
    private var style: (String, Color) {
        switch ext {
        case "PDF": ("doc.richtext", .red)
        case "ZIP", "7Z", "GZ", "TAR": ("doc.zipper", .orange)
        case "CSV", "XLS", "XLSX": ("tablecells", .green)
        case "JS", "TS", "SWIFT", "JSON", "HTML", "PY", "CSS": ("chevron.left.forwardslash.chevron.right", .indigo)
        default: (icon, .blue)
        }
    }
    var body: some View {
        HStack(spacing: 11) {
            Image(systemName: style.0).font(.title3)
                .foregroundStyle(style.1).frame(width: 40, height: 44)
                .background(style.1.opacity(0.11), in: .rect(cornerRadius: 11))
            VStack(alignment: .leading, spacing: 3) {
                Text(name).font(.subheadline.weight(.semibold)).lineLimit(2).truncationMode(.middle)
                HStack(spacing: 4) {
                    if !ext.isEmpty && ext.count <= 10 { Text(verbatim: ext + " ·") }
                    Text(Int64(bytes), format: .byteCount(style: .file))
                }.font(.caption).foregroundStyle(.secondary)
            }
            if download { Image(systemName: "arrow.down.to.line").foregroundStyle(.secondary) }
        }
        .padding(11)
        .background(Color(uiColor: .secondarySystemBackground), in: .rect(cornerRadius: 16))
    }
}

private func roomThumbnail(_ source: CGImageSource?) -> CGImage? {
    guard let source else { return nil }
    return CGImageSourceCreateThumbnailAtIndex(source, 0, [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 1024
    ] as CFDictionary)
}

struct RoomPendingMediaRow: View {
    let item: RoomStore.PendingMedia
    let retry: () -> Void
    let discard: () -> Void
    @State private var image: UIImage?

    var body: some View {
        VStack(alignment: .trailing, spacing: 5) {
            if let image {
                RoomInlinePhoto(image: image).accessibilityLabel("Pending photo")
            } else {
                RoomFileDetails(name: item.file.name, bytes: item.file.data.count, icon: "doc", download: false)
            }
            if let caption = item.file.caption, !caption.isEmpty { Text(caption).roomMessageBubble(isMine: true) }
            if let progress = item.progress {
                ProgressView(value: progress > 0 && progress < 1 ? progress : nil)
                    .frame(maxWidth: 190, alignment: .trailing).controlSize(.small)
            } else {
                if let failure = item.failure { Text(failure).font(.footnote).foregroundStyle(.secondary) }
                HStack {
                    if item.failure != nil {
                        Button("Retry sending", action: retry).accessibilityIdentifier("room-media-retry")
                    } else {
                        Text("Queued").foregroundStyle(.secondary)
                    }
                    Button("Remove attachment", role: .destructive, action: discard).accessibilityIdentifier("room-media-discard")
                }.font(.footnote).frame(minHeight: 44)
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("room-media-pending")
        .task(id: item.id) {
            guard item.file.mime.hasPrefix("image/") else { return }
            let bytes = item.file.data
            let cg = await Task.detached { roomThumbnail(CGImageSourceCreateWithData(bytes as CFData, nil)) }.value
            if !Task.isCancelled, let cg { image = UIImage(cgImage: cg) }
        }
    }
}

struct RoomDirectFileLabel: View {
    let file: RoomFriendMediaFile
    let preview: ((RoomFriendMediaFile) async throws -> URL)?
    @State private var thumbnail: UIImage?
    @State private var failed = false

    var body: some View {
        Group {
            if let thumbnail {
                RoomInlinePhoto(image: thumbnail)
                    .overlay {
                        if file.type == "video" {
                            Image(systemName: "play.fill").foregroundStyle(.white).padding(13).background(.black.opacity(0.55), in: .circle)
                        }
                    }
                    .accessibilityLabel(file.name)
                    .accessibilityValue(file.type == "image" ? Text("Photo") : Text(verbatim: file.name))
            } else if file.type == "image" && !failed && preview != nil {
                ProgressView().frame(width: 184, height: 138)
                    .background(Color(uiColor: .secondarySystemBackground), in: .rect(cornerRadius: 17))
                    .accessibilityLabel(file.name)
            } else {
                RoomFileDetails(name: file.name, bytes: file.bytes, icon: file.icon)
            }
        }
        .task(id: file) {
            guard file.type == "image" || (file.type == "video" && file.bytes <= 4 * 1024 * 1024),
                  thumbnail == nil, let preview else { return }
            do {
                let url = try await preview(file)
                defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
                try Task.checkCancellation()
                let image: CGImage?
                if file.type == "image" {
                    image = await Task.detached { roomThumbnail(CGImageSourceCreateWithURL(url as CFURL, nil)) }.value
                } else {
                    let generator = AVAssetImageGenerator(asset: AVURLAsset(url: url))
                    generator.appliesPreferredTrackTransform = true
                    generator.maximumSize = CGSize(width: 1024, height: 1024)
                    image = try await generator.image(at: .zero).image
                }
                if !Task.isCancelled, let image { thumbnail = UIImage(cgImage: image) }
                else if !Task.isCancelled { failed = true }
            } catch { if !Task.isCancelled { failed = true } }
        }
    }
}

/// Start the verified local audio only after a play gesture. Quick Look remains available for export.
struct RoomAudioMessage: View {
    let file: RoomFriendMediaFile
    let load: (RoomFriendMediaFile) async throws -> URL
    let open: () -> Void
    @State private var player: AVAudioPlayer?
    @State private var playing = false
    @State private var loading = false
    @State private var failed = false

    var body: some View {
        HStack(spacing: 10) {
            Button {
                if let player {
                    if player.isPlaying { player.pause(); playing = false }
                    else { playing = player.play() }
                } else { loading = true }
            } label: {
                Group {
                    if loading { ProgressView() }
                    else { Image(systemName: playing ? "pause.fill" : "play.fill") }
                }
                .frame(width: 44, height: 44)
                .background(RoomTheme.accent.opacity(0.12), in: .circle)
            }
            .disabled(loading)
            .accessibilityLabel(playing ? "Pause audio" : "Play audio")
            .accessibilityIdentifier("room-media-audio-play")
            VStack(alignment: .leading, spacing: 4) {
                Text(file.name).font(.subheadline.weight(.semibold)).lineLimit(1).truncationMode(.middle)
                if let player {
                    TimelineView(.animation(minimumInterval: 0.25, paused: !playing)) { _ in
                        HStack {
                            ProgressView(value: player.currentTime, total: max(0.1, player.duration))
                            Text(Duration.seconds(player.duration).formatted(.time(pattern: .minuteSecond(padMinuteToLength: 1))))
                                .font(.caption.monospacedDigit())
                        }
                        .onChange(of: player.isPlaying) { _, active in playing = active }
                    }
                } else if failed {
                    Text("Couldn’t open attachment").font(.caption).foregroundStyle(.secondary)
                } else {
                    Text(Int64(file.bytes), format: .byteCount(style: .file)).font(.caption).foregroundStyle(.secondary)
                }
            }
            Button {
                player?.pause()
                playing = false
                open()
            } label: {
                Image(systemName: "arrow.down.to.line").frame(width: 44, height: 44)
            }
            .accessibilityLabel(file.name)
            .accessibilityIdentifier("room-friend-media-open-\(file.id)")
        }
        .buttonStyle(.plain)
        .padding(8)
        .frame(maxWidth: 290)
        .background(Color(uiColor: .secondarySystemBackground), in: .rect(cornerRadius: 17))
        .task(id: loading) {
            guard loading else { return }
            defer { loading = false }
            do {
                let url = try await load(file)
                defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
                let bytes = try await Task.detached { try Data(contentsOf: url) }.value
                try Task.checkCancellation()
                let audio = try AVAudioPlayer(data: bytes)
                guard audio.play() else { throw CocoaError(.fileReadUnknown) }
                player = audio
                playing = true
                failed = false
            } catch { if !Task.isCancelled { failed = true } }
        }
        .onDisappear { player?.stop(); playing = false; player = nil }
    }
}

struct RoomChatLinkLabel: View {
    let url: URL

    var body: some View {
        let host = url.host() ?? url.absoluteString
        let map = ["maps.apple.com", "maps.google.com", "maps.app.goo.gl", "www.openstreetmap.org",
                   "uri.amap.com", "map.baidu.com"].contains(host) ||
            (["www.google.com", "google.com"].contains(host) && (url.path == "/maps" || url.path.hasPrefix("/maps/")))
        let place = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first {
            ["q", "query", "address", "ll"].contains($0.name)
        }?.value
        HStack {
            Image(systemName: map ? "mappin.and.ellipse" : "globe")
            VStack(alignment: .leading, spacing: 3) {
                if map, let place, !place.isEmpty {
                    Text(verbatim: place).font(.subheadline.weight(.semibold)).lineLimit(2)
                    Text(verbatim: host).font(.caption).opacity(0.8)
                } else { Text(verbatim: host) }
            }
        }.frame(minHeight: 44)
    }
}

struct RoomInlinePhoto: View {
    let image: UIImage

    var body: some View {
        Image(uiImage: image).resizable().scaledToFit()
            .frame(maxWidth: 310, maxHeight: 410)
            .clipShape(.rect(cornerRadius: 17, style: .continuous))
            .contentShape(.rect(cornerRadius: 17))
    }
}

struct RoomDirectPhotoLabel: View {
    let descriptor: RoomFriendImageDescriptor
    let load: () async throws -> RoomFriendPhoto
    @State private var thumbnail: UIImage?

    var body: some View {
        Group {
            if let thumbnail {
                RoomInlinePhoto(image: thumbnail)
            } else {
                Label("Open photo", systemImage: "photo")
                    .frame(minHeight: 44).padding(.horizontal, 14)
                    .background(Color(uiColor: .secondarySystemBackground), in: .rect(cornerRadius: 20))
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Open photo")
        .task(id: descriptor) {
            thumbnail = nil
            guard let photo = try? await load(), !Task.isCancelled else { return }
            thumbnail = try? photo.preview(matching: descriptor)
        }
    }
}
