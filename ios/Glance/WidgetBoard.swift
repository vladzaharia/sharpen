import Foundation

/// One fact gets the largest type. All observations, including their
/// timestamps, come from the same game-day state used by the Live Activity.
struct WidgetBoard: Equatable, Sendable {
    enum Focus: Equatable, Sendable {
        case time(GameDay.Step)
        case tally(TeamDay.Tally)
        case task(String)
    }

    struct Kit: Equatable, Sendable {
        let jersey: HockeyJersey?
        let duty: String?

        init?(_ game: GlanceGame) {
            jersey = HockeyJersey(game.jersey)
            duty = game.duties > 0 ? (game.duties == 1 ? "1 duty" : "\(game.duties) duties") : nil
            if jersey == nil && duty == nil { return nil }
        }

        var label: String { [jersey?.label, duty].compactMap { $0 }.joined(separator: " · ") }
    }

    let focus: Focus
    let kit: Kit?
    let caption: String?
    let schedule: String
    let detail: String?
    let stamp: String?
    let action: GameDay.Shortcut?

    init(_ game: GlanceGame, at date: Date, accessory: Bool = false) {
        let state = game.state
        let start = GameDay.Step(target: .start, time: state.start)
        let playing = date >= state.start && state.final != true
        let day = state.widgetDate(state.start)
        let when = "\(day) · \(state.time(state.start))"
        let near = date >= state.countdown
        kit = accessory || state.captain == true || state.isLegacyRoll ? nil : Kit(game)
        if (!accessory || near), let team = TeamDay(state, at: date) {
            focus = team.tally.map(Focus.tally) ?? .task(team.headline)
            if case .arrivals = team.tally, let roll = state.roll,
                (state.rinkChanged == true || roll.goalies == 0 || roll.goaliesHere == 0),
                !team.detail.isEmpty
            {
                caption = team.detail
            } else {
                caption = nil
            }
            schedule = playing ? team.schedule : when
            detail = team.detail.isEmpty ? nil : team.detail
            stamp = team.stamp
            action = team.phase.shortcut
            return
        }
        if state.isLegacyRoll, let roll = state.currentRoll(at: date) {
            focus = .tally(.arrivals(roll.arrived, of: roll.expected))
            caption = nil
            schedule = when
            detail = nil
            stamp = "As of \(state.time(state.checked))"
            action = .roll
            return
        }

        stamp = nil
        detail = kit?.label
        let directions: GameDay.Shortcut? =
            !accessory && state.directions && state.rinkChanged != true && state.final != true ? .directions : nil

        guard state.captain != true, !state.isLegacyRoll, near,
            let trip = GameDay(state, at: date)
        else {
            focus = .time(start)
            action = directions
            caption = day
            if let leave = state.leave, leave > date {
                schedule = "Leave \(state.widgetTime(leave, relativeTo: state.start))"
            } else {
                schedule = ""
            }
            return
        }

        // Keep departure prominent while there's still time to pack. The
        // smaller Lock Screen follows every step of the trip in order.
        var step = trip.next
        if !accessory, step.target == .pack, let leave = trip.related.first(where: { $0.target == .leave }) {
            step = leave
        }
        focus = .time(step)
        // Directions are useful before the planned arrival. Once it is
        // time to dress, open this game's rink sheet even without a pin.
        if !accessory, trip.shortcut == .rink, [.dress, .start, .end].contains(step.target) {
            action = .rink
        } else {
            action = directions
        }
        switch step.target {
        case .leave:
            if let pack = state.pack, pack < step.time {
                caption = pack > date ? "Pack \(state.widgetTime(pack, relativeTo: step.time))" : "Pack now"
            } else {
                caption = nil
            }
        case .arrive:
            caption = state.dress.flatMap { dress in
                dress > step.time && dress < state.start
                    ? "Dressed by \(state.widgetTime(dress, relativeTo: step.time))" : nil
            }
        case .start:
            caption = state.dress.map { $0 <= date } == true ? "Warm up" : day
        default:
            caption = nil
        }
        if step.target == .start {
            schedule = ""
        } else if playing || state.final == true {
            schedule = when
        } else if state.sameDay(step.time, state.start) {
            schedule = "\(state.title) \(state.time(state.start))"
        } else {
            schedule = when
        }
    }
}

extension GameActivity.Trip {
    func widgetDate(_ date: Date) -> String {
        var format = Date.FormatStyle().weekday(.abbreviated).month(.abbreviated).day()
        format.timeZone = timeZone
        return date.formatted(format)
    }

    func sameDay(_ a: Date, _ b: Date) -> Bool {
        var calendar = Calendar.current
        calendar.timeZone = timeZone
        return calendar.isDate(a, inSameDayAs: b)
    }

    func widgetTarget(_ step: GameDay.Step, at now: Date) -> String {
        let name = step.target.label(practice: practice)
        guard step.target != .start, !sameDay(step.time, start) || !sameDay(step.time, now) else { return name }
        return "\(name) · \(widgetWeekday(step.time))"
    }

    func widgetTime(_ date: Date, relativeTo reference: Date) -> String {
        sameDay(date, reference) ? time(date) : "\(widgetWeekday(date)) \(time(date))"
    }

    private func widgetWeekday(_ date: Date) -> String {
        var format = Date.FormatStyle().weekday(.abbreviated)
        format.timeZone = timeZone
        return date.formatted(format)
    }
}
