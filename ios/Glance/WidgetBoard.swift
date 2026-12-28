import Foundation

enum HockeyWidgetKind: String, Sendable, CaseIterable {
    case next = "NextGame"
    case schedule = "Schedule"
    case training = "Training"
    #if STRIDE
        case kit = "Kit"
    #else
        case roll = "RollCall"
    #endif
}

/// The picker may run before sign-in. Give it an inert example without
/// opening the shared store. Only a configured widget gets the club's game.
struct NextGameEntry: Sendable {
    let date: Date
    let game: GlanceGame?
    let isExample: Bool

    let kind: HockeyWidgetKind
    let schedule: [GlanceGame]
    let training: TrainingBoard?
    let focus: TrainingBoard.Focus
    private let linkBase: URL?
    private let selectedKey: String?

    var hasAccount: Bool { linkBase != nil }
    var displayDate: Date { isExample ? (game?.state.checked ?? date) : date }

    func url(_ task: WidgetTarget, game: GlanceGame? = nil) -> URL? {
        task.link(base: linkBase, key: game?.key ?? selectedKey)
    }

    /// A page of its own, such as the calendar, needs no game or team.
    func door(_ page: WidgetTarget) -> URL? {
        linkBase?.appending(queryItems: [.init(name: "open", value: page.rawValue)])
    }

    var destination: URL? {
        guard !isExample else { return nil }
        switch kind {
        case .next:
            guard let game else { return nil }
            // A followed return trip can outlast the scheduled game.
            if date >= game.state.end || game.state.final == true { return game.state.game }
            return url(.game) ?? game.state.game
        case .schedule: return url(.game)
        case .training: return url(training?.target(for: focus) ?? focus.shortcut)
        #if STRIDE
            case .kit: return url(kitTarget)
        #else
            case .roll: return url(.roll)
        #endif
        }
    }

    #if STRIDE
        /// The large card uses the space under the headline for the other
        /// deadlines. A day change belongs to the clock it qualifies.
        var extraSteps: [GameDay.Step] {
            guard let game else { return [] }
            var steps = Array(GameDay.remaining(game.state, at: displayDate))
            if kind == .next, case .time(let main) = WidgetBoard(game, at: displayDate).focus {
                var featured: Set<GameDay.Target> = [main.target, .start]
                if main.target == .leave { featured.insert(.pack) }
                if main.target == .arrive { featured.insert(.dress) }
                if main.target == .start, displayDate < game.state.countdown { featured.insert(.leave) }
                steps.removeAll { featured.contains($0.target) }
            }
            return Array(steps.prefix(3))
        }

        var kitTarget: WidgetTarget {
            guard let state = game?.state else { return .bag }
            return displayDate < (state.leave ?? state.arrive ?? state.start) ? .bag : .rink
        }
    #endif

    init(
        at now: Date, team: String? = nil, accessory: Bool = false, preview: Bool = false,
        kind: HockeyWidgetKind = .next, focus: TrainingBoard.Focus = .automatic,
        card: @autoclosure () -> GlanceCard?
    ) {
        date = now
        isExample = preview
        self.kind = kind
        self.focus = focus
        let stored = preview ? nil : card()
        let current = stored.flatMap { now < $0.expires ? $0 : nil }
        linkBase = current?.linkBase
        if kind == .training {
            // A Lock Screen shortcut has no copy of the member's training data.
            let item = preview ? Self.samplePlan : focus.select(current?.training ?? [], team: team)
            training = accessory ? nil : item
            selectedKey = item?.key
            game = nil
            schedule = []
            return
        }
        training = nil
        var upcoming = preview ? Self.sampleSchedule(after: now) : current?.schedule(team: team, at: now) ?? []
        #if RALLY
            if kind == .roll {
                upcoming = upcoming.filter { TeamDay($0.state, at: preview ? $0.state.checked : now) != nil }
            }
        #endif
        let selected = kind == .next && !preview
            ? current?.next(team: team, at: now, accessory: accessory) : upcoming.first
        game = accessory ? selected?.lockScreen : selected
        selectedKey = selected?.key
        if kind == .schedule {
            schedule = accessory ? upcoming.prefix(3).map(\.lockScreen) : upcoming
        } else {
            schedule = accessory ? [] : Array(upcoming.dropFirst().prefix(3))
        }
    }

    private static let samplePlan = TrainingBoard(
        key: "", team: "Sample plan", tier: .training, checked: Date(timeIntervalSince1970: 0),
        ice: .init(
            minutes: 22, people: 2, goalie: false, drills: ["Staggered entry", "Low outlet", "Catch in stride"],
            durations: [8, 8, 6]),
        favorite: nil)

    private static func sampleSchedule(after now: Date) -> [GlanceGame] {
        guard let first = example(after: now) else { return [] }
        var list = [first]
        for (index, hours) in [46, 72, 121, 167].enumerated() {
            let offset = Double(hours) * 3600
            let state = GameActivity.Trip(
                game: first.state.game, directions: false, checked: first.state.checked,
                start: first.state.start.addingTimeInterval(offset), end: first.state.end.addingTimeInterval(offset),
                zone: first.state.zone, practice: index.isMultiple(of: 2))
            list.append(GlanceGame(
                key: "", state: state, teamID: nil, team: "Sample team",
                opponent: state.practice ? nil : (index == 1 ? "Northshore" : "Fog Hawks")))
        }
        return list
    }

    private static func example(after now: Date) -> GlanceGame? {
        // Both pickers show the next Thursday 9:30 PM game in the phone's clock format.
        let zone = "America/Los_Angeles"
        var calendar = Calendar(identifier: .gregorian)
        guard let local = TimeZone(identifier: zone), let game = URL(string: "about:blank") else { return nil }
        calendar.timeZone = local
        let thursday = DateComponents(hour: 21, minute: 30, weekday: 5)
        guard let start = calendar.nextDate(after: now, matching: thursday, matchingPolicy: .nextTime) else { return nil }
        let end = start.addingTimeInterval(75 * 60)
        #if STRIDE
            let trip = GameActivity.Trip(
                game: game, directions: true, checked: start.addingTimeInterval(-120 * 60),
                start: start, end: end, zone: zone, practice: false,
                pack: start.addingTimeInterval(-75 * 60), leave: start.addingTimeInterval(-60 * 60),
                arrive: start.addingTimeInterval(-30 * 60), dress: start.addingTimeInterval(-10 * 60))
            return GlanceGame(key: "", state: trip, teamID: nil, team: "Sample game", jersey: "dark", duties: 1, dutyNames: ["Pucks"])
        #else
            let trip = GameActivity.Trip(
                game: game, directions: false, checked: start.addingTimeInterval(-40 * 60),
                start: start, end: end, zone: zone, practice: false, captain: true,
                roll: .init(expected: 12, arrived: 4, missing: 1, goalies: 1, active: true, short: 0, goaliesHere: 0))
            return GlanceGame(key: "", state: trip, teamID: nil, team: "Sample game")
        #endif
    }
}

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

        var label: String { [jersey?.label, duty].compactMap { $0 }.joined(separator: ", ") }
    }

    let focus: Focus
    let kit: Kit?
    let caption: String?
    let arrivalsWhenShort: String?
    let schedule: String
    let detail: String?
    let stamp: String?
    let action: GameDay.Shortcut?

    init(_ game: GlanceGame, at date: Date, accessory: Bool = false) {
        let state = game.state
        let start = GameDay.Step(target: .start, time: state.start)
        let playing = date >= state.start && state.final != true
        let day = state.widgetDate(state.start)
        let when = "\(day), \(state.time(state.start))"
        let near = date >= state.countdown
        kit = accessory || state.captain == true || state.isLegacyRoll ? nil : Kit(game)
        if (!accessory || near), let team = TeamDay(state, at: date) {
            focus = team.tally.map(Focus.tally) ?? .task(team.headline)
            caption = team.rollAlert
            arrivalsWhenShort = team.arrivalsWhenShort?.headline
            schedule = playing ? team.schedule : when
            detail = team.note.isEmpty ? nil : team.note
            stamp = team.stamp
            action = team.phase.shortcut
            return
        }
        arrivalsWhenShort = nil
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
                    ? "Dressed \(state.widgetTime(dress, relativeTo: step.time))" : nil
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
        var day = Date.FormatStyle().month(.abbreviated).day()
        day.timeZone = timeZone
        return "\(widgetWeekday(date)) \(date.formatted(day))"
    }

    func widgetDay(_ date: Date) -> String {
        var day = Date.FormatStyle().day()
        day.timeZone = timeZone
        return "\(widgetWeekday(date)) \(date.formatted(day))"
    }

    func sameDay(_ a: Date, _ b: Date) -> Bool {
        var calendar = Calendar.current
        calendar.timeZone = timeZone
        return calendar.isDate(a, inSameDayAs: b)
    }

    func widgetTarget(_ step: GameDay.Step, at now: Date) -> String {
        let name = step.target.label(practice: practice)
        guard step.target != .start, !sameDay(step.time, start) || !sameDay(step.time, now) else { return name }
        return "\(name), \(widgetWeekday(step.time))"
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
