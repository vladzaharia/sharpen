import SwiftUI
import WidgetKit

enum BoardStyle {
    static let lime = Color(red: 201 / 255, green: 250 / 255, blue: 61 / 255)
    static let ink = Color(red: 16 / 255, green: 19 / 255, blue: 20 / 255)
    #if STRIDE
        static let accent = Color(red: 20 / 255, green: 214 / 255, blue: 1)
        static let action = accent
        static let open = "Open Stride"
    #else
        static let accent = Color(red: 1, green: 59 / 255, blue: 81 / 255)
        static let action = Color(red: 1, green: 118 / 255, blue: 133 / 255)
        static let open = "Open Rally"
    #endif

    static let split: CGFloat = 0.46
    static let compactSplit: CGFloat = 0.60
}

/// The slant separates the one changing fact from the game it belongs to.
/// Keeping both panels in the removable background lets the system replace
/// them together on a tinted or clear Home Screen.
struct BoardBackground: View {
    let wide: Bool
    var accent: Color = BoardStyle.accent

    var body: some View {
        BoardStyle.ink.overlay {
            Panel(wide: wide).fill(accent).flipsForRightToLeftLayoutDirection(wide)
        }
    }

    private struct Panel: Shape {
        let wide: Bool

        func path(in rect: CGRect) -> Path {
            let width = rect.width
            let height = rect.height
            let cut = min(10, height * 0.06)
            let x = width * BoardStyle.split
            let y = height * BoardStyle.compactSplit
            return Path { path in
                path.move(to: .zero)
                path.addLine(to: CGPoint(x: wide ? x + cut : width, y: 0))
                path.addLine(to: CGPoint(x: wide ? x - cut : width, y: wide ? height : y - cut / 2))
                path.addLine(to: CGPoint(x: 0, y: wide ? height : y + cut / 2))
                path.closeSubpath()
            }
        }
    }
}

/// Light and dark are assignments. A custom jersey has no inferred color.
struct Sweater: View {
    let tone: HockeyJersey.Tone

    var body: some View {
        let light = tone == .light
        let outline = Path { p in
            p.move(to: CGPoint(x: 1, y: 17))
            for point in [CGPoint(x: 4, y: 5), .init(x: 10, y: 2), .init(x: 13, y: 5),
                .init(x: 16, y: 2), .init(x: 22, y: 5), .init(x: 25, y: 17),
                .init(x: 21, y: 18), .init(x: 19, y: 12), .init(x: 19, y: 24),
                .init(x: 7, y: 24), .init(x: 7, y: 12), .init(x: 5, y: 18)]
            {
                p.addLine(to: point)
            }
            p.closeSubpath()
        }
        ZStack {
            outline.fill(light ? Color.white : BoardStyle.ink)
            outline.stroke(.white, style: StrokeStyle(lineWidth: 1.5, lineJoin: .round))
            Rectangle().fill(light ? BoardStyle.ink : Color.white)
                .frame(width: 12, height: 2).offset(y: 7)
        }
    }
}

/// Keep the clock in the game's time zone and the reader's 12/24-hour
/// format. Only the day period gets smaller, wherever the locale places it.
struct ScoreTime: View {
    let state: GameActivity.Trip
    let time: Date
    let size: CGFloat

    var body: some View {
        let style = Date.FormatStyle(date: .omitted, time: .shortened, timeZone: state.timeZone)
        var value: AttributedString
        if #available(iOS 18.0, *) {
            value = time.formatted(style.attributedStyle)
        } else {
            value = time.formatted(style.attributed)
        }
        for (field, range) in value.runs[\.dateField] where field == .amPM {
            value[range].font = .system(size: size * 0.40, weight: .heavy).width(.compressed)
        }
        return Text(value)
            .font(.system(size: size, weight: .black).width(.condensed))
            .minimumScaleFactor(0.58)
            .accessibilityLabel(state.time(time))
    }
}

struct Arrivals: View {
    let here: Int
    let total: Int

    var body: some View {
        if total <= 20 {
            HStack(spacing: 2) {
                ForEach(0..<total, id: \.self) { seat in
                    RoundedRectangle(cornerRadius: 1.5).opacity(seat < here ? 1 : 0.22)
                }
            }
        } else {
            GeometryReader { proxy in
                let fraction = min(1, max(0, CGFloat(here) / CGFloat(total)))
                Capsule().opacity(0.22).overlay(alignment: .leading) {
                    Capsule().frame(width: proxy.size.width * fraction)
                }
            }
        }
    }
}
