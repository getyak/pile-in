import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation

@main
struct RoomQRDecoderTest {
    static func main() throws {
        let context = CIContext(options: [.useSoftwareRenderer: true])
        let white = CIImage(color: .white).cropped(to: CGRect(x: 0, y: 0, width: 800, height: 400))
        func png(_ image: CIImage) throws -> Data {
            guard let data = context.pngRepresentation(of: image, format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB()) else {
                throw RoomQRDecoder.ScanError.unreadable
            }
            return data
        }
        func code(_ payload: String, x: CGFloat) -> CIImage {
            let filter = CIFilter.qrCodeGenerator()
            filter.message = Data(payload.utf8)
            return filter.outputImage!.transformed(by: .init(scaleX: 8, y: 8))
                .transformed(by: .init(translationX: x, y: 80))
        }
        let payload = "AR-0000-0000-0001"
        let single = code(payload, x: 80).composited(over: white)
        let result = try RoomQRDecoder.decode(png(single))
        precondition(result == payload)
        do {
            _ = try RoomQRDecoder.decode(png(white))
            preconditionFailure("A blank photo must not be accepted")
        } catch RoomQRDecoder.ScanError.unreadable {}
        do {
            let pair = code("AR-0000-0000-0002", x: 480).composited(over: single)
            _ = try RoomQRDecoder.decode(png(pair))
            preconditionFailure("Two codes require a new selection")
        } catch RoomQRDecoder.ScanError.multipleCodes {}
        do {
            _ = try RoomQRDecoder.decode(Data(count: 12 * 1024 * 1024 + 1))
            preconditionFailure("Oversized input must be rejected before decoding")
        } catch RoomQRDecoder.ScanError.oversized {}
        print("QR photo checks passed")
    }
}
