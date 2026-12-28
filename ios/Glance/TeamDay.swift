import Foundation

/// Only an explicit saved roll call advances a captain to the bench before
/// puck drop. A full room, a stale count and a missing roll are not proof.
enum TeamTask: String, Codable, Sendable {
    case bench, attendance, mvp, complete
}

struct TeamDay: Equatable, Sendable {
    enum Phase: String, Sendable {
        case replies = "Replies"
        case roll = "Roll call"
        case bench = "Bench"
        case after = "Wrap-up"

        var shortcut: GameDay.Shortcut {
            switch self {
            case .replies, .bench: .team
            case .roll: .roll
            case .after: .wrap
            }
        }
    }

    /// The live card's round buttons, left to right.
    var signs: [GameDay.Shortcut] {
        phase == .roll ? [.roll, .team] : [phase.shortcut]
    }

    /// The widget can magnify the number without parsing a sentence or
    /// reconstructing the decision about which observation is still valid.
    enum Tally: Equatable, Sendable {
        case replies(Int), expected(Int), arrivals(Int, of: Int), shortage(Int)

        var value: Int {
            switch self {
            case .replies(let n), .expected(let n), .arrivals(let n, _), .shortage(let n): n
            }
        }

        var label: String {
            switch self {
            case .replies: "to reply"
            case .expected: "expected"
            case .arrivals(_, let expected): "of \(expected) here"
            case .shortage: "short to start"
            }
        }

        var headline: String { "\(value) \(label)" }
    }

    let phase: Phase
    let from: Date
    let until: Date
    let headline: String
    let tally: Tally?
    let arrivalsWhenShort: Tally?
    let note: String
    let rollAlert: String?
    let schedule: String
    let dressedBy: String?
    let stamp: String?
    let counts: GameActivity.Roll?
    let chip: String

    // The Live Activity uses one line. The widget gives the count and
    // the goalie status independent space on a narrow screen.
    var detail: String {
        if let arrivalsWhenShort { return "\(arrivalsWhenShort.headline), \(note.prefix(1).lowercased() + note.dropFirst())" }
        return note
    }

    init?(_ state: GameActivity.Trip, at date: Date) {
        guard state.captain == true, state.teamTask != .complete, date < state.visibleUntil else { return nil }
        from = date
        let playing = date >= state.start && date < state.end && state.final != true
        let finished = date >= state.end || state.final == true
        let startLabel = state.practice ? "Practice" : date >= state.start ? "Game" : "Puck drop"
        schedule = playing ? "Ends \(state.time(state.end))" : "\(startLabel) \(state.time(state.start))"
        dressedBy = state.dress.flatMap {
            !finished && !playing && $0 < state.start ? state.widgetTime($0, relativeTo: state.start) : nil
        }
        let fresh = state.checked <= date && date < state.checked.addingTimeInterval(300)
        // The next-game widget can show fresh replies before the opt-in window.
        let roll = date < state.countdown && fresh ? state.roll : state.currentRoll(at: date)
        var next = state.visibleUntil
        var observed = false
        var count: Tally?
        var supporting: Tally?
        let rinkNotice = state.rinkChanged == true && !finished ? "Rink changed" : nil
        var alert: String?
        var info = ""
        var compact: String?
        if finished {
            phase = .after
            switch fresh ? state.teamTask : nil {
            case .attendance: headline = "Confirm attendance"; observed = true
            case .mvp: headline = "Choose MVP"; observed = true; compact = "MVP"
            default: headline = "Review wrap-up"
            }
        } else if playing || state.teamTask == .bench {
            phase = .bench
            next = min(next, playing ? state.end : state.start)
            let lineup = fresh && state.hasLineup == true
            let confirmed = fresh && !playing && state.teamTask == .bench
            observed = lineup || confirmed
            headline = confirmed ? "Roll call confirmed" : lineup ? "Review lineup" : "Check team"
            if confirmed && lineup { info = "Review lineup" }
        } else if date >= state.rollCall {
            phase = .roll
            next = min(next, state.start)
            if let roll {
                observed = true
                let arrivals = Tally.arrivals(roll.arrived, of: roll.expected)
                let coverage = roll.coverage(practice: state.practice, atRink: true)
                if !coverage.isEmpty && (roll.goalies == 0 || roll.goaliesHere == 0) { alert = coverage }
                let scarce = !state.practice && (roll.short ?? 0) > 0
                if scarce, date >= state.startWindow, let short = roll.short {
                    let shortage = Tally.shortage(short)
                    count = shortage
                    headline = shortage.headline
                    if short < 100 { compact = "\(short) short" }
                    supporting = arrivals
                } else {
                    if scarce { next = min(next, state.startWindow) }
                    count = arrivals
                    headline = arrivals.headline
                }
                info = coverage
                let ratio = "\(roll.arrived)/\(roll.expected)"
                if compact == nil && ratio.count <= 6 { compact = ratio }
            } else {
                headline = "Check arrivals"
            }
        } else {
            phase = .replies
            next = min(next, state.rollCall)
            if let roll {
                observed = true
                let expected = Tally.expected(roll.expected)
                let missing = Tally.replies(roll.missing)
                if !state.practice && roll.goalies == 0 {
                    headline = "No goalie confirmed"
                    compact = "No goalie"
                    info = roll.missing > 0 ? "\(expected.headline), \(missing.headline)" : expected.headline
                } else {
                    let coverage = roll.missing == 0
                        ? roll.coverage(practice: state.practice, atRink: false)
                        : roll.goalies == 1 ? "1 goalie" : "\(roll.goalies) goalies"
                    let highlight = roll.missing > 0 ? missing : expected
                    count = highlight
                    headline = highlight.headline
                    if roll.missing > 0 && roll.missing < 100 { compact = missing.headline }
                    if state.practice && roll.goalies == 0 {
                        info = roll.missing > 0 ? expected.headline : ""
                    } else {
                        info = roll.missing > 0 ? "\(expected.headline), \(coverage.prefix(1).lowercased() + coverage.dropFirst())" : coverage
                    }
                }
            } else {
                headline = "Check replies"
            }
        }
        // Every observed value expires on the phone, even if an update is missed.
        tally = count
        counts = phase == .replies || phase == .roll ? roll : nil
        until = observed ? min(next, state.checked.addingTimeInterval(300)) : next
        stamp = observed ? "As of \(state.time(state.checked))" : nil
        arrivalsWhenShort = rinkNotice == nil ? supporting : nil
        note = rinkNotice ?? info
        rollAlert = phase == .roll && observed ? rinkNotice ?? alert : nil
        chip = compact ?? phase.rawValue
    }
}

extension GameActivity.Roll {
    func coverage(practice: Bool, atRink: Bool) -> String {
        if goalies == 0 { return practice ? "" : "No goalie confirmed" }
        guard atRink, let here = goaliesHere, goalies > 0 else {
            return goalies == 1 ? "1 goalie expected" : "\(goalies) goalies expected"
        }
        if here == 0 { return goalies == 1 ? "Goalie unmarked" : "Goalies unmarked" }
        return here == 1 ? "1 goalie here" : "\(here) goalies here"
    }
}

extension GameActivity.Trip {
    func teamDestination(for shortcut: GameDay.Shortcut) -> URL {
        let tab: String
        switch shortcut {
        case .roll: tab = "roll"
        case .team: tab = "lineup"
        case .wrap: tab = "after"
        default: return destination
        }
        return game.appending(queryItems: [.init(name: "tab", value: tab)])
    }

    var rollCall: Date { start.addingTimeInterval(-90 * 60) }
    var startWindow: Date { start.addingTimeInterval(-15 * 60) }

    var teamDay: TeamDay? { TeamDay(self, at: presented ?? checked) }
    var shortcut: GameDay.Shortcut? { teamDay?.phase.shortcut ?? gameDay?.shortcut }
    var nextChange: Date? { teamDay?.until ?? gameDay?.next.time }

    /// What the live card's buttons offer at this moment.
    var liveSigns: [GameDay.Shortcut] {
        if isLegacyRoll { return [.roll] }
        return teamDay?.signs ?? gameDay?.signs ?? []
    }

    /// Render all known transitions once so the OS can advance a suspended card.
    var teamStages: [TeamDay] {
        var result = [TeamDay]()
        var stage = teamDay
        while let day = stage, day.until > day.from {
            result.append(day)
            stage = TeamDay(self, at: day.until)
        }
        return result
    }
}
