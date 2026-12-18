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

    let phase: Phase
    let from: Date
    let until: Date
    let headline: String
    let detail: String
    let schedule: String
    let stamp: String?
    let chip: String

    init?(_ state: GameActivity.Trip, at date: Date) {
        guard state.captain == true, state.teamTask != .complete, date < state.visibleUntil else { return nil }
        from = date
        let playing = date >= state.start && date < state.end && state.final != true
        let finished = date >= state.end || state.final == true
        let startLabel = state.practice ? "Practice" : date >= state.start ? "Game" : "Puck drop"
        schedule = playing ? "Scheduled end \(state.time(state.end))" : "\(startLabel) \(state.time(state.start))"
        let fresh = state.checked <= date && date < state.checked.addingTimeInterval(300)
        // The next-game widget can show fresh replies before the opt-in window.
        let roll = date < state.countdown && fresh ? state.roll : state.currentRoll(at: date)
        var next = state.visibleUntil
        var observed = false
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
                let arrivals = "\(roll.arrived) of \(roll.expected) here"
                let coverage = roll.coverage(practice: state.practice, atRink: true)
                let scarce = !state.practice && (roll.short ?? 0) > 0
                if scarce, date >= state.startWindow, let short = roll.short {
                    headline = "\(short) short to start"
                    if short < 100 { compact = "\(short) short" }
                    info = "\(arrivals) · \(coverage)"
                } else {
                    if scarce { next = min(next, state.startWindow) }
                    headline = arrivals
                    info = coverage
                }
                let count = "\(roll.arrived)/\(roll.expected)"
                if compact == nil && count.count <= 6 { compact = count }
            } else {
                headline = "Check arrivals"
            }
        } else {
            phase = .replies
            next = min(next, state.rollCall)
            if let roll {
                observed = true
                let expected = "\(roll.expected) expected"
                let missing = "\(roll.missing) to reply"
                if !state.practice && roll.goalies == 0 {
                    headline = "No goalie confirmed"
                    compact = "No goalie"
                    info = roll.missing > 0 ? "\(expected) · \(missing)" : expected
                } else {
                    let coverage = roll.missing == 0
                        ? roll.coverage(practice: state.practice, atRink: false)
                        : roll.goalies == 1 ? "1 goalie" : "\(roll.goalies) goalies"
                    headline = roll.missing > 0 ? missing : expected
                    if roll.missing > 0 && roll.missing < 100 { compact = missing }
                    if state.practice && roll.goalies == 0 {
                        info = roll.missing > 0 ? expected : ""
                    } else {
                        info = roll.missing > 0 ? "\(expected) · \(coverage)" : coverage
                    }
                }
            } else {
                headline = "Check replies"
            }
        }
        // Every observed value expires on the phone, even if an update is missed.
        until = observed ? min(next, state.checked.addingTimeInterval(300)) : next
        stamp = observed ? "As of \(state.time(state.checked))" : nil
        detail = state.rinkChanged == true && !finished ? "Rink changed" : info
        chip = compact ?? phase.rawValue
    }
}

extension GameActivity.Roll {
    fileprivate func coverage(practice: Bool, atRink: Bool) -> String {
        if goalies == 0 { return practice ? "" : "No goalie confirmed" }
        guard atRink, let here = goaliesHere, goalies > 0 else {
            return goalies == 1 ? "1 goalie expected" : "\(goalies) goalies expected"
        }
        if here == 0 { return goalies == 1 ? "Goalie unmarked" : "Goalies unmarked" }
        return here == 1 ? "1 goalie here" : "\(here) goalies here"
    }
}

extension GameActivity.Trip {
    var rollCall: Date { start.addingTimeInterval(-90 * 60) }
    var startWindow: Date { start.addingTimeInterval(-15 * 60) }

    var teamDay: TeamDay? { TeamDay(self, at: presented ?? checked) }
    var shortcut: GameDay.Shortcut? { teamDay?.phase.shortcut ?? gameDay?.shortcut }
    var nextChange: Date? { teamDay?.until ?? gameDay?.next.time }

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
