import Foundation
import Vision
import ImageIO

guard CommandLine.arguments.count > 1 else {
    fputs("Usage: vision_ocr <image_path>\n", stderr)
    exit(1)
}

let imagePath = CommandLine.arguments[1]
let imageUrl = URL(fileURLWithPath: imagePath)

guard let imgSource = CGImageSourceCreateWithURL(imageUrl as CFURL, nil),
      let cgImage = CGImageSourceCreateImageAtIndex(imgSource, 0, nil) else {
    fputs("Failed to load CGImage: \(imagePath)\n", stderr)
    exit(2)
}

func recognize() throws -> [VNRecognizedTextObservation] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    if #available(macOS 13.0, *) {
        request.automaticallyDetectsLanguage = true
    } else {
        request.recognitionLanguages = ["en-US", "zh-Hans", "zh-Hant", "ja-JP"]
    }
    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    try handler.perform([request])
    return request.results ?? []
}

let observations: [VNRecognizedTextObservation]
do {
    observations = try recognize()
} catch {
    fputs("Vision OCR error: \(error.localizedDescription)\n", stderr)
    exit(3)
}

if observations.isEmpty {
    print("")
    exit(0)
}

struct LineItem {
    let text: String
    let top: CGFloat    // 0 at top, 1 at bottom
    let bottom: CGFloat
    let left: CGFloat
    let height: CGFloat
}

var lines: [LineItem] = []
for obs in observations {
    guard let candidate = obs.topCandidates(1).first else { continue }
    let str = candidate.string.trimmingCharacters(in: .whitespacesAndNewlines)
    if str.isEmpty { continue }
    let box = obs.boundingBox
    let top = 1.0 - (box.origin.y + box.size.height)
    let bottom = 1.0 - box.origin.y
    lines.append(LineItem(text: str, top: top, bottom: bottom, left: box.origin.x, height: box.size.height))
}

lines.sort { a, b in
    if abs(a.top - b.top) > min(a.height, b.height) * 0.55 {
        return a.top < b.top
    }
    return a.left < b.left
}

var paragraphs: [String] = []
var current: [String] = []
var prevBottom: CGFloat? = nil
var avgHeight: CGFloat = 0.022

for line in lines {
    if line.height > 0.004 {
        avgHeight = avgHeight * 0.7 + line.height * 0.3
    }
    if let pb = prevBottom, (line.top - pb) > avgHeight * 0.68 {
        if !current.isEmpty {
            paragraphs.append(current.joined(separator: " "))
            current.removeAll()
        }
    }
    current.append(line.text)
    prevBottom = line.bottom
}
if !current.isEmpty {
    paragraphs.append(current.joined(separator: " "))
}

// Heal broken English hyphenated line-wraps (e.g. "transform- ation" -> "transformation")
let cleaned = paragraphs.map { p in
    p.replacingOccurrences(of: #"([A-Za-z])-\s+([a-z])"#, with: "$1$2", options: .regularExpression)
}

print(cleaned.joined(separator: "\n\n"))
