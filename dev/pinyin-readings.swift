// Prints "codepoint<TAB>plain[<TAB>umlaut]" for every character of the CJK Unified Ideographs block
// that macOS can transliterate, using the system ICU transform. Run through dev/pinyin-data.mjs.
import Foundation

func spellings(_ character: String) -> [String] {
  guard let raw = character.applyingTransform(.mandarinToLatin, reverse: false) else { return [] }
  let scalars = Array(raw.decomposedStringWithCanonicalMapping.unicodeScalars)
  var plain = "", umlaut = ""
  var index = 0
  while index < scalars.count {
    let scalar = scalars[index]
    let next = index + 1 < scalars.count ? scalars[index + 1] : nil
    if next == Unicode.Scalar(0x0308) { plain += "u"; umlaut += "v"; index += 2; continue }
    if scalar.value >= 0x0300 && scalar.value <= 0x036F { index += 1; continue }
    let letter = String(scalar).lowercased()
    plain += letter; umlaut += letter; index += 1
  }
  let letters = { (value: String) in !value.isEmpty && value.allSatisfy { $0.isASCII && $0.isLetter } }
  guard letters(plain) else { return [] }
  return plain == umlaut ? [plain] : [plain, umlaut]
}

var lines: [String] = []
for codePoint in 0x4E00...0x9FFF {
  guard let scalar = Unicode.Scalar(UInt32(codePoint)) else { continue }
  let found = spellings(String(scalar))
  if found.isEmpty { continue }
  lines.append("\(codePoint)\t" + found.joined(separator: "\t"))
}
FileHandle.standardOutput.write((lines.joined(separator: "\n") + "\n").data(using: .utf8)!)
