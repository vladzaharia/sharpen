import SwiftUI
import WidgetKit

/// One moment of a player's night, as the lock screen card and the Island draw it.
struct LiveMoment {
    let state: GameActivity.Trip
    let day: GameDay
    /// A locked phone that hides notification content keeps the facts to itself.
    var hidden = false

    func redacted(_ reasons: RedactionReasons) -> LiveMoment {
        var copy = self
        copy.hidden = reasons.contains(.privacy)
        return copy
    }

    var target: GameDay.Target { day.next.target }

    /// The card's large word: the locker room once it is known and it is time to dress.
    var headline: Phrase { room.map { Phrase("Room \($0)") } ?? word }

    var heading: String {
        room == nil ? lede : "\(lede) \(word.parts.map(\.text).joined())"
    }

    private var room: String? {
        guard !hidden, target == .dress, let name = state.facts?.room,
            let match = name.wholeMatch(of: /Locker room (\S{1,2})/)
        else { return nil }
        return String(match.1)
    }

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

    /// At most three lines, in the order drawn.
    var facts: [LiveFact] {
        let known = state.facts
        let opponent = known?.opponent.map(LiveFact.opponent)
        let rink = state.rinkChanged == true ? nil : known?.rink.map { LiveFact.rink(LiveFact.short($0)) }
        let jersey = HockeyJersey(known?.jersey).map { LiveFact.jersey($0.label) }
        let beer = known?.beer == true ? LiveFact.beer : nil
        let drive = state.driveMinutes.map(LiveFact.drive)
        var lines: [LiveFact?] = [state.rinkChanged == true ? .rinkChanged : nil]
        switch target {
        case .pack: lines += [opponent, jersey, beer]
        case .leave: lines += [opponent, rink, drive]
        case .arrive: lines += [rink, known?.room.map(LiveFact.room)]
        case .dress, .start:
            lines += [
                room == nil ? known?.room.map(LiveFact.room) : nil, jersey,
                state.warmupMinutes.map(LiveFact.warmup),
            ]
        case .end: lines += [opponent, rink]
        case .headHome: lines += [drive, beer]
        case .home: lines += [known?.result.map(LiveFact.result), known?.skates.map(LiveFact.skates)]
        }
        return Array(lines.compactMap { $0 }.prefix(3))
    }

    /// The next two times of the night, under the cut.
    var next: [(label: String, time: Phrase)] {
        // Home has no later time of its own, so it names the next game's day.
        if target == .home, let opponent = state.facts?.nextOpponent, let date = state.facts?.next {
            var style = Date.FormatStyle.dateTime.weekday(.abbreviated).day()
            style.timeZone = state.timeZone
            return [(opponent, Phrase(date.formatted(style)))]
        }
        return GameDay.remaining(state, at: day.counter.lowerBound)
            .filter { $0.target != target && $0.time >= day.next.time }
            .prefix(2)
            .map { (Self.name($0.target, practice: state.practice), Phrase(state, $0.time, period: false)) }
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
    case opponent(String)
    case rink(String)
    case jersey(String)
    case room(String)
    case beer
    case warmup(Int)
    case drive(Int)
    case result(String)
    case skates(Int)

    var text: String {
        switch self {
        case .rinkChanged: "Rink changed"
        case .opponent(let text), .rink(let text), .jersey(let text), .room(let text), .result(let text): text
        case .beer: "Beer is on you"
        case .warmup(let minutes): "\(minutes) min warmup"
        case .drive(let minutes): "\(minutes) min drive"
        case .skates(let count): count == 1 ? "1 skate" : "\(count) skates"
        }
    }

    /// A long rink name loses the words that don't tell rinks apart.
    static func short(_ name: String) -> String {
        var short = name
        for word in ["Community ", "Ice ", "Center ", "Arena "] where short.count > 24 {
            short = short.replacingOccurrences(of: word, with: "")
        }
        return short
    }
}

private struct LiveFactIcon: View {
    let fact: LiveFact

    var body: some View {
        Group {
            switch fact {
            case .rinkChanged, .rink: SignView(sign: .place, side: 17)
            case .drive: SignView(sign: .car, side: 17)
            case .jersey: SignView(sign: .shirt, side: 17)
            // The phone holds no logos, so the lettered crest stands in.
            case .opponent(let name):
                Text(name.prefix(1).uppercased()).font(.system(size: 11, weight: .heavy))
                    .frame(width: 17, height: 17).overlay(Circle().strokeBorder(lineWidth: 1.5))
            case .skates:
                Skate().stroke(style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
                    .frame(width: 17, height: 17)
            case .room: picture("door.left.hand.closed")
            case .beer: picture("mug")
            case .warmup: picture("flame")
            case .result: picture("trophy")
            }
        }
        .accessibilityHidden(true)
    }

    private func picture(_ symbol: String) -> some View {
        Image(systemName: symbol).font(.system(size: 14, weight: .semibold)).frame(width: 17, height: 17)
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
    @Environment(\.redactionReasons) private var redaction

    private var shown: LiveMoment { moment.redacted(redaction) }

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
                    Lettering(shown.heading, size: 17 * scale.text, weight: 800, width: 82).unredacted()
                    // The room's word is wider than a clock, so it stands a little smaller.
                    Lettering(shown.headline, size: shown.headline == shown.word ? 82 : 72).unredacted()
                }
                .padding(.leading, Self.inset)
                .frame(height: Self.field - 14, alignment: .bottomLeading)
                .sloped()
                .layoutPriority(1)
                Spacer(minLength: 0)
                VStack(alignment: .leading, spacing: 7) {
                    ForEach(shown.facts, id: \.text) { fact in
                        HStack(spacing: 7) {
                            LiveFactIcon(fact: fact).frame(width: 20)
                            Text(fact.text).font(scale.body(15))
                                .truncationMode(.middle).minimumScaleFactor(0.85)
                        }
                    }
                }
                .padding(.top, 14).padding(.trailing, 14)
                .privacySensitive()
            }
        .foregroundStyle(ink)
            HStack(alignment: .firstTextBaseline, spacing: 14) {
                ForEach(moment.next, id: \.label) { step in
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        // Home names the next opponent here.
                        Text(step.label).font(scale.body(15)).privacySensitive(moment.target == .home)
                        Lettering(step.time, size: 21 * scale.text, width: 66)
                            .foregroundStyle(rendering == .fullColor ? FaceStyle.accent : FaceStyle.words)
                            .fixedSize()
                            .unredacted()
                    }
                }
            }
        .foregroundStyle(FaceStyle.words)
            .padding(.leading, Self.inset)
            // A long name stops short of the round buttons.
            .padding(.trailing, 14 + (LiveSign.side + 8) * CGFloat(moment.day.signs.count))
            .padding(.top, Self.field + 9)
            .frame(maxWidth: .infinity, alignment: .leading)
            .sloped()
            HStack(spacing: 8) {
                ForEach(moment.day.signs, id: \.self) { LiveSign(shortcut: $0) }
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
    @Environment(\.redactionReasons) private var redaction

    var body: some View {
        HStack(spacing: 8) {
            Image(.mark).renderingMode(.original).resizable().scaledToFit()
                .frame(width: 30, height: 30).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(moment.redacted(redaction).heading).font(.caption.weight(.semibold)).opacity(0.85)
                Lettering(moment.redacted(redaction).headline, size: 28).unredacted()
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
                    .privacySensitive(moment.target == .home)
                Lettering(step.time, size: 22, width: 66).foregroundStyle(FaceStyle.accent).unredacted()
            }
            .lineLimit(1).minimumScaleFactor(0.7)
        }
    }
}
