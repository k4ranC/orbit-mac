// Lens's wardrobe: lifts the piece of clothing out of a photo with macOS's own subject lift (Vision, on this Mac, no
// network) and lays it on one plain backdrop, square and centred, so every piece in the closet looks the same.
//   cutout <in> <out.jpg> [size] [backdrop hex]
// Prints one line of JSON: {"ok":true,"subjects":n,"cover":0.42} or {"ok":false,"error":"..."}. Exit 2: no subject found.
import AppKit
import CoreImage
import Foundation
import Vision

func say(_ o: [String: Any], _ code: Int32) -> Never {
  if let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) { print(s) }
  exit(code)
}

@main
struct Cutout {
  static func main() {
    let a = CommandLine.arguments
    guard a.count >= 3 else { say(["ok": false, "error": "usage: cutout <in> <out.jpg> [size] [hex]"], 1) }
    let side = a.count > 3 ? max(256, min(2048, Int(a[3]) ?? 1200)) : 1200
    let hex = a.count > 4 ? a[4] : "f3f1ec"
    guard let src = CIImage(contentsOf: URL(fileURLWithPath: a[1]), options: [.applyOrientationProperty: true]) else {
      say(["ok": false, "error": "That is not a picture this Mac can read"], 1)
    }
    let req = VNGenerateForegroundInstanceMaskRequest()
    let handler = VNImageRequestHandler(ciImage: src, options: [:])
    do { try handler.perform([req]) } catch { say(["ok": false, "error": "Subject lift failed: \(error.localizedDescription)"], 1) }
    guard let obs = req.results?.first, !obs.allInstances.isEmpty else { say(["ok": false, "error": "No piece of clothing stood out in that photo"], 2) }

    // which subjects: the one under the middle of the photo (the piece being shown), else the biggest
    let mask = obs.instanceMask
    CVPixelBufferLockBaseAddress(mask, .readOnly)
    let w = CVPixelBufferGetWidth(mask), h = CVPixelBufferGetHeight(mask), row = CVPixelBufferGetBytesPerRow(mask)
    let px = CVPixelBufferGetBaseAddress(mask)!.assumingMemoryBound(to: UInt8.self)
    var count = [Int: Int]()
    for y in 0..<h { for x in 0..<w { let v = Int(px[y * row + x]); if v > 0 { count[v, default: 0] += 1 } } }
    var middle = [Int: Int]()
    for y in (h * 2 / 5)..<(h * 3 / 5) { for x in (w * 2 / 5)..<(w * 3 / 5) { let v = Int(px[y * row + x]); if v > 0 { middle[v, default: 0] += 1 } } }
    CVPixelBufferUnlockBaseAddress(mask, .readOnly)
    let pick = (middle.max { $0.value < $1.value } ?? count.max { $0.value < $1.value })!.key
    let total = Double(w * h), cover = Double(count[pick] ?? 0) / total

    let cut: CVPixelBuffer
    do { cut = try obs.generateMaskedImage(ofInstances: IndexSet(integer: pick), from: handler, croppedToInstancesExtent: true) }
    catch { say(["ok": false, "error": "Could not cut it out: \(error.localizedDescription)"], 1) }
    let piece = CIImage(cvPixelBuffer: cut)

    // the backdrop, the piece centred with a margin, and a soft shadow under it
    var rgb: UInt64 = 0
    Scanner(string: hex).scanHexInt64(&rgb)
    let bg = CIColor(red: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255, blue: CGFloat(rgb & 255) / 255)
    let S = CGFloat(side), room = S * 0.84
    let k = min(room / piece.extent.width, room / piece.extent.height)
    let scaled = piece.transformed(by: CGAffineTransform(scaleX: k, y: k))
    let placed = scaled.transformed(by: CGAffineTransform(translationX: (S - scaled.extent.width) / 2 - scaled.extent.minX, y: (S - scaled.extent.height) / 2 - scaled.extent.minY))
    let shadow = placed.applyingFilter("CIColorMatrix", parameters: ["inputRVector": CIVector(x: 0, y: 0, z: 0, w: 0), "inputGVector": CIVector(x: 0, y: 0, z: 0, w: 0), "inputBVector": CIVector(x: 0, y: 0, z: 0, w: 0), "inputAVector": CIVector(x: 0, y: 0, z: 0, w: 0.22)])
      .applyingGaussianBlur(sigma: Double(S) * 0.012).transformed(by: CGAffineTransform(translationX: 0, y: -S * 0.008))
    let canvas = CIImage(color: bg).cropped(to: CGRect(x: 0, y: 0, width: S, height: S))
    let out = placed.composited(over: shadow.composited(over: canvas)).cropped(to: canvas.extent)

    let ctx = CIContext()
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
          let data = ctx.jpegRepresentation(of: out, colorSpace: space, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.8]) else {
      say(["ok": false, "error": "Could not save the picture"], 1)
    }
    do { try data.write(to: URL(fileURLWithPath: a[2]), options: .atomic) } catch { say(["ok": false, "error": "Could not save the picture: \(error.localizedDescription)"], 1) }
    say(["ok": true, "subjects": obs.allInstances.count, "cover": (cover * 100).rounded() / 100], 0)
  }
}
