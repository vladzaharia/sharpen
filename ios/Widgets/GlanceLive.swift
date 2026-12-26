import SwiftUI
import WidgetKit

/// One moment of a player's night, as the lock screen card and the Island draw it.
struct LiveMoment {
    let state: GameActivity.Trip
    let day: GameDay

    var target: GameDay.Target { day.next.target }

    var lede: String {
        switch target {
        case .dress: "Dressed by"
        case .end: "Ends"
        case .home: "Home around"
        default: target.label(practice: state.practice, short: true)
        }
    }

    var word: Phrase { Phrase(state, day.next.time, period: false) }

    /// White while in the room, the app's color the rest of the night.
    var paint: FacePaint { target == .dress || target == .start ? .snow : .accent }

    var facts: [LiveFact] {
        var facts = [LiveFact]()
        if state.rinkChanged == true { facts.append(.rinkChanged) }
        if target == .dress || target == .start, let minutes = state.warmupMinutes {
            facts.append(.warmup(minutes))
        }
        if target == .headHome, let minutes = state.driveMinutes { facts.append(.drive(minutes)) }
        return facts
    }

    /// The next two times of the night, under the cut.
    var next: [(label: String, time: Phrase)] {
        GameDay.remaining(state, at: day.counter.lowerBound)
            .filter { $0.target != target && $0.time >= day.next.time }
            .prefix(2)
            .map { (Self.name($0.target, practice: state.practice), Phrase(state, $0.time, period: false)) }
    }

    /// The second sign. The card itself opens the game, so it needs no button of its own.
    var opensGame: Bool {
        day.shortcut != .game && (target == .dress || target == .start || target == .end)
    }

    private static func name(_ target: GameDay.Target, practice: Bool) -> String {
        switch target {
        case .end: "Ends"
        case .home: "Home"
        default: target.label(practice: practice, short: true)
        }
    }
}

enum LiveFact: Equatable {
    case rinkChanged
    case warmup(Int)
    case drive(Int)

    var text: String {
        switch self {
        case .rinkChanged: "Rink changed"
        case .warmup(let minutes): "\(minutes) min warmup"
        case .drive(let minutes): "\(minutes) min drive"
        }
    }
}

private struct LiveFactIcon: View {
    let fact: LiveFact

    var body: some View {
        switch fact {
        case .rinkChanged: SignView(sign: .place, side: 17)
        case .drive: SignView(sign: .car, side: 17)
        case .warmup:
            Image(systemName: "flame").font(.system(size: 14, weight: .semibold))
                .frame(width: 17, height: 17).accessibilityHidden(true)
        }
    }
}

/// The picture on a round button.
struct LiveSign: View {
    let shortcut: GameDay.Shortcut

    static let side: CGFloat = 44

    var body: some View {
        Group {
            if shortcut == .skates {
                Skate().stroke(style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                    .frame(width: 22, height: 22)
            } else {
                Image(systemName: symbol)
                    .font(.system(size: 19, weight: .semibold))
                    .rotationEffect(shortcut == .game ? .degrees(90) : .zero)
            }
        }
        .foregroundStyle(FaceStyle.words)
            .frame(width: Self.side, height: Self.side)
            .background(FaceStyle.button, in: Circle())
            .accessibilityHidden(true)
    }

    private var symbol: String {
        switch shortcut {
        case .directions: "location"
        case .rink: "map"
        case .game: "rectangle.split.3x1"
        default: "shippingbox"
        }
    }
}

/// A skate on a 24 point square. The system's own picture of skating draws a person.
private struct Skate: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y) }
        func rule(_ from: CGPoint, _ to: CGPoint) {
            path.move(to: from)
            path.addLine(to: to)
        }
        path.move(to: point(5, 3))
        path.addLine(to: point(12, 3))
        path.addLine(to: point(12, 9))
        path.addCurve(to: point(20, 16), control1: point(16, 10.5), control2: point(20, 11.5))
        path.addLine(to: point(5, 16))
        path.closeSubpath()
        rule(point(9, 7), point(12, 7))
        rule(point(8, 16), point(8, 21))
        rule(point(17, 16), point(17, 21))
        path.move(to: point(3, 21))
        path.addLine(to: point(19, 21))
        path.addQuadCurve(to: point(22, 18), control: point(22, 21))
        return path.applying(.init(scaleX: rect.width / 24, y: rect.height / 24))
    }
}

/// The lock screen card: the paint and its cut, one large word, and what comes next.
struct LiveCard: View {
    let moment: LiveMoment

    static let height: CGFloat = 160
    static let field: CGFloat = 118
    static let inset: CGFloat = 20

    @Environment(\.dynamicTypeSize) private var type
    @Environment(\.isLuminanceReduced) private var dimmed
    @Environment(\.widgetRenderingMode) private var rendering

    /// A dimmed or tinted screen takes no large bright field.
    private var quiet: Bool { dimmed || rendering != .fullColor }
    private var fill: Color {
        if rendering != .fullColor { return .white.opacity(0.12) }
        return dimmed ? FacePaint.steel.color : moment.paint.color
    }
    private var ink: Color { quiet ? FaceStyle.words : .black }

    private var scale: FaceScale { FaceScale(unit: 1, type: type) }

    var body: some View {
        ZStack(alignment: .topLeading) {
            Cut().fill(fill).frame(height: Self.field)
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 9) {
                    Lettering(moment.lede, size: 17 * scale.text, weight: 800, width: 82)
                    Lettering(moment.word, size: 82)
                }
                .padding(.leading, Self.inset)
                .frame(height: Self.field - 14, alignment: .bottomLeading)
                .sloped()
                .layoutPriority(1)
                Spacer(minLength: 0)
                VStack(alignment: .leading, spacing: 7) {
                    ForEach(moment.facts, id: \.text) { fact in
                        HStack(spacing: 7) {
                            LiveFactIcon(fact: fact).frame(width: 20)
                            Text(fact.text).font(scale.body(15))
                        }
                    }
                }
                .fixedSize()
                .padding(.top, 14).padding(.trailing, 14)
            }
        .foregroundStyle(ink)
            HStack(alignment: .firstTextBaseline, spacing: 14) {
                ForEach(moment.next, id: \.label) { step in
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        Text(step.label).font(scale.body(15))
                        Lettering(step.time, size: 21 * scale.text, width: 66)
                            .foregroundStyle(rendering == .fullColor ? FaceStyle.accent : FaceStyle.words)
                    }
                    .fixedSize()
                }
            }
        .foregroundStyle(FaceStyle.words)
            .padding(.leading, Self.inset)
            .padding(.top, Self.field + 9)
            .frame(maxWidth: .infinity, alignment: .leading)
            .sloped()
            HStack(spacing: 8) {
                if moment.opensGame { LiveSign(shortcut: .game) }
                LiveSign(shortcut: moment.day.shortcut)
            }
            .padding(.trailing, 14).padding(.bottom, 11)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
        }
        .frame(maxWidth: .infinity)
        .frame(height: Self.height)
        .background(FaceStyle.ground)
        .lineLimit(1)
    }
}

/// The head of the open Island: the lede over the word.
struct LiveHead: View {
    let moment: LiveMoment

    var body: some View {
        HStack(spacing: 8) {
            Image(.mark).renderingMode(.original).resizable().scaledToFit()
                .frame(width: 30, height: 30).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(moment.lede).font(.caption.weight(.semibold)).opacity(0.85)
                Lettering(moment.word, size: 28)
            }
        }
        .lineLimit(1).minimumScaleFactor(0.7)
    }
}

/// The time after this one, at the head's far end.
struct LiveNext: View {
    let moment: LiveMoment

    var body: some View {
        if let step = moment.next.first {
            VStack(alignment: .trailing, spacing: 4) {
                Text(step.label).font(.caption.weight(.semibold)).opacity(0.85)
                Lettering(step.time, size: 22, width: 66).foregroundStyle(FaceStyle.accent)
            }
            .lineLimit(1).minimumScaleFactor(0.7)
        }
    }
}
