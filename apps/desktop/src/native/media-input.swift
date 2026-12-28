// One local conversion per process. No paths from the message, network, or asset downloads.
import Foundation
import CoreGraphics
import ImageIO
import Vision
import AVFoundation
#if compiler(>=6.2)
import Speech
#endif

struct Material: Encodable {
    var data: Data?
    var width: Int?
    var height: Int?
    var text: String?
    var page: Int?
    var pages: Int?
    var locale: String?
    var seconds: Double?
}

enum Failure: Error { case unavailable }

func picture(_ image: CGImage, ocr: Bool) throws -> Material {
    if ocr {
        let request = VNRecognizeTextRequest()
        request.recognitionLanguages = ["zh-Hans", "en-US"]
        request.recognitionLevel = .accurate
        try VNImageRequestHandler(cgImage: image).perform([request])
        let text = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
        guard !text.isEmpty else { throw Failure.unavailable }
        return Material(text: String(text.prefix(8000)))
    }
    for (edge, quality) in [(1920, 0.9), (1600, 0.76), (1024, 0.58)] {
        let scale = min(1, CGFloat(edge) / CGFloat(max(image.width, image.height)))
        let w = max(1, Int(CGFloat(image.width) * scale)), h = max(1, Int(CGFloat(image.height) * scale))
        guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { throw Failure.unavailable }
        let box = CGRect(x: 0, y: 0, width: w, height: h)
        ctx.setFillColor(gray: 1, alpha: 1)
        ctx.fill(box)
        ctx.interpolationQuality = .high
        ctx.draw(image, in: box)
        let data = NSMutableData()
        guard let out = CGImageDestinationCreateWithData(data, "public.jpeg" as CFString, 1, nil),
              let bitmap = ctx.makeImage() else { throw Failure.unavailable }
        CGImageDestinationAddImage(out, bitmap, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        if CGImageDestinationFinalize(out), data.length <= 1_048_576 {
            return Material(data: data as Data, width: w, height: h)
        }
    }
    throw Failure.unavailable
}

func image(_ bytes: Data, ocr: Bool) throws -> Material {
    guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
          let type = CGImageSourceGetType(source) as String?,
          ["public.png", "public.jpeg", "com.compuserve.gif", "org.webmproject.webp", "public.heic", "public.heif"].contains(type),
          let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let w = info[kCGImagePropertyPixelWidth] as? Int, let h = info[kCGImagePropertyPixelHeight] as? Int,
          w > 0, h > 0, w <= 40_000_000 / h,
          let bitmap = CGImageSourceCreateThumbnailAtIndex(source, 0, [
              kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
              kCGImageSourceThumbnailMaxPixelSize: min(max(w, h), 1920)
          ] as CFDictionary) else { throw Failure.unavailable }
    return try picture(bitmap, ocr: ocr)
}

// Render only the leading pages. CGPDF drawing does not run document actions or open links.
func pdf(_ bytes: Data, ocr: Bool) throws -> [Material] {
    guard let provider = CGDataProvider(data: bytes as CFData), let doc = CGPDFDocument(provider),
          doc.isUnlocked, doc.allowsCopying, doc.numberOfPages > 0 else { throw Failure.unavailable }
    return try (1...min(doc.numberOfPages, 3)).map { index in
        guard let page = doc.page(at: index) else { throw Failure.unavailable }
        let rect = page.getBoxRect(.cropBox)
        let ratio = rect.width / rect.height
        guard ratio.isFinite, ratio > 0.01, ratio < 100 else { throw Failure.unavailable }
        let rotated = page.rotationAngle % 180 != 0
        let aspect = rotated ? 1 / ratio : ratio
        let width = Int(min(1, aspect) * 1600), height = Int(min(1, 1 / aspect) * 1600)
        guard let ctx = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { throw Failure.unavailable }
        let box = CGRect(x: 0, y: 0, width: width, height: height)
        ctx.setFillColor(gray: 1, alpha: 1)
        ctx.fill(box)
        // getDrawingTransform fits large pages but does not upscale small ones.
        // Work in page points first, then map that rectangle to the full bitmap.
        let points = CGRect(x: 0, y: 0, width: rotated ? rect.height : rect.width, height: rotated ? rect.width : rect.height)
        ctx.scaleBy(x: box.width / points.width, y: box.height / points.height)
        ctx.concatenate(page.getDrawingTransform(.cropBox, rect: points, rotate: 0, preserveAspectRatio: true))
        ctx.drawPDFPage(page)
        guard let bitmap = ctx.makeImage() else { throw Failure.unavailable }
        var result = (try? picture(bitmap, ocr: ocr)) ?? Material()
        result.page = index
        result.pages = doc.numberOfPages
        return result
    }
}

#if compiler(>=6.2)
@available(macOS 26.0, *)
func speech(_ url: URL, language: String) async throws -> Material {
    let file = try AVAudioFile(forReading: url)
    guard SpeechTranscriber.isAvailable, file.length > 0, Double(file.length) / file.fileFormat.sampleRate <= 120,
          let locale = await SpeechTranscriber.installedLocales.first(where: { $0.identifier == language })
    else { throw Failure.unavailable }
    let transcriber = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [])
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    try await analyzer.start(inputAudioFile: file, finishAfterFile: true)
    var text = ""
    for try await result in transcriber.results { text += String(result.text.characters) }
    guard !text.isEmpty else { throw Failure.unavailable }
    return Material(text: String(text.prefix(8000)), locale: locale.identifier)
}
#endif

@available(macOS 13.0, *)
func video(_ bytes: Data, ocr: Bool) async throws -> [Material] {
    // Only self-contained ISO media. Do not let an attachment load a playlist or external references.
    guard bytes.count > 12, bytes[4..<8] == Data("ftyp".utf8) else { throw Failure.unavailable }
    let url = URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent("input.mp4")
    try bytes.write(to: url, options: .withoutOverwriting)
    defer { try? FileManager.default.removeItem(at: url) }
    let asset = AVURLAsset(url: url, options: [AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue])
    let duration = try await asset.load(.duration).seconds
    guard duration.isFinite, duration > 0 else { throw Failure.unavailable }
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.requestedTimeToleranceBefore = .zero
    generator.requestedTimeToleranceAfter = .zero
    generator.maximumSize = CGSize(width: 1280, height: 1280)
    var frames = [Material]()
    for fraction in duration < 2 ? [0.5] : [0.15, 0.5, 0.85] {
        let time = CMTime(seconds: duration * fraction, preferredTimescale: 600)
        guard let frame = try? await generator.image(at: time), var item = try? picture(frame.image, ocr: ocr) else { continue }
        item.seconds = frame.actualTime.seconds
        frames.append(item)
    }
    return frames
}

func convert() async throws -> [Material] {
    let args = CommandLine.arguments
    let bytes = FileHandle.standardInput.readDataToEndOfFile()
    guard bytes.count <= 20 * 1_048_576, args.count == 3 else { throw Failure.unavailable }
    switch args[1] {
    case "image": return [try image(bytes, ocr: args[2] == "ocr")]
    case "video":
        if #available(macOS 13.0, *) { return try await video(bytes, ocr: args[2] == "ocr") }
        throw Failure.unavailable
    case "pdf": return try pdf(bytes, ocr: args[2] == "ocr")
    #if compiler(>=6.2)
    case "audio":
        if #available(macOS 26.0, *) {
            let url = URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent("input.audio")
            try bytes.write(to: url, options: .withoutOverwriting)
            defer { try? FileManager.default.removeItem(at: url) }
            return [try await speech(url, language: args[2])]
        }
        throw Failure.unavailable
    #endif
    default: throw Failure.unavailable
    }
}

do {
    let result = try await convert()
    FileHandle.standardOutput.write(try JSONEncoder().encode(result))
} catch { exit(1) }
