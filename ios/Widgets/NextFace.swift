import SwiftUI
import WidgetKit

/// The next deadline of the game, or for a Captain the count that decides it.
/// The roll call is the second half of that on its own.
struct NextFace: View {
    let entry: NextGameEntry
    let game: GlanceGame
    let layout: FaceLayout

    private var state: GameActivity.Trip { game.state }
    private var now: Date { entry.displayDate }

    var body: some View {
        let board = WidgetBoard(game, at: now)
        let day = TeamDay(state, at: now)
        let glance = glance(board, day)
        GlanceFace(glance: glance, layout: layout, fill: fill) {
            if state.captain == true || state.isLegacyRoll {
                team(board, day, color: glance.paint.bright)
            } else {
                trip(board)
            }
            if layout.form == .tall || layout.form == .wide && entry.kind.counts, !entry.schedule.isEmpty {
                ScheduleList(entry: entry, games: entry.schedule, layout: layout, first: false)
                    .padding(.top, 6 * layout.unit)
            }
        }
    }

    /// Every later game takes a row of its room.
    private var fill: CGFloat? {
        layout.form == .tall ? min(296, 196 + 50 * CGFloat(max(0, 2 - entry.schedule.count))) : nil
    }

    // MARK: The words

    private func glance(_ board: WidgetBoard, _ day: TeamDay?) -> Glance {
        var glance: Glance
        switch board.focus {
        case .time(let step): glance = clock(step, board)
        case .tally(let tally): glance = count(tally, board, day)
        case .task(let headline): glance = task(headline, day)
        }
        glance.doors = doors(board, day)
        let room = layout.form == .wide || layout.form == .tall && entry.kind.counts ? 3 : 2
        glance.doors = Array(glance.doors.prefix(room))
        // Two facts fit here, and one of them is where to go.
        if layout.form == .medium, let rink, let place = glance.facts.firstIndex(of: rink), place > 1 {
            glance.facts.remove(at: place)
            glance.facts.insert(rink, at: 1)
        }
        return glance
    }

    private var opponent: Fact? { game.opponent.map { Fact(sign: .puck, text: $0) } }
    private var club: Fact? { game.team.map { Fact(sign: .people, text: $0) } }
    private var rink: Fact? { game.rink.map { Fact(sign: .place, text: LiveFact.short($0)) } }
    private var name: Fact {
        opponent ?? club ?? (state.practice ? Fact(sign: .cone, text: "Practice") : Fact(sign: .puck, text: "Game"))
    }

    private func clock(_ step: GameDay.Step, _ board: WidgetBoard) -> Glance {
        let label = name(step.target)
        let today = state.sameDay(step.time, now)
        var facts = [Fact]()
        if state.rinkChanged == true { facts.append(Fact(sign: .place, text: "Rink changed")) }
        let medium = layout.form == .medium
        // The medium size says the day over the time instead.
        if !today, !medium { facts.append(Fact(sign: .calendar, text: state.widgetDate(step.time))) }
        facts += [opponent, rink].compactMap { $0 }
        if let jersey = board.kit?.jersey { facts.append(Fact(sign: .shirt, text: jersey.label)) }
        if let duty = board.kit?.duty {
            let named = game.duties == 1 ? game.dutyNames?.first : nil
            facts.append(Fact(sign: .duty, text: named ?? duty))
        }
        facts += [club].compactMap { $0 }
        var glance = Glance(paint: .accent, lede: label, word: Phrase(state, step.time), facts: facts)
        if !today {
            glance.smallLede = step.target == .start ? state.widgetDate(step.time) : state.widgetTarget(step, at: now)
            if medium { glance.lede = glance.smallLede }
        }
        glance.foot = .fact(state.rinkChanged == true ? Fact(sign: .place, text: "Rink changed") : name)
        glance.line = GameDay.remaining(state, at: now)
            .filter { $0.target != step.target && ($0.target != .end || !hasTrip) }
            .prefix(2).map { Clock(label: name($0.target), value: Phrase(state, $0.time, period: false)) }
        let drop = Clock(label: name(.start), value: Phrase(state, state.start, period: false))
        glance.side = step.target != .start && now < state.start ? .clock(drop) : glance.line.first.map(Glance.Foot.clock)
        return glance
    }

    private func count(_ tally: TeamDay.Tally, _ board: WidgetBoard, _ day: TeamDay?) -> Glance {
        let roll = day?.counts
        let stamp = board.stamp.map { Fact(sign: .clock, text: $0) }
        var glance: Glance
        switch tally {
        case .replies, .expected:
            let expected = roll?.expected ?? tally.value
            let waiting = roll?.missing ?? 0
            let all = expected + waiting
            let day = state.sameDay(state.start, now) ? nil : Fact(sign: .calendar, text: state.widgetDate(state.start))
            // On its own evening the roll call's time counts, also for a game after midnight.
            let ahead = state.sameDay(state.rollCall, now) ? nil : day
            let reply = waiting > 0 ? Fact(sign: .reply, text: "\(waiting) to reply") : nil
            glance = Glance(paint: .accent, lede: "Expected", word: Phrase("\(expected) of \(all)"))
            glance.facts = [
                goalies(roll, here: false), ahead, reply, ahead == nil ? day : nil, opponent, rink, stamp,
            ].compactMap { $0 }
            if waiting > 0 {
                glance.smallLede = "To reply"
                glance.smallWord = Phrase("\(waiting)")
                glance.foot = .fact(ahead ?? Fact(sign: .clock, text: "Opens \(state.time(state.rollCall))"))
            } else {
                glance.smallWord = Phrase("\(expected)/\(all)")
                glance.foot = .fact(ahead ?? goalies(roll, here: false) ?? name)
            }
        case .arrivals(let here, let expected):
            glance = Glance(paint: .accent, lede: "Here", word: Phrase("\(here) of \(expected)"))
            glance.smallWord = Phrase("\(here)/\(expected)")
            // The widest size counts them under the slats.
            let away = layout.form == .large || layout.form == .tall ? max(0, expected - here) : 0
            glance.facts = [
                goalies(roll, here: true), away > 0 ? Fact(sign: .missing, text: "\(away) missing") : nil,
                stamp, opponent, rink, club,
            ].compactMap { $0 }
            let slats = Glance.Foot.slats(Slats.count(here, of: expected))
            glance.side = slats
            glance.foot = slats
        case .shortage(let short):
            // Red here is a warning, so there is no field of it.
            glance = Glance(paint: .bare, lede: "Roll call", word: Phrase("\(short) short"))
            let here = board.arrivalsWhenShort.map { Fact(sign: .people, text: $0) }
            glance.facts = [here, goalies(roll, here: true), stamp, opponent, rink].compactMap { $0 }
            glance.foot = .fact(here ?? name)
        }
        if let alert = board.caption {
            let fact = Fact(sign: state.rinkChanged == true ? .place : .goalie, text: alert)
            if !glance.facts.contains(where: { $0.text == alert }) { glance.facts.insert(fact, at: 0) }
            glance.foot = .fact(fact)
        }
        return glance
    }

    private func task(_ headline: String, _ day: TeamDay?) -> Glance {
        let stamp = day?.stamp.map { Fact(sign: .clock, text: $0) }
        let goalie = headline == "No goalie confirmed"
        let sign: Sign = goalie ? .goalie : headline == "Check replies" ? .reply : headline == "Check arrivals" ? .check : .people
        let note = Fact(sign: sign, text: headline)
        if day?.phase == .after {
            let word = headline == "Choose MVP" ? "MVP" : headline == "Confirm attendance" ? "Attendance" : "Review"
            return Glance(
                paint: .accent, lede: TeamDay.Phase.after.rawValue, word: Phrase(word),
                facts: [opponent, rink, club, stamp].compactMap { $0 }, foot: .fact(name))
        }
        let opens = entry.kind.counts && day?.phase == .replies
        if opens, !state.sameDay(state.rollCall, now) { return ahead(note, stamp) }
        let step = now < state.start
            ? GameDay.Step(target: .start, time: opens ? state.rollCall : state.start)
            : GameDay.Step(target: .end, time: state.end)
        var glance = Glance(paint: .accent, lede: opens ? "Roll call" : name(step.target), word: Phrase(state, step.time))
        glance.facts = [state.rinkChanged == true ? Fact(sign: .place, text: "Rink changed") : nil,
            goalie ? note : opponent, goalie ? opponent : note, rink, club, stamp].compactMap { $0 }
        if !state.sameDay(step.time, now) {
            glance.smallLede = state.widgetDate(step.time)
            glance.facts.insert(Fact(sign: .calendar, text: state.widgetDate(step.time)), at: 0)
        }
        glance.foot = .fact(state.rinkChanged == true ? glance.facts[0] : goalie || entry.kind.counts ? note : name)
        return glance
    }

    /// Before game day the day is the answer. A time alone would read as tonight's.
    private func ahead(_ note: Fact, _ stamp: Fact?) -> Glance {
        let opens = Fact(sign: .clock, text: "Opens \(state.time(state.rollCall))")
        let moved = state.rinkChanged == true ? Fact(sign: .place, text: "Rink changed") : nil
        // A game after midnight has its roll call the evening before.
        let night = state.sameDay(state.rollCall, state.start)
            ? nil : Fact(sign: .calendar, text: state.widgetDate(state.start))
        return Glance(
            paint: .accent, lede: "Roll call", word: Phrase(state.widgetDay(state.rollCall)),
            facts: [moved, opponent, opens, night, rink, note, club, stamp].compactMap { $0 }, foot: .fact(moved ?? opens))
    }

    private func goalies(_ roll: GameActivity.Roll?, here: Bool) -> Fact? {
        guard let roll else { return nil }
        let text = roll.coverage(practice: state.practice, atRink: here)
        guard !text.isEmpty else { return nil }
        if here, roll.goaliesHere == 1 { return Fact(sign: .goalie, text: "Goalie here") }
        if !here, roll.goalies > 0 {
            return Fact(sign: .goalie, text: roll.goalies == 1 ? "1 goalie" : "\(roll.goalies) goalies")
        }
        return Fact(sign: .goalie, text: text)
    }

    private func name(_ target: GameDay.Target) -> String { target.label(practice: state.practice) }

    // MARK: The ways on

    private func doors(_ board: WidgetBoard, _ day: TeamDay?) -> [GlanceDoor] {
        let event = GlanceDoor(
            title: state.practice ? "Open practice" : "Open game",
            url: entry.isExample ? nil : entry.url(.game) ?? state.game)
        #if STRIDE
            let action = board.action.map {
                GlanceDoor(
                    title: $0.label, url: nil, directions: entry.isExample ? nil : (key: game.key, details: $0 == .rink))
            }
            if layout.form == .medium { return [action].compactMap { $0 } }
            let bag = entry.kitTarget == .bag && now < state.end && state.final != true
                ? GlanceDoor(title: GameDay.Shortcut.bag.label, url: entry.url(.bag)) : nil
            return [bag, action, event].compactMap { $0 }
        #else
            func open(_ task: GameDay.Shortcut) -> GlanceDoor {
                GlanceDoor(
                    title: task == .team ? "Lineup" : task.label,
                    url: entry.isExample ? nil : state.teamDestination(for: task))
            }
            guard state.captain == true, let day else {
                return state.isLegacyRoll && board.action == .roll ? [open(.roll), event] : [event]
            }
            switch day.phase {
            case .replies: return [open(.team), event]
            case .roll:
                if case .tally(.shortage) = board.focus, layout.form == .medium { return [open(.roll)] }
                return [open(.roll), open(.team), event]
            case .bench: return [event, open(.team)]
            case .after: return [open(.wrap), event]
            }
        #endif
    }

    // MARK: The larger sizes

    private var steps: [GameDay.Step] { Array(GameDay.remaining(state, at: .distantPast)) }
    private var hasTrip: Bool { steps.contains { $0.target != .start && $0.target != .end } }

    /// The evening from door to door, with the part that is next in color.
    @ViewBuilder private func trip(_ board: WidgetBoard) -> some View {
        let shown: [GameDay.Target] = [.leave, .arrive, .start, steps.contains { $0.target == .home } ? .home : .end]
        let points = steps.filter { shown.contains($0.target) }
        let current: GameDay.Target? = if case .time(let step) = board.focus { step.target } else { nil }
        let lit = points.last { point in
            guard let current, let index = steps.firstIndex(where: { $0.target == current }) else { return false }
            return current == .pack ? point.target == points.first?.target : steps.firstIndex(of: point)! <= index
        }
        let slats = points.map { point in
            let share: CGFloat = switch point.target {
            case .arrive: 0.95
            case .start: 2.3
            default: 1
            }
            let sign: Sign = switch point.target {
            case .leave: .car
            case .arrive: .shirt
            case .start: state.practice ? .cone : .puck
            case .end: .flag
            default: .home
            }
            return Slats.Slat(share: share, lit: point == lit, sign: sign)
        }
        // Four times stand side by side, so they keep one size.
        let still = FaceScale(unit: layout.unit, type: .large)
        VStack(spacing: 9 * layout.unit) {
            Slats(slats: slats, color: FaceStyle.accent, mode: layout.mode, unit: layout.unit)
                .frame(height: (layout.form == .wide ? 42 : 31) * layout.unit)
            GeometryReader { proxy in
                let places = Slats.starts(slats, width: proxy.size.width, gap: 3 * layout.unit)
                ForEach(Array(points.enumerated()), id: \.offset) { index, point in
                    let last = index == points.count - 1 && index > 0
                    ClockColumn(
                        clock: Clock(label: name(point.target), value: Phrase(state, point.time, period: false)),
                        scale: still, trailing: last, under: true)
                        .frame(width: places[index].width, alignment: last ? .trailing : .leading)
                        .offset(x: places[index].x)
                }
            }
            .frame(height: 38 * layout.unit)
        }
        if layout.form == .wide || layout.form == .tall {
            let rest = steps.filter { !shown.contains($0.target) && $0.target != .end }
                .map { Clock(label: name($0.target), value: Phrase(state, $0.time, period: false)) }
            if !rest.isEmpty {
                ClockRow(clocks: Array(rest.prefix(3)), scale: layout.scale)
                    .padding(.top, (layout.form == .wide ? 26 : 8) * layout.unit)
            }
        }
    }

    @ViewBuilder private func team(_ board: WidgetBoard, _ day: TeamDay?, color: Color) -> some View {
        let wide = layout.form == .wide || layout.form == .tall
        if case .tally(let tally) = board.focus {
            let slats: [Slats.Slat] = switch tally {
            case .arrivals(let here, let expected): Slats.count(here, of: expected)
            case .shortage: Slats.count(day?.counts?.arrived ?? 0, of: day?.counts?.expected ?? 0)
            default: Slats.count(
                day?.counts?.expected ?? tally.value, of: (day?.counts?.expected ?? tally.value) + (day?.counts?.missing ?? 0))
            }
            Slats(slats: slats, color: color, mode: layout.mode, unit: layout.unit)
                .frame(height: (wide ? 26 : 22) * layout.unit)
        }
        if wide, let roll = day?.counts {
            let missing = day?.phase == .roll ? Clock(label: "Missing", value: Phrase("\(max(0, roll.expected - roll.arrived))")) : nil
            ClockRow(clocks: [
                missing, Clock(label: "Goalies", value: Phrase("\(roll.goalies)")),
                Clock(label: "To reply", value: Phrase("\(roll.missing)")),
            ].compactMap { $0 }, scale: layout.scale)
            .padding(.top, 20 * layout.unit)
        }
        ClockRow(clocks: times(board, day), scale: layout.scale).padding(.top, (wide ? 16 : 2) * layout.unit)
    }

    /// What the word above does not say already.
    private func times(_ board: WidgetBoard, _ day: TeamDay?) -> [Clock] {
        func clock(_ label: String, _ time: Date) -> Clock {
            Clock(label: label, value: Phrase(state, time, period: false))
        }
        let replies = day?.phase == .replies
        let task = if case .task = board.focus { true } else { false }
        let said = task && now < state.start && !(entry.kind.counts && replies)
        return Array([
            replies && !entry.kind.counts ? clock("Roll call", state.rollCall) : nil,
            state.dress.flatMap { now < state.start && $0 < state.start ? clock("Dressed", $0) : nil },
            said ? nil : clock(name(.start), state.start),
            clock("Ends", state.end),
        ].compactMap { $0 }.prefix(3))
    }
}
