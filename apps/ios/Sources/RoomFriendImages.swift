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
    let clientID = UUID().uuidString.lowercased()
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
        let noCache = [kCGImageSourceShouldCache: false] as CFDictionary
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

/// Render a bounded preview only for small images. Other files open on demand.
struct RoomDirectFileLabel: View {
    let file: RoomFriendMediaFile
    let preview: ((RoomFriendMediaFile) async throws -> URL)?
    @State private var thumbnail: UIImage?

    var body: some View {
        Group {
            if let thumbnail {
                RoomInlinePhoto(image: thumbnail)
                    .accessibilityLabel(file.name)
            } else {
                HStack(spacing: 10) {
                    Image(systemName: file.icon).font(.title3)
                        .foregroundStyle(.indigo).frame(width: 40, height: 40)
                        .background(.indigo.opacity(0.11), in: .circle)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(file.name).font(.subheadline.weight(.semibold)).lineLimit(2).truncationMode(.middle)
                        Text(Int64(file.bytes), format: .byteCount(style: .file)).font(.caption).foregroundStyle(.secondary)
                    }
                    Image(systemName: "arrow.down.circle").font(.title3).foregroundStyle(.secondary)
                }
                .padding(12)
                .background(Color(uiColor: .secondarySystemBackground), in: .rect(cornerRadius: 20))
            }
        }
        .task(id: file.id) {
            guard file.type == "image", file.bytes <= 2 * 1024 * 1024, thumbnail == nil,
                  let url = try? await preview?(file) else { return }
            defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
            let image = await Task.detached {
                guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return Optional<CGImage>.none }
                return CGImageSourceCreateThumbnailAtIndex(source, 0, [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                    kCGImageSourceThumbnailMaxPixelSize: 660
                ] as CFDictionary)
            }.value
            if !Task.isCancelled, let image { thumbnail = UIImage(cgImage: image) }
        }
    }
}

/// Bounds the crop for very tall screenshots and panoramas. Tapping opens the full image.
struct RoomInlinePhoto: View {
    let image: UIImage

    var body: some View {
        let aspect = min(1.65, max(0.64, image.size.width / max(1, image.size.height)))
        let shape = RoundedRectangle(cornerRadius: 20, style: .continuous)
        Color(uiColor: .secondarySystemBackground)
            .aspectRatio(aspect, contentMode: .fit)
            .frame(maxWidth: min(242, 260 * aspect))
            .overlay { Image(uiImage: image).resizable().scaledToFill() }
            .clipShape(shape)
            .overlay { shape.strokeBorder(Color.primary.opacity(0.09), lineWidth: 0.5) }
            .contentShape(shape)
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
