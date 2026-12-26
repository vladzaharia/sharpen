import SwiftUI

/// The sweater to pack, from the drawing's 200 point square. It has no team
/// colors: light and dark are what the plan says, and a custom jersey has neither.
struct Sweater: View {
    let tone: HockeyJersey.Tone
    let mode: FaceMode

    private enum Ink { case cloth, yoke, line, stripe, neck }

    private static let shirt =
        "M75 17Q100 23 125 17L146 25Q144 52 148 76Q153 120 154 184Q100 197 46 184Q47 120 52 76Q56 52 54 25Z"
    private static let sleeve = "M144 24Q160 28 165 45L190 143L165 151L146 82Z"

    var body: some View {
        ZStack {
            sleeve
            sleeve.scaleEffect(x: -1)
            layer(Self.shirt, .cloth)
            Group {
                layer("M40 0L160 0L160 32Q130 41 100 41Q70 41 40 32Z", .yoke)
                layer("M40 32Q70 41 100 41Q130 41 160 32L160 37Q130 46 100 46Q70 46 40 37Z", .line)
                layer("M40 146Q100 160 160 146L160 151Q100 165 40 151Z", .line)
                layer("M40 154.5Q100 168.5 160 154.5L160 167Q100 181 40 167Z", .stripe)
                layer("M40 170.5Q100 184.5 160 170.5L160 175.5Q100 189.5 40 175.5Z", .line)
            }
            .clipShape(Drawn(Self.shirt))
            layer("M75 17Q100 23 125 17Q119 29 100 29.5Q81 29 75 17Z", .stripe)
            layer("M80 19Q100 24 120 19Q115 25.5 100 26Q85 25.5 80 19Z", .neck)
            seam(Self.shirt)
        }
        .aspectRatio(1, contentMode: .fit)
        .compositingGroup()
        .accessibilityHidden(true)
    }

    private var sleeve: some View {
        ZStack {
            layer(Self.sleeve, .cloth)
            Group {
                layer("M136 10L180 10L180 54L146 62Z", .yoke)
                layer("M140 66L178 56L179 61L141 71Z", .line)
                layer("M148 100L190 89L191.5 95L149.5 106Z", .line)
                layer("M151 110L193 99L197 114L155 125Z", .stripe)
                layer("M156 129L198 118L199.5 124L157.5 135Z", .line)
                layer("M160 145L196 135.5L200 150L164 158Z", .yoke)
            }
            .clipShape(Drawn(Self.sleeve))
            seam(Self.sleeve)
        }
    }

    /// One color cannot tell cloth from stripe, so on a tint the pale parts are left out.
    @ViewBuilder private func layer(_ path: String, _ ink: Ink) -> some View {
        if mode == .tinted {
            let solid = ink == .neck || (tone == .dark) == (ink == .cloth || ink == .yoke)
            Drawn(path).fill(.black).blendMode(solid ? .normal : .destinationOut)
        } else {
            Drawn(path).fill(color(ink))
        }
    }

    @ViewBuilder private func seam(_ path: String) -> some View {
        let line = StrokeStyle(lineWidth: 2.5, lineJoin: .round)
        if mode == .tinted {
            Drawn(path, line).fill(.black).blendMode(tone == .dark ? .destinationOut : .normal)
        } else {
            Drawn(path, line).fill(mode == .bare && tone == .dark ? FaceStyle.words : Self.navy)
        }
    }

    private static let navy = Color(red: 20 / 255, green: 34 / 255, blue: 47 / 255)

    private func color(_ ink: Ink) -> Color {
        switch ink {
        case .cloth: tone == .dark ? Self.navy : .white
        case .yoke: tone == .dark ? Color(red: 40 / 255, green: 59 / 255, blue: 75 / 255) : Color(red: 205 / 255, green: 215 / 255, blue: 221 / 255)
        case .line: tone == .dark ? .white : Self.navy
        case .stripe: Color(red: 137 / 255, green: 152 / 255, blue: 162 / 255)
        case .neck: FaceStyle.ground
        }
    }

    private struct Drawn: Shape {
        private let line: StrokeStyle?
        private let outline: Path

        /// Moves, lines and curves in absolute points, as the drawing writes them.
        init(_ data: String, _ line: StrokeStyle? = nil) {
            self.line = line
            let scanner = Scanner(string: data)
            var path = Path()
            func point() -> CGPoint { CGPoint(x: scanner.scanDouble() ?? 0, y: scanner.scanDouble() ?? 0) }
            while let step = scanner.scanCharacter() {
                switch step {
                case "M": path.move(to: point())
                case "L": path.addLine(to: point())
                case "Q":
                    let control = point()
                    path.addQuadCurve(to: point(), control: control)
                default: path.closeSubpath()
                }
            }
            outline = path
        }

        func path(in rect: CGRect) -> Path {
            (line.map { outline.strokedPath($0) } ?? outline)
                .applying(.init(translationX: rect.minX, y: rect.minY).scaledBy(x: rect.width / 200, y: rect.height / 200))
        }
    }
}
