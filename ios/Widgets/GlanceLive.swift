import SwiftUI
import WidgetKit

/// One moment of a night, as the lock screen card and the Island draw it. A player's and a
/// Captain's moments fill the same parts.
struct LiveMoment {
    enum Source {
        case night(GameDay), team(TeamDay)
        /// A card an older version started, which carries only its roll call.
        case oldRoll(GameActivity.Roll)
        /// The system has stopped trusting the card. Once the night is over it keeps no times.
        case stale(over: Bool)
    }

    enum Paint: Equatable {
        case accent, snow, warning, trouble, steel
    }

    let state: GameActivity.Trip
    let source: Source
    /// A locked phone that hides notification content keeps the facts to itself.
    var hidden = false
    /// The puck drop is another one than when the card began, and this is the first step since.
    var moved = false

    init(state: GameActivity.Trip, source: Source) {
        self.state = state
        self.source = source
    }

    init(state: GameActivity.Trip, day: GameDay) { self.init(state: state, source: .night(day)) }

    init(state: GameActivity.Trip, team: TeamDay) { self.init(state: state, source: .team(team)) }

    func redacted(_ reasons: RedactionReasons) -> LiveMoment {
        var copy = self
        copy.hidden = reasons.contains(.privacy)
        return copy
    }

    var day: GameDay? {
        if case .night(let day) = source { day } else { nil }
    }

    private var changed: Bool { state.rinkChanged == true }

    /// Where the game moved to, when the club knows the rink. A locked phone keeps it.
    var newRink: String? { changed && !hidden ? state.facts?.newRink : nil }

    /// The rink the night began at, said as shortly as the new one.
    private var formerRink: LiveFact? {
        guard let new = newRink, let old = state.facts?.rink, !old.isEmpty else { return nil }
        let sheet = /(?:Rink [0-9A-D]|Large Ice|Small Ice)/
        if new.wholeMatch(of: sheet) != nil, let match = old.firstMatch(of: sheet) {
            return .formerRink(String(match.0))
        }
        return .formerRink(LiveFact.short(old))
    }

    /// The card's large word. A locked phone never gets a count in it.
    var headline: Phrase {
        switch source {
        case .night(let day):
            if let newRink { return Phrase(newRink) }
            if let room { return Phrase("Room \(room)") }
            // "Rink changed" takes the lede's place, so the word carries what the time is.
            return changed || moved ? Phrase("\(Self.lede(day, state)) \(clock(day.next.time))") : word
        case .team(let team):
            if let newRink, team.phase != .after { return Phrase(newRink) }
            return Phrase(hidden ? Self.name(team.phase) : captainWord(team))
        case .oldRoll(let roll):
            return Phrase(hidden ? "Roll call" : "\(roll.arrived) of \(roll.expected)")
        case .stale(let over):
            return Phrase(over ? "Open game" : staleStep.map { "\($0.label) \(clock($0.time))" } ?? "Open game")
        }
    }

    var heading: String {
        room == nil ? lede : "\(lede) \(word.parts.map(\.text).joined())"
    }

    private var room: String? {
        guard !hidden, !changed, case .night(let day) = source, day.next.target == .dress,
            let name = state.facts?.room, let match = name.wholeMatch(of: /Locker room (\S{1,2})/)
        else { return nil }
        return String(match.1)
    }

    var lede: String {
        switch source {
        case .night(let day): changed ? "Rink changed" : moved ? "Moved" : Self.lede(day, state)
        case .team(let team): hidden ? team.schedule : captainLede(team)
        case .oldRoll: "Roll call"
        case .stale: "As of \(state.time(state.checked))"
        }
    }

    private static func lede(_ day: GameDay, _ state: GameActivity.Trip) -> String {
        day.next.target.label(practice: state.practice)
    }

    private static func name(_ phase: TeamDay.Phase) -> String {
        phase == .bench ? "Lineup" : phase.rawValue
    }

    /// The time of a player's next step.
    var word: Phrase { day.map { Phrase(state, $0.next.time, period: false) } ?? headline }

    private func clock(_ date: Date) -> String {
        Phrase(state, date, period: false).parts.map(\.text).joined()
    }

    var paint: Paint {
        switch source {
        case .night(let day):
            if changed || moved { return .warning }
            // White while in the room, the app's color the rest of the night.
            return day.next.target == .dress || day.next.target == .start ? .snow : .accent
        case .team(let team):
            if changed && team.phase != .after { return .warning }
            if hidden { return .accent }
            if short(team) != nil { return .trouble }
            return team.headline == "Roll call confirmed" || team.headline == "Choose MVP" ? .snow : .accent
        case .oldRoll: return .accent
        case .stale: return .steel
        }
    }

    /// What the team is short of, when it can't start as it stands.
    private func short(_ team: TeamDay) -> String? {
        guard let roll = team.counts else { return nil }
        if !state.practice && roll.goalies == 0 { return "1 goalie" }
        if case .shortage(let count) = team.tally { return "\(count) short" }
        return nil
    }

    private func captainWord(_ team: TeamDay) -> String {
        if let short = short(team) { return short }
        return switch team.tally {
        case .replies(let count), .expected(let count): "\(count)"
        case .arrivals(let here, let expected): "\(here) of \(expected)"
        default: team.headline == "Roll call confirmed" ? "Check team" : team.headline
        }
    }

    private func captainLede(_ team: TeamDay) -> String {
        if changed && team.phase != .after { return "Rink changed" }
        if short(team) != nil { return "Short to start" }
        switch team.tally {
        case .replies: return "To reply"
        case .expected: return "Expected"
        case .arrivals: return "Here"
        default: break
        }
        return switch team.phase {
        case .after: state.final == true ? "Final" : "Game over"
        case .bench:
            team.headline == "Roll call confirmed"
                ? team.headline : team.headline == "Review lineup" ? "Lineup posted" : team.schedule
        default: team.schedule
        }
    }

    /// At most three lines, in the order drawn.
    var facts: [LiveFact] {
        switch source {
        case .night(let day): return Array(nightFacts(day.next.target).compactMap { $0 }.prefix(3))
        case .team(let team): return captainFacts(team)
        case .oldRoll(let roll): return [.goalie(Self.goalies(roll.goalies)), .asOf(state.time(state.checked))]
        case .stale: return [.unchecked]
        }
    }

    private static func goalies(_ count: Int) -> String { count == 1 ? "1 goalie" : "\(count) goalies" }

    private func captainFacts(_ team: TeamDay) -> [LiveFact] {
        let stamp: LiveFact? = team.stamp == nil ? nil : .asOf(state.time(state.checked))
        let former = team.phase == .after ? nil : formerRink
        guard let roll = team.counts else { return [former, stamp].compactMap { $0 } }
        let coverage = roll.coverage(practice: state.practice, atRink: team.phase == .roll)
        var goalie: LiveFact? =
            coverage.isEmpty || roll.goalies == 0
            ? nil : .goalie(coverage == "1 goalie here" ? "Goalie here" : coverage)
        let expected = LiveFact.expected(roll.expected)
        if newRink != nil && team.phase != .after {
            // The rink is the large word, so the counts all move to the facts.
            goalie = short(team).map(LiveFact.goalie) ?? goalie
            let count: LiveFact = team.phase == .roll ? .arrivals(roll.arrived, roll.expected) : expected
            return Array([formerRink, count, goalie, stamp].compactMap { $0 }.prefix(3))
        }
        if short(team) != nil {
            // The large word names the shortage, so the facts say who is coming.
            let coming: LiveFact =
                team.phase == .roll ? .arrivals(roll.arrived, roll.expected) : expected
            return [coming, stamp].compactMap { $0 }
        }
        if case .replies = team.tally { return [expected, goalie, stamp].compactMap { $0 } }
        return [goalie, stamp].compactMap { $0 }
    }

    private func nightFacts(_ target: GameDay.Target) -> [LiveFact?] {
        let known = state.facts
        let opponent = known?.opponent.map(LiveFact.opponent)
        let rink = changed ? nil : known?.rink.map { LiveFact.rink(LiveFact.short($0)) }
        let jersey = HockeyJersey(known?.jersey).map { LiveFact.jersey($0.label) }
        let beer = known?.beer == true ? LiveFact.beer : nil
        let drive = state.driveMinutes.map(LiveFact.drive)
        if newRink != nil { return [formerRink, known?.room.map(LiveFact.room)] }
        // A moved game leads with where to be once there.
        let moved = changed ? known?.room.map(LiveFact.room) : nil
        return switch target {
        case .pack: [moved, opponent, jersey, beer]
        case .leave: [moved, opponent, rink, drive]
        case .arrive: [rink, known?.room.map(LiveFact.room)]
        case .dress, .start:
            [
                room == nil ? known?.room.map(LiveFact.room) : nil, jersey,
                state.warmupMinutes.map(LiveFact.warmup),
            ]
        case .end: [opponent, rink]
        case .headHome: [drive, beer]
        case .home: [known?.result.map(LiveFact.result), known?.skates.map(LiveFact.skates)]
        }
    }

    /// The one fact a small face has room for.
    var one: LiveFact? {
        let facts = facts
        guard let day else { return facts.first }
        let wanted: (LiveFact) -> Bool = {
            switch ($0, day.next.target) {
            case (.beer, .pack), (.rink, .leave), (.rink, .end), (.room, .arrive), (.jersey, .dress),
                (.jersey, .start), (.drive, .headHome), (.result, .home):
                true
            default: false
            }
        }
        return facts.first(where: wanted) ?? facts.first
    }

    /// The roll call's progress, drawn where the next times stand.
    var bar: (here: Int, of: Int)? {
        guard !hidden, case .team(let team) = source, short(team) == nil,
            case .arrivals(let here, let expected) = team.tally, expected > 0
        else { return nil }
        return (min(here, expected), expected)
    }

    /// The home card names the next opponent under the cut, which a locked phone keeps to itself.
    var namesNext: Bool { day?.next.target == .home }

    private var staleStep: (label: String, time: Date)? {
        if state.captain == true || state.isLegacyRoll { return (state.title, state.start) }
        return GameDay(state, at: state.checked).map {
            ($0.next.target.label(practice: state.practice), $0.next.time)
        }
    }

    /// The next two times of the night, under the cut.
    var next: [(label: String, time: Phrase)] {
        let start = (label: state.title, time: Phrase(state, state.start, period: false))
        switch source {
        case .oldRoll: return [start]
        case .stale(let over):
            if over { return [] }
            return staleStep?.time == state.start
                ? [("Ends", Phrase(state, state.end, period: false))] : [start]
        case .team(let team):
            if state.final == true { return [] }
            let times: [(String, Date?)] = [
                ("Roll call", state.rollCall),
                // Who is coming and who is short are about the start, as drawn.
                ("Dressed", team.phase == .replies || short(team) != nil ? nil : state.dress),
                (state.title, state.start),
                ("Ends", state.end),
            ]
            let said = lede
            return times.compactMap { label, time in
                // The line over the large word has said this one already.
                guard !said.hasPrefix("\(label) ") else { return nil }
                // A time that passes while this stage shows would read as still to come.
                guard let time, time >= team.until else { return nil }
                return (label, Phrase(state, time, period: false))
            }
            .prefix(2).map { $0 }
        case .night(let day):
            // The new rink took the large word, so the time it stood for leads the foot.
            if newRink != nil {
                let times = [day.next] + GameDay.remaining(state, at: day.counter.lowerBound)
                    .filter { $0.target != day.next.target && $0.time >= day.next.time }.prefix(1)
                return times.map {
                    ($0.target.label(practice: state.practice), Phrase(state, $0.time, period: false))
                }
            }
            // Home has no later time of its own, so it names the next game's day.
            if day.next.target == .home, let opponent = state.facts?.nextOpponent, let date = state.facts?.next {
                var style = Date.FormatStyle.dateTime.weekday(.abbreviated).day()
                style.timeZone = state.timeZone
                return [(opponent, Phrase(date.formatted(style)))]
            }
            return GameDay.remaining(state, at: day.counter.lowerBound)
                .filter { $0.target != day.next.target && $0.time >= day.next.time }
                .prefix(2)
                .map { ($0.target.label(practice: state.practice), Phrase(state, $0.time, period: false)) }
        }
    }

    /// The round buttons, left to right.
    var signs: [GameDay.Shortcut] {
        switch source {
        case .night(let day): day.signs
        case .team(let team): team.signs
        case .oldRoll: [.roll]
        case .stale: [.game]
        }
    }

    /// The words on the open Island's button: the card's own action.
    var action: String {
        switch source {
        case .night(let day): day.shortcut.label
        case .team(let team):
            switch team.phase.shortcut {
            case .team: "Lineup"
            case .wrap where team.headline == "Choose MVP": team.headline
            case let other: other.label
            }
        case .oldRoll: GameDay.Shortcut.roll.label
        case .stale: GameDay.Shortcut.game.label
        }
    }

    /// Where to be, for the open Island: the room once it is near, the rink before that.
    var place: LiveFact? {
        guard !hidden else { return nil }
        let rink = (newRink ?? state.facts?.rink).map { LiveFact.rink(LiveFact.short($0)) }
        switch source {
        case .stale, .oldRoll: return nil
        case .team(let team): return team.phase == .after ? nil : rink
        case .night(let day):
            switch day.next.target {
            case .arrive, .dress, .start: return state.facts?.room.map(LiveFact.room) ?? rink
            case .pack, .leave, .end: return rink
            case .headHome, .home: return nil
            }
        }
    }

    /// What the round button at a place does, counted from the card's right edge.
    func label(place: Int) -> String? {
        let shown = Array(signs.reversed())
        guard shown.indices.contains(place) else { return nil }
        return switch shown[place] {
        case .game: "Open the game"
        case .team: "Lineup"
        case let other: other.label
        }
    }

    /// The MVP vote has its own picture.
    var trophy: Bool {
        if case .team(let team) = source { team.headline == "Choose MVP" } else { false }
    }

    /// The facts read out with the card.
    var spokenFacts: [String] { hidden ? [] : facts.map(\.spoken) }
}

enum LiveFact: Equatable {
    case expected(Int)
    case arrivals(Int, Int)
    case goalie(String)
    case asOf(String)
    case unchecked
    case opponent(String)
    case rink(String)
    case formerRink(String)
    case jersey(String)
    case room(String)
    case beer
    case warmup(Int)
    case drive(Int)
    case result(String)
    case skates(Int)

    var spoken: String {
        if case .formerRink(let name) = self { "was \(name)" } else { text }
    }

    var text: String {
        switch self {
        case .expected(let count): "\(count) expected"
        case .arrivals(let here, let expected): "\(here) of \(expected) here"
        case .goalie(let text): text
        case .asOf(let time): "As of \(time)"
        case .unchecked: "Not checked since"
        case .opponent(let text), .rink(let text), .formerRink(let text), .jersey(let text), .room(let text), .result(let text): text
        case .beer: "Beer is on you"
        case .warmup(let minutes): "\(minutes) min warmup"
        case .drive(let minutes): "\(minutes) min drive"
        case .skates(let count): count == 1 ? "1 skate" : "\(count) skates"
        }
    }

    /// The few letters a small face has room for.
    var brief: String {
        switch self {
        case .rink(let name), .formerRink(let name): name.split(separator: ",").last.map { $0.trimmingCharacters(in: .whitespaces) } ?? name
        case .room(let name): name.replacingOccurrences(of: "Locker room", with: "Room")
        case .jersey(let name): name.replacingOccurrences(of: " jersey", with: "")
        case .drive(let minutes): "\(minutes) min"
        case .beer: "Beer"
        case .result(let score): score.split(separator: " ").last.map(String.init) ?? score
        default: text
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
            case .rink, .formerRink: SignView(sign: .place, side: 17)
            case .expected, .arrivals: picture("person.2")
            case .goalie:
                GoalieMask().stroke(style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
                    .frame(width: 17, height: 17)
            case .asOf: picture("clock")
            case .unchecked: picture("wifi.slash")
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
    var trophy = false
    var stale = false

    static let side: CGFloat = 44

    var body: some View {
        Group {
            if shortcut == .game, !stale {
                SignView(sign: .puck, side: 24)
            } else if shortcut == .skates {
                Skate().stroke(style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                    .frame(width: 22, height: 22)
            } else {
                Image(systemName: symbol)
                    .font(.system(size: 19, weight: .semibold))
                    .rotationEffect(shortcut == .team ? .degrees(90) : .zero)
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
        case .game: "chevron.right"
        case .team: "rectangle.split.3x1"
        case .roll: "checklist"
        case .wrap: trophy ? "trophy" : "list.clipboard"
        default: "shippingbox"
        }
    }
}

/// A goalie's mask on a 24 point square. The system has none.
private struct GoalieMask: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y) }
        path.move(to: point(5, 8))
        path.addCurve(to: point(19, 8), control1: point(5, 1), control2: point(19, 1))
        path.addCurve(to: point(12, 22), control1: point(19, 16), control2: point(16, 22))
        path.addCurve(to: point(5, 8), control1: point(8, 22), control2: point(5, 16))
        for (from, to) in [
            (point(8, 10), point(10, 11)), (point(16, 10), point(14, 11)), (point(10, 17), point(14, 17)),
        ] {
            path.move(to: from)
            path.addLine(to: to)
        }
        return path.applying(.init(scaleX: rect.width / 24, y: rect.height / 24))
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
        return dimmed ? FacePaint.steel.color : shown.paint.color
    }
    private var ink: Color { quiet || shown.paint.dark ? FaceStyle.words : .black }
    /// The one color under the cut, or trouble's own.
    private var tone: Color {
        if rendering != .fullColor { return FaceStyle.words }
        return shown.paint == .trouble ? LiveMoment.Paint.alarm : FaceStyle.accent
    }

    private var scale: FaceScale { FaceScale(unit: 1, type: type) }

    /// Under a single fact the large word has the whole width, and stands low enough to clear it up the slope.
    private var headlineSize: CGFloat {
        if shown.facts.count == 1 { return 58 }
        return shown.headline == shown.word ? 82 : 72
    }

    private var facts: some View {
        VStack(alignment: .leading, spacing: 7) {
            ForEach(shown.facts, id: \.text) { fact in
                HStack(spacing: 7) {
                    LiveFactIcon(fact: fact).frame(width: 20)
                    Text(fact.text).font(scale.body(15))
                        .strikethrough(fact.spoken != fact.text)
                        .truncationMode(.tail).minimumScaleFactor(0.85)
                }
            }
        }
        // The facts are read whole: a long word beside them stands smaller, and only a long name is cut.
        .frame(maxWidth: 204, alignment: .leading)
        .fixedSize(horizontal: true, vertical: false)
        .layoutPriority(2)
        .padding(.top, 14).padding(.trailing, 14)
        .privacySensitive()
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            Cut().fill(fill).frame(height: Self.field)
            // Trouble is black with a red edge along the cut.
            if shown.paint == .trouble {
                Cut().fill(tone).frame(height: Self.field)
                    .mask(alignment: .bottom) {
                        Cut().fill(.white).frame(height: Self.field)
                            .overlay { Cut().fill(.white).offset(y: -7).blendMode(.destinationOut) }
                            .compositingGroup()
                    }
            }
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 9) {
                    Lettering(shown.heading, size: 17 * scale.text, weight: 800, width: 82).unredacted()
                    // A word is wider than a clock, so it stands a little smaller.
                    LiveWord(moment: shown, size: headlineSize)
                }
                .padding(.leading, Self.inset)
                .padding(.trailing, shown.facts.count > 1 ? 0 : 14)
                // A letter that hangs below the line stays clear of trouble's edge.
                .frame(height: Self.field - (shown.paint == .trouble ? 20 : 14), alignment: .bottomLeading)
                .sloped()
                .layoutPriority(1)
                Spacer(minLength: 0)
                if shown.facts.count > 1 { facts }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            // One fact stands over the large word, which then has the whole width.
            .overlay(alignment: .topTrailing) { if shown.facts.count == 1 { facts } }
        .foregroundStyle(ink)
            HStack(alignment: .firstTextBaseline, spacing: 14) {
                if let bar = shown.bar { LiveBar(here: bar.here, of: bar.of, color: tone) }
                ForEach(shown.bar == nil ? shown.next : [], id: \.label) { step in
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        // Home names the next opponent here.
                        Text(step.label).font(scale.body(15)).privacySensitive(shown.namesNext)
                        Lettering(step.time, size: 21 * scale.text, width: 66)
                            .foregroundStyle(tone)
                            .fixedSize()
                            .unredacted()
                    }
                }
            }
        .foregroundStyle(FaceStyle.words)
            .padding(.leading, Self.inset)
            // A long name stops short of the round buttons.
            .padding(.trailing, 14 + (LiveSign.side + 8) * CGFloat(shown.signs.count))
            .padding(.top, Self.field + 9)
            .frame(maxWidth: .infinity, alignment: .leading)
            .sloped()
            HStack(spacing: 8) {
                ForEach(shown.signs, id: \.self) {
                    LiveSign(shortcut: $0, trophy: moment.trophy, stale: shown.paint == .steel)
                }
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

extension LiveMoment.Paint {
    /// The red of the trouble paint's edge.
    static let alarm = Color(red: 1, green: 133 / 255, blue: 123 / 255)

    var color: Color {
        switch self {
        case .accent: FaceStyle.accent
        case .snow: FaceStyle.words
        case .warning: Color(red: 1, green: 189 / 255, blue: 96 / 255)
        case .trouble: .black
        case .steel: FacePaint.steel.color
        }
    }

    /// A dark field takes light words.
    var dark: Bool { self == .trouble || self == .steel }
}

/// One block for each player expected, lit for each one here.
private struct LiveBar: View {
    let here: Int
    let of: Int
    let color: Color

    var body: some View {
        HStack(spacing: of > 24 ? 1 : 3) {
            ForEach(0..<min(of, 60), id: \.self) { place in
                Rectangle().fill(place < here ? color : FaceStyle.unlit)
            }
        }
        .frame(maxWidth: 196)
        .frame(height: 14)
        .privacySensitive()
        .accessibilityHidden(true)
    }
}

/// The small card of a watch or a car: the lede, the large word and one fact.
struct LiveSmall: View {
    let moment: LiveMoment
    @Environment(\.redactionReasons) private var redaction
    @Environment(\.widgetRenderingMode) private var rendering
    @Environment(\.isLuminanceReduced) private var dimmed

    private var shown: LiveMoment { moment.redacted(redaction) }
    private var quiet: Bool { dimmed || rendering != .fullColor }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Lettering(shown.heading, size: 15, weight: 800, width: 82).unredacted()
            LiveWord(moment: shown, size: 40).padding(.bottom, 40 * LiveWord.feet)
            if let fact = shown.one {
                HStack(spacing: 5) {
                    Spacer(minLength: 0)
                    LiveFactIcon(fact: fact)
                    Text(fact.brief).strikethrough(fact.spoken != fact.text).font(.system(size: 15, weight: .semibold))
                }
                .privacySensitive()
            }
        }
        .foregroundStyle(quiet || shown.paint.dark ? FaceStyle.words : .black)
        .padding(.horizontal, 10).padding(.vertical, 8)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(quiet ? FaceStyle.ground : shown.paint.color)
        .overlay(alignment: .bottom) {
            if shown.paint == .trouble { Rectangle().fill(LiveMoment.Paint.alarm).frame(height: 5) }
        }
        .lineLimit(1).minimumScaleFactor(0.7)
    }
}

/// The large word. A new rink in another building stands on two lines, so neither name is cut.
private struct LiveWord: View {
    let moment: LiveMoment
    let size: CGFloat

    /// The room a letter takes below the line, which a clipped or masked word has to be given.
    static let feet: CGFloat = 0.2

    var body: some View {
        if let rink = moment.newRink, moment.headline.spoken == rink, let comma = rink.range(of: ", ") {
            VStack(alignment: .leading, spacing: 6) {
                Lettering(String(rink[..<comma.lowerBound]), size: size * 0.45).unredacted()
                Lettering(String(rink[comma.upperBound...]), size: size * 0.75).unredacted()
            }
        } else {
            Lettering(moment.headline, size: size).unredacted()
        }
    }
}

/// The head of the open Island: the lede over the word.
struct LiveHead: View {
    let moment: LiveMoment
    @Environment(\.redactionReasons) private var redaction

    private static let size: CGFloat = 34

    var body: some View {
        HStack(spacing: 10) {
            Image(.mark).renderingMode(.original).resizable().scaledToFit()
                .frame(width: 34, height: 34).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 5) {
                // The Island asks for the least width first, which would shrink words that have room.
                ViewThatFits(in: .horizontal) {
                    Text(moment.redacted(redaction).heading).fixedSize()
                    Text(moment.redacted(redaction).heading)
                }
                .font(.caption.weight(.semibold)).opacity(0.85)
                LiveWord(moment: moment.redacted(redaction), size: Self.size)
                    .foregroundStyle(moment.paint == .warning ? moment.paint.color : FaceStyle.words)
                    .padding(.bottom, Self.size * LiveWord.feet)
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
            VStack(alignment: .trailing, spacing: 5) {
                Text(step.label).font(.caption.weight(.semibold)).opacity(0.85)
                    .privacySensitive(moment.namesNext)
                Lettering(step.time, size: 34, width: 66).foregroundStyle(FaceStyle.accent).unredacted()
                    .padding(.bottom, 34 * LiveWord.feet)
            }
            .lineLimit(1).minimumScaleFactor(0.7)
        }
    }
}

/// The rink or the room on the open Island. A phone that hides notification content keeps it.
struct LivePlace: View {
    let moment: LiveMoment
    @Environment(\.redactionReasons) private var redaction

    var body: some View {
        if let place = moment.redacted(redaction).place {
            HStack(spacing: 7) {
                LiveFactIcon(fact: place)
                Text(place.text).font(.subheadline.weight(.semibold)).minimumScaleFactor(0.85)
            }
            .lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
            .privacySensitive()
        }
    }
}
