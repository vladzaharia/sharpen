import CoreText
import SwiftUI

// The colors, the heading and the cut, for every widget and for the watch.

enum FacePaint: Sendable {
    /// No paint: the words stand on the ground over one line.
    case accent, plan, workout, snow, steel, bare

    var color: Color {
        switch self {
        case .accent, .bare: FaceStyle.accent
        case .plan: Color(red: 127 / 255, green: 214 / 255, blue: 247 / 255)
        case .workout: Color(red: 18 / 255, green: 235 / 255, blue: 201 / 255)
        case .snow: FaceStyle.words
        case .steel: Color(red: 29 / 255, green: 37 / 255, blue: 42 / 255)
        }
    }

    /// Steel is no color to write in.
    var bright: Color { self == .steel ? FaceStyle.accent : color }
}

enum FaceStyle {
    static let ground = Color(red: 11 / 255, green: 15 / 255, blue: 18 / 255)
    static let words = Color(red: 243 / 255, green: 247 / 255, blue: 248 / 255)
    static let button = Color(red: 32 / 255, green: 40 / 255, blue: 45 / 255)
    static let unlit = Color(red: 43 / 255, green: 53 / 255, blue: 59 / 255)
    #if STRIDE
        static let accent = Color(red: 20 / 255, green: 214 / 255, blue: 1)
        static let weekday = FacePaint.plan.color
    #else
        static let accent = Color(red: 1, green: 80 / 255, blue: 100 / 255)
        static let weekday = Color(red: 1, green: 125 / 255, blue: 139 / 255)
    #endif

    /// The cut rises to the right by five degrees, and everything on it does too.
    static let slope: CGFloat = 0.0875
}

/// The heading typeface. Its outlines are drawn here, because the process that
/// shows a widget need not have this app's typeface.
enum Archivo {
    private final class Token {}
    static var bundle: Bundle { Bundle(for: Token.self) }

    private static let registered: Void = {
        guard let url = bundle.url(forResource: "archivo", withExtension: "ttf") else { return }
        CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
    }()

    static func font(_ size: CGFloat, weight: Int, width: Int) -> CTFont {
        _ = registered
        let axes = [0x7767_6874: weight, 0x7764_7468: width]
        let descriptor = CTFontDescriptorCreateWithAttributes(
            [kCTFontNameAttribute: "Archivo-SemiBold", kCTFontVariationAttribute: axes] as CFDictionary)
        return CTFontCreateWithFontDescriptor(descriptor, size, nil)
    }
}

/// A word, and the smaller part that qualifies it, such as the half of the day.
struct Phrase: Equatable, Sendable {
    struct Part: Equatable, Sendable {
        let text: String
        var small = false
    }

    var parts: [Part]
    var spoken: String

    init(_ text: String) {
        parts = [Part(text: text)]
        spoken = text
    }
}

/// Outlined words that take less room before they are cut short.
struct Lettering: View {
    private let shape: Outline
    private let spoken: String
    @Environment(\.redactionReasons) private var redaction

    /// `minor` is the size of the small part of a phrase beside the rest of it.
    init(
        _ phrase: Phrase, size: CGFloat, weight: Int = 900, width: Int = 62, tracking: CGFloat = -0.005,
        minor: CGFloat = 0.36
    ) {
        shape = Outline(phrase.parts, size: size, weight: weight, width: width, tracking: tracking, minor: minor)
        spoken = phrase.spoken
    }

    init(_ text: String, size: CGFloat, weight: Int = 900, width: Int = 62, tracking: CGFloat = -0.005) {
        self.init(Phrase(text), size: size, weight: weight, width: width, tracking: tracking)
    }

    var natural: CGFloat { shape.width }

    /// Words hidden on a locked phone are not read out either.
    static func label(_ spoken: String, hidden: Bool) -> String { hidden ? "" : spoken }

    var body: some View {
        Group {
            if redaction.isEmpty {
                shape
            } else {
                shape.hidden().overlay { RoundedRectangle(cornerRadius: 4).opacity(0.3) }
            }
        }
        .alignmentGuide(.firstTextBaseline) { $0.height * Outline.baseline / Outline.line }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Self.label(spoken, hidden: !redaction.isEmpty))
        .accessibilityAddTraits(.isStaticText)
    }
}

private struct Outline: Shape {
    /// Capitals and figures fill the line, as on the pages.
    static let line: CGFloat = 0.72
    static let baseline: CGFloat = 0.703
    private static let least: CGFloat = 0.5

    let size: CGFloat
    let width: CGFloat
    private let text: Path
    private let short: Path?

    init(_ parts: [Phrase.Part], size: CGFloat, weight: Int, width axis: Int, tracking: CGFloat, minor: CGFloat) {
        self.size = size
        let string = NSMutableAttributedString()
        for part in parts {
            string.append(NSAttributedString(string: part.text, attributes: [
                NSAttributedString.Key(kCTFontAttributeName as String): Archivo.font(
                    part.small ? size * minor : size, weight: part.small ? 800 : weight, width: part.small ? 75 : axis),
                NSAttributedString.Key(kCTKernAttributeName as String): tracking * size,
            ]))
        }
        let line = CTLineCreateWithAttributedString(string)
        width = max(1, CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil)) - tracking * size)
        text = Self.path(line, size: size)
        // The longest names are one word on a small face.
        if string.length > 18 {
            let attributes = string.attributes(at: 0, effectiveRange: nil)
            let dots = CTLineCreateWithAttributedString(NSAttributedString(string: "\u{2026}", attributes: attributes))
            short = CTLineCreateTruncatedLine(line, Double(width * 0.6), .end, dots).map { Self.path($0, size: size) }
        } else {
            short = nil
        }
    }

    private static func path(_ line: CTLine, size: CGFloat) -> Path {
        let result = CGMutablePath()
        for run in CTLineGetGlyphRuns(line) as? [CTRun] ?? [] {
            let count = CTRunGetGlyphCount(run)
            guard count > 0, let font = (CTRunGetAttributes(run) as NSDictionary)[kCTFontAttributeName] else { continue }
            var glyphs = [CGGlyph](repeating: 0, count: count)
            var points = [CGPoint](repeating: .zero, count: count)
            CTRunGetGlyphs(run, CFRange(), &glyphs)
            CTRunGetPositions(run, CFRange(), &points)
            for (glyph, point) in zip(glyphs, points) {
                guard let outline = CTFontCreatePathForGlyph(font as! CTFont, glyph, nil) else { continue }
                result.addPath(
                    outline, transform: CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: point.x, ty: baseline * size))
            }
        }
        return Path(result)
    }

    private func scale(_ room: CGFloat) -> CGFloat { min(1, room / width) }

    func sizeThatFits(_ proposal: ProposedViewSize) -> CGSize {
        let scale = scale(max(1, proposal.width ?? width))
        return CGSize(width: width * scale, height: size * Self.line * scale)
    }

    func path(in rect: CGRect) -> Path {
        var scale = scale(rect.width)
        var drawn = text
        if scale < Self.least, let short {
            drawn = short
            scale = min(1, rect.width / (width * 0.6))
        }
        return drawn.applying(.init(translationX: rect.minX, y: rect.minY).scaledBy(x: scale, y: scale))
    }
}

// MARK: - The cut

struct Cut: Shape {
    var edge = false

    func path(in rect: CGRect) -> Path {
        let rise = rect.width * FaceStyle.slope
        return Path {
            if edge {
                $0.move(to: CGPoint(x: rect.minX, y: rect.maxY))
                $0.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - rise))
                return
            }
            $0.move(to: rect.origin)
            $0.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
            $0.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - rise))
            $0.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
            $0.closeSubpath()
        }
    }
}

extension View {
    /// Everything on the cut leans with it, from the left edge of the face.
    func sloped() -> some View {
        transformEffect(CGAffineTransform(a: 1, b: -FaceStyle.slope, c: 0, d: 1, tx: 0, ty: 0))
    }
}
