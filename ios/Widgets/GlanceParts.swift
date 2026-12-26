import CoreText
import SwiftUI
import WidgetKit

/// How the system shows the face. A tinted or clear Home Screen takes the
/// ground away and keeps one color. StandBy takes the ground away and keeps ours.
enum FaceMode: Sendable {
    case full, tinted, bare
}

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
        static let accent = BoardStyle.accent
        static let weekday = FacePaint.plan.color
    #else
        static let accent = Color(red: 1, green: 80 / 255, blue: 100 / 255)
        static let weekday = Color(red: 1, green: 125 / 255, blue: 139 / 255)
    #endif

    /// The cut rises to the right by five degrees, and everything on it does too.
    static let slope: CGFloat = 0.0875
}

/// The size of small words follows the reader's text size. The one large word does not.
struct FaceScale: Sendable {
    let unit: CGFloat
    let text: CGFloat

    init(unit: CGFloat, type: DynamicTypeSize) {
        self.unit = unit
        let growth: CGFloat =
            switch type {
            case .xSmall, .small, .medium, .large: 1
            case .xLarge: 1.06
            case .xxLarge: 1.12
            default: 1.18
            }
        text = unit * growth
    }

    func body(_ size: CGFloat, _ weight: Font.Weight = .semibold) -> Font {
        .system(size: size * text, weight: weight)
    }
}

// MARK: - Words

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

    /// The clock in the game's zone and the reader's 12 or 24 hour format.
    init(_ state: GameActivity.Trip, _ time: Date, period: Bool = true) {
        let style = Date.FormatStyle(date: .omitted, time: .shortened, timeZone: state.timeZone)
        let value: AttributedString
        if #available(iOS 18.0, *) {
            value = time.formatted(style.attributedStyle)
        } else {
            value = time.formatted(style.attributed)
        }
        var parts = [Part]()
        for run in value.runs {
            let text = String(value[run.range].characters)
            let small = run.dateField == .amPM || text.allSatisfy(\.isWhitespace)
            if small && !period { continue }
            if let last = parts.last, last.small == small {
                parts[parts.count - 1] = Part(text: last.text + text, small: small)
            } else {
                parts.append(Part(text: text, small: small))
            }
        }
        self.parts = parts
        spoken = state.time(time)
    }
}

/// Outlined words that take less room before they are cut short.
struct Lettering: View {
    private let shape: Outline
    private let spoken: String
    @Environment(\.redactionReasons) private var redaction

    init(_ phrase: Phrase, size: CGFloat, weight: Int = 900, width: Int = 62, tracking: CGFloat = -0.005) {
        shape = Outline(phrase.parts, size: size, weight: weight, width: width, tracking: tracking)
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

    init(_ parts: [Phrase.Part], size: CGFloat, weight: Int, width axis: Int, tracking: CGFloat) {
        self.size = size
        let string = NSMutableAttributedString()
        for part in parts {
            string.append(NSAttributedString(string: part.text, attributes: [
                NSAttributedString.Key(kCTFontAttributeName as String): Archivo.font(
                    part.small ? size * 0.36 : size, weight: part.small ? 800 : weight, width: part.small ? 75 : axis),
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

// MARK: - Signs

enum Sign: String, Sendable {
    case puck, cone, goalie, place, plus
    case clock, calendar, people, missing, reply, check, shirt, car, home, duty, flag, bag

    fileprivate var symbol: String? {
        switch self {
        case .puck, .cone, .goalie, .place, .plus: nil
        case .clock: "clock"
        case .calendar: "calendar"
        case .people: "person.2"
        case .missing: "person.badge.minus"
        case .reply: "bell"
        case .check: "checklist"
        case .shirt: "tshirt"
        case .car: "car"
        case .home: "house"
        case .duty: "list.clipboard"
        case .flag: "flag.checkered"
        case .bag: "bag"
        }
    }
}

struct SignView: View {
    let sign: Sign
    let side: CGFloat

    var body: some View {
        Group {
            if let symbol = sign.symbol {
                Image(systemName: symbol).font(.system(size: side * 0.84, weight: .semibold))
                    .frame(width: side, height: side)
            } else if sign == .plus {
                HoneGlyph(plus: true).fill().frame(width: side * 1.5, height: side * 0.9)
            } else {
                Drawn(sign: sign)
                    .stroke(style: StrokeStyle(lineWidth: side / 11, lineCap: .round, lineJoin: .round))
                    .frame(width: side, height: side)
            }
        }
        .accessibilityHidden(true)
    }

    /// The puck, the cone, the pin and the mask of the other apps' widgets, on a 24 point square.
    private struct Drawn: Shape {
        let sign: Sign

        func path(in rect: CGRect) -> Path {
            var path = Path()
            func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y) }
            func rule(_ x: CGFloat, _ y: CGFloat, _ end: CGFloat) {
                path.move(to: point(x, y))
                path.addLine(to: point(end, y))
            }
            switch sign {
            case .puck:
                path.addEllipse(in: CGRect(x: 2, y: 5, width: 20, height: 8))
                path.move(to: point(2, 9))
                path.addLine(to: point(2, 15))
                path.addCurve(to: point(22, 15), control1: point(2, 20.4), control2: point(22, 20.4))
                path.addLine(to: point(22, 9))
            case .cone:
                rule(2.5, 21, 21.5)
                path.move(to: point(5, 21))
                path.addLine(to: point(10.4, 3))
                path.addLine(to: point(13.6, 3))
                path.addLine(to: point(19, 21))
                rule(8.3, 10, 15.7)
                rule(6.5, 16, 17.5)
            case .place:
                path.move(to: point(12, 22))
                path.addCurve(to: point(4, 10), control1: point(10, 20.6), control2: point(4, 15.2))
                path.addArc(center: point(12, 10), radius: 8, startAngle: .degrees(180), endAngle: .zero, clockwise: false)
                path.addCurve(to: point(12, 22), control1: point(20, 15.2), control2: point(14, 20.6))
                path.closeSubpath()
                path.addEllipse(in: CGRect(x: 9, y: 7, width: 6, height: 6))
            default:
                path.move(to: point(12, 2))
                path.addCurve(to: point(4, 10.5), control1: point(7, 2), control2: point(4, 5.6))
                path.addCurve(to: point(6.5, 18.5), control1: point(4, 13.5), control2: point(4.8, 16))
                path.addLine(to: point(9, 22))
                path.addLine(to: point(15, 22))
                path.addLine(to: point(17.5, 18.5))
                path.addCurve(to: point(20, 10.5), control1: point(19.2, 16), control2: point(20, 13.5))
                path.addCurve(to: point(12, 2), control1: point(20, 5.6), control2: point(17, 2))
                rule(7.5, 9.5, 16.5)
                rule(8, 13.5, 16)
                rule(10, 17.5, 14)
            }
            return path.applying(.init(scaleX: rect.width / 24, y: rect.height / 24))
        }
    }
}

struct Fact: Equatable, Sendable {
    let sign: Sign
    let text: String

    func width(_ scale: FaceScale) -> CGFloat {
        let font = UIFont.systemFont(ofSize: 15 * scale.text, weight: .semibold)
        let sign = (sign == .plus ? 25 : 17) * scale.unit
        return sign + 7 * scale.unit + (text as NSString).size(withAttributes: [.font: font]).width
    }
}

struct FactView: View {
    let fact: Fact
    let scale: FaceScale
    var side: CGFloat = 17

    var body: some View {
        HStack(spacing: 7 * scale.unit) {
            SignView(sign: fact.sign, side: side * scale.unit)
            Text(fact.text).font(scale.body(15)).minimumScaleFactor(0.7)
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Bars, clocks and buttons

/// Leaning segments, some of them lit. Each takes its share of the width.
struct Slats: View {
    struct Slat: Equatable, Sendable {
        var share: CGFloat = 1
        var lit = false
        var sign: Sign?
    }

    let slats: [Slat]
    let color: Color
    let mode: FaceMode
    let unit: CGFloat

    /// One for each person or set. A crowd becomes one bar in two parts.
    static func count(_ done: Int, of total: Int) -> [Slat] {
        guard total > 0 else { return [] }
        let done = min(max(0, done), total)
        if total <= 20 { return (0..<total).map { Slat(lit: $0 < done) } }
        return [Slat(share: CGFloat(done), lit: true), Slat(share: CGFloat(total - done))].filter { $0.share > 0 }
    }

    /// Where each segment starts, so that a time can stand under it.
    static func starts(_ slats: [Slat], width: CGFloat, gap: CGFloat) -> [(x: CGFloat, width: CGFloat)] {
        let shares = max(1, slats.reduce(0) { $0 + $1.share })
        let room = width - gap * CGFloat(max(0, slats.count - 1))
        var x: CGFloat = 0
        return slats.map {
            let size = room * $0.share / shares
            defer { x += size + gap }
            return (x, size)
        }
    }

    var body: some View {
        GeometryReader { proxy in
            let places = Self.starts(slats, width: proxy.size.width, gap: (slats.count > 12 ? 2 : 3) * unit)
            ForEach(Array(slats.enumerated()), id: \.offset) { index, slat in
                let ink: Color = slat.lit && mode != .tinted ? .black : FaceStyle.words
                ZStack {
                    if slat.lit {
                        Slat.Piece().fill(mode == .tinted ? .white : color).widgetAccentable()
                    } else {
                        Slat.Piece().fill(mode == .tinted ? Color.white.opacity(0.2) : FaceStyle.unlit)
                    }
                    if let sign = slat.sign {
                        SignView(sign: sign, side: 17 * unit).foregroundStyle(ink)
                            .blendMode(slat.lit && mode == .tinted ? .destinationOut : .normal)
                    }
                }
                .compositingGroup()
                .frame(width: places[index].width, height: proxy.size.height)
                .offset(x: places[index].x)
            }
        }
        .accessibilityHidden(true)
    }
}

extension Slats.Slat {
    fileprivate struct Piece: Shape {
        func path(in rect: CGRect) -> Path {
            let lean = min(rect.height * 0.158, rect.width * 0.4)
            return Path {
                $0.move(to: CGPoint(x: rect.minX + lean, y: rect.minY))
                $0.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
                $0.addLine(to: CGPoint(x: rect.maxX - lean, y: rect.maxY))
                $0.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
                $0.closeSubpath()
            }
        }
    }
}

/// A name over its value, or beside it on the line under the cut.
struct Clock: Identifiable, Sendable {
    let label: String
    let value: Phrase
    var id: String { label }
}

struct ClockColumn: View {
    let clock: Clock
    let scale: FaceScale
    var trailing = false
    var under = false
    var size: CGFloat = 25

    var body: some View {
        VStack(alignment: trailing ? .trailing : .leading, spacing: (under ? 4 : 6) * scale.unit) {
            if !under { label }
            Lettering(clock.value, size: size * scale.text)
            if under { label }
        }
        .accessibilityElement(children: .combine)
    }

    private var label: some View {
        Text(clock.label).font(scale.body(13.5, .medium)).opacity(0.85).fixedSize()
    }
}

/// Equal columns, the last one against the right edge.
struct ClockRow: View {
    let clocks: [Clock]
    let scale: FaceScale

    var body: some View {
        // Long names at a large text size do not fit side by side.
        ViewThatFits(in: .horizontal) {
            row(scale)
            row(FaceScale(unit: scale.unit, type: .large))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func row(_ scale: FaceScale) -> some View {
        HStack(alignment: .top, spacing: 10 * scale.unit) {
            ForEach(Array(clocks.enumerated()), id: \.offset) { index, clock in
                if index > 0 { Spacer(minLength: 0) }
                ClockColumn(clock: clock, scale: scale, trailing: index > 0 && index == clocks.count - 1)
            }
        }
    }
}

struct Door: View {
    let title: String
    let url: URL?
    let scale: FaceScale
    let mode: FaceMode

    var body: some View {
        BoardLink(url: url) { DoorLabel(title: title, scale: scale, mode: mode) }
    }
}

struct DoorLabel: View {
    let title: String
    let scale: FaceScale
    let mode: FaceMode

    var body: some View {
        Lettering(title, size: 15 * scale.text, weight: 750, width: 90, tracking: 0)
            .padding(.horizontal, 8 * scale.unit)
            .frame(maxWidth: .infinity)
            .frame(height: 44 * scale.unit)
            .background(
                mode == .tinted ? Color.white.opacity(0.15) : FaceStyle.button,
                in: .rect(cornerRadius: 12 * scale.unit))
            .contentShape(.rect(cornerRadius: 12 * scale.unit))
            .accessibilityElement(children: .combine)
    }
}
