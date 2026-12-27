import SwiftUI
import WidgetKit

extension GameActivity.Trip {
    func localized(_ format: Date.FormatStyle) -> String {
        var style = format
        style.timeZone = timeZone
        return start.formatted(style)
    }

    var event: String { practice ? "Practice" : "Game" }

    private var calendar: Calendar {
        var calendar = Calendar.current
        calendar.timeZone = timeZone
        return calendar
    }

    /// "Tonight" from 5 PM on, as the pages say it.
    func today(_ now: Date) -> String? {
        guard sameDay(start, now) else { return nil }
        return calendar.component(.hour, from: start) >= 17 ? "Tonight" : "Today"
    }

    func sameMonth(_ now: Date) -> Bool { calendar.isDate(start, equalTo: now, toGranularity: .month) }
}

struct ScheduleView: View {
    let entry: NextGameEntry
    let layout: FaceLayout

    private var unit: CGFloat { layout.unit }

    var body: some View {
        let games = entry.schedule
        if let first = games.first, lead(games.count) {
            let rest = Array(games.dropFirst())
            // The end alone is not worth a row over the days after it.
            let clocks = clocks(first)
            let timed = rest.count < 4 && clocks.count > 1
            GlanceFace(glance: glance(first), layout: layout, fill: fill(rest.count, times: timed)) {
                if rest.isEmpty {
                    alone(first)
                } else {
                    if layout.form == .tall, timed { times(clocks) }
                    ScheduleList(entry: entry, games: rest, layout: layout, first: layout.form == .large, most: 74)
                }
            }
        } else if layout.form == .medium {
            HStack(spacing: 0) {
                ScheduleList(entry: entry, games: Array(games.prefix(3)), layout: layout)
                    .padding(.leading, 16 * unit).padding(.trailing, 10 * unit).padding(.vertical, 5 * unit)
                calendar(tall: true)
            }
        } else {
            VStack(spacing: 0) {
                Group {
                    if layout.form == .wide && games.count > 4 {
                        let split = (min(games.count, 12) + 1) / 2
                        HStack(spacing: 36 * unit) {
                            ScheduleList(entry: entry, games: Array(games.prefix(split)), layout: layout, rows: split)
                            ScheduleList(
                                entry: entry, games: Array(games.dropFirst(split).prefix(split)), layout: layout, rows: split)
                        }
                    } else {
                        ScheduleList(entry: entry, games: games, layout: layout)
                    }
                }
                .padding(.horizontal, 16 * unit).padding(.vertical, 5 * unit)
                calendar(tall: false)
            }
        }
    }

    /// The next game in large type, over the ones after it.
    private func lead(_ count: Int) -> Bool {
        switch layout.form {
        case .small, .tall: true
        case .large: count < 4
        default: count == 1
        }
    }

    private func fill(_ rest: Int, times: Bool) -> CGFloat? {
        switch layout.form {
        case .large: rest > 1 ? 168 : 196
        case .tall:
            rest == 0 ? 286 : min(296, max(196, 462 - 66 * CGFloat(rest) - (times ? 62 : 0)))
        default: nil
        }
    }

    private func calendar(tall: Bool) -> some View {
        let grid = tall
            ? AnyLayout(VStackLayout(spacing: 7 * unit)) : AnyLayout(HStackLayout(spacing: 8 * unit))
        return BoardLink(url: entry.door(.calendar)) {
            grid {
                SignView(sign: .calendar, side: 19 * unit)
                Text("Calendar").font(layout.scale.body(tall ? 12.5 : 15, .bold)).minimumScaleFactor(0.7)
            }
            .padding(.leading, 3 * unit).padding(.trailing, (tall ? 8 : 3) * unit)
            .frame(maxWidth: tall ? 70 * unit : .infinity, maxHeight: tall ? .infinity : 48 * unit)
            .background(layout.mode == .tinted ? Color.white.opacity(0.15) : FaceStyle.button)
            .contentShape(Rectangle())
        }
        .foregroundStyle(FaceStyle.words)
    }

    /// The day is the fact here. The hour qualifies it.
    private func glance(_ game: GlanceGame) -> Glance {
        let state = game.state
        let name = Fact(sign: state.practice ? .cone : .puck, text: game.opponent ?? state.event)
        var glance = Glance(paint: .accent, lede: lede(state), word: Phrase(day(state)))
        glance.word.spoken = state.widgetDate(state.start)
        glance.facts = [
            name, game.team.map { Fact(sign: .people, text: $0) },
            game.rink.map { Fact(sign: .place, text: LiveFact.short($0)) },
        ].compactMap { $0 }
        glance.foot = .fact(name)
        glance.doors = [
            GlanceDoor(title: state.practice ? "Open practice" : "Open game", url: entry.url(.game, game: game)),
            GlanceDoor(title: "Calendar", url: entry.door(.calendar)),
        ]
        return glance
    }

    /// A day in another month needs its month. Its weekday goes with the hour.
    private func day(_ state: GameActivity.Trip) -> String {
        if let today = state.today(entry.displayDate) { return today }
        let first = state.localized(
            state.sameMonth(entry.displayDate) ? .dateTime.weekday(.abbreviated) : .dateTime.month(.abbreviated))
        return "\(first) \(state.localized(.dateTime.day()))"
    }

    private func lede(_ state: GameActivity.Trip) -> String {
        let time = state.time(state.start)
        guard state.today(entry.displayDate) == nil, !state.sameMonth(entry.displayDate) else { return time }
        return "\(state.localized(.dateTime.weekday(.abbreviated))) \(time)"
    }

    /// The only game has room for its whole day.
    @ViewBuilder private func alone(_ game: GlanceGame) -> some View {
        if layout.form == .tall {
            FaceRows(
                rows: steps(game, dressed: true).map {
                    FaceRow(title: $0.0, value: game.state.time($0.1))
                }, layout: layout, most: 58)
        } else {
            times(clocks(game)).frame(maxHeight: .infinity)
        }
    }

    /// The puck drop stands over the day already.
    private func steps(_ game: GlanceGame, dressed: Bool) -> [(String, Date)] {
        let state = game.state
        let captain = state.captain == true
        let steps: [(String, Date?)] = [
            (GameDay.Target.leave.label(practice: false), state.leave),
            (GameDay.Target.arrive.label(practice: false), state.arrive),
            ("Roll call", captain ? state.rollCall : nil),
            (GameDay.Target.dress.label(practice: false), captain || dressed ? state.dress : nil),
        ]
        let ahead = steps.compactMap { label, time in
            time.flatMap { entry.displayDate < $0 && $0 < state.start ? (label, $0) : nil }
        }
        return ahead + [(GameDay.Target.end.label(practice: false), state.end)]
    }

    private func clocks(_ game: GlanceGame) -> [Clock] {
        steps(game, dressed: false).map { Clock(label: $0.0, value: Phrase(game.state, $0.1, period: false)) }
    }

    private func times(_ clocks: [Clock]) -> some View {
        ClockRow(clocks: clocks, scale: layout.scale)
        .padding(.top, 6 * unit)
    }
}

/// Games and practices by day. A day with two of them is written once.
struct ScheduleList: View {
    let entry: NextGameEntry
    let games: [GlanceGame]
    let layout: FaceLayout
    /// Two columns of different length keep one row height.
    var rows: Int?
    var first = true
    var most: CGFloat = 64
    @Environment(\.redactionReasons) private var redaction

    private var unit: CGFloat { layout.unit }

    /// A row's words in one breath. Hidden on a locked phone, they are not read out either.
    static func spoken(_ game: GlanceGame, hidden: Bool) -> String {
        let state = game.state
        let words = [
            game.team, game.opponent.map { "vs \($0)" } ?? state.event, state.widgetDate(state.start),
            state.time(state.start),
        ]
        return Lettering.label(words.compactMap { $0 }.joined(separator: ", "), hidden: hidden)
    }

    var body: some View {
        GeometryReader { proxy in
            let room = max(1, Int(proxy.size.height / (40 * unit)))
            let shown = Array(games.prefix(min(room, layout.form == .tall ? 12 : 6)))
            let height = min(proxy.size.height / CGFloat(max(1, rows ?? shown.count)), most * unit)
            // One team's name says nothing on its own schedule.
            let teams = Set(entry.schedule.compactMap(\.team)).count > 1
            VStack(spacing: 0) {
                ForEach(Array(shown.enumerated()), id: \.offset) { index, game in
                    let state = game.state
                    let again = index > 0 && shown[index - 1].state.zone == state.zone
                        && state.sameDay(shown[index - 1].state.start, state.start)
                    BoardLink(url: entry.url(.game, game: game)) {
                        row(game, again: again, teams: teams).frame(height: height).contentShape(Rectangle())
                    }
                    .overlay(alignment: .top) {
                        if index > 0 || !first {
                            Rectangle().fill(.white.opacity(0.16)).frame(height: 1)
                                .padding(.leading, again ? 52 * unit : 0)
                        }
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(Self.spoken(game, hidden: !redaction.isEmpty))
                }
            }
        }
        .foregroundStyle(FaceStyle.words)
    }

    private func row(_ game: GlanceGame, again: Bool, teams: Bool) -> some View {
        let state = game.state
        let scale = layout.scale
        return HStack(spacing: 8 * unit) {
            VStack(spacing: 3 * unit) {
                Lettering(state.localized(.dateTime.day()), size: 23 * scale.text, weight: 850)
                Text(under(state)).font(scale.body(12.5)).minimumScaleFactor(0.7)
                    .foregroundStyle(layout.mode == .tinted ? FaceStyle.words : FaceStyle.weekday)
                    .widgetAccentable()
            }
            .frame(width: 44 * unit).opacity(again ? 0 : 1)
            SignView(sign: state.practice ? .cone : .puck, side: 24 * unit).frame(width: 26 * unit)
            VStack(alignment: .leading, spacing: 1) {
                Text(game.opponent ?? state.event).font(scale.body(15)).minimumScaleFactor(0.8)
                if teams, let team = game.team { Text(team).font(scale.body(12, .medium)).opacity(0.8) }
            }
            Spacer(minLength: 0)
            Lettering(Phrase(state, state.start), size: 20 * scale.text, weight: 800, minor: 0.62)
                .fixedSize()
        }
    }

    /// Under the day's number: the weekday, with its month when that is another one.
    private func under(_ state: GameActivity.Trip) -> String {
        if let today = state.today(entry.displayDate) { return today }
        let weekday = state.localized(.dateTime.weekday(.abbreviated))
        return state.sameMonth(entry.displayDate) ? weekday : "\(weekday) \(state.localized(.dateTime.month(.abbreviated)))"
    }
}
