import CoreGraphics
import SwiftUI

/// The cat's outline with its eyes cut out, for the Lock Screen, where a
/// widget draws in one colour: the same shape as the app's cat
/// (open-bot-avatar's gallery cat, `BotAvatar.tsx`), from its own path.
struct CatGlyph: Shape {
    func path(in rect: CGRect) -> Path {
        let unit = Self.unit
        let box = unit.boundingBoxOfPath
        guard box.width > 0, box.height > 0 else { return Path() }
        let scale = min(rect.width / box.width, rect.height / box.height)
        var fit = CGAffineTransform(translationX: rect.midX - box.midX * scale, y: rect.midY - box.midY * scale)
            .scaledBy(x: scale, y: scale)
        return Path(unit.copy(using: &fit) ?? unit)
    }

    /// The avatar definition's body, in its 100 × 100 box.
    private static let body = "M50 23C68 23 82 30 82 45C82 58 68 65 50 65C32 65 18 58 18 45C18 30 32 23 50 23ZM24 42C21 32 20 22 22 15C23 11 26 10 29 12C34 16 39 21 44 28L36 42ZM64 42L56 28C61 21 66 16 71 12C74 10 77 11 78 15C80 22 79 32 76 42ZM38 56L62 56C70 56 74 66 74 76C74 83 70 86 63 86L37 86C30 86 26 83 26 76C26 66 30 56 38 56ZM70 72C77 74 81 70 80 64C79 60 81 57 84 58C87 59 88.5 63 88 68C87 77 80 83 70 81Z"

    /// The definition's eyes: 17 apart, centred on (50, 43).
    private static let eyes: CGPath = {
        let eyes = CGMutablePath()
        for x in [41.5, 58.5] {
            eyes.addEllipse(in: CGRect(x: x - 2.6, y: 43 - 3.9, width: 5.2, height: 7.8))
        }
        return eyes
    }()

    private static let unit: CGPath = {
        let outline = parse(body).normalized(using: .winding)
        return outline.subtracting(eyes, using: .winding)
    }()

    /// The path's commands: absolute M, L, C and Z, all the cat uses.
    private static func parse(_ d: String) -> CGPath {
        var tokens: [String] = []
        var number = ""
        func flush() {
            if !number.isEmpty { tokens.append(number); number = "" }
        }
        for ch in d {
            if ch.isLetter {
                flush()
                tokens.append(String(ch))
            } else if ch == " " || ch == "," {
                flush()
            } else if ch == "-" {
                flush()
                number = "-"
            } else {
                number.append(ch)
            }
        }
        flush()

        let path = CGMutablePath()
        var i = 0
        var command = "M"
        func value() -> CGFloat {
            defer { i += 1 }
            return i < tokens.count ? CGFloat(Double(tokens[i]) ?? 0) : 0
        }
        func point() -> CGPoint {
            let x = value()
            return CGPoint(x: x, y: value())
        }
        while i < tokens.count {
            if let first = tokens[i].first, first.isLetter {
                command = tokens[i]
                i += 1
                if command == "Z" {
                    path.closeSubpath()
                    continue
                }
            }
            switch command {
            case "M":
                path.move(to: point())
                command = "L"
            case "L":
                path.addLine(to: point())
            case "C":
                let c1 = point()
                let c2 = point()
                path.addCurve(to: point(), control1: c1, control2: c2)
            default:
                i += 1
            }
        }
        return path
    }
}
