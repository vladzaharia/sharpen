import Foundation
import SwiftUI

/// A stage is the next deadline in the player's plan. Passing a deadline
/// says nothing about the player's location, attendance or the final score.
struct GameDay: Equatable, Sendable {
    enum Target: String, Sendable {
        case pack, leave, arrive, dress, start, end, headHome, home

        var symbol: String {
            switch self {
            case .pack: "bag.fill"
            case .leave: "car.fill"
            case .arrive: "mappin.and.ellipse"
            case .dress: "tshirt.fill"
            case .start: "figure.hockey"
            case .end: "flag.checkered"
            case .headHome: "car.fill"
            case .home: "house.fill"
            }
        }

        func label(practice: Bool, short: Bool = false) -> String {
            switch self {
            case .pack: short ? "Pack" : "Pack at"
            case .leave: short ? "Leave" : "Leave by"
            case .arrive: short ? "Arrive" : "Arrive by"
            case .dress: short ? "Dressed" : "Dressed by"
            case .start: practice ? "Practice" : "Puck drop"
            case .end: "Scheduled end"
            case .headHome: "Head home"
            case .home: "Home around"
            }
        }
    }

    struct Step: Equatable, Sendable {
        let target: Target
        let time: Date
    }

    enum Shortcut: String, Sendable {
        case bag, directions, rink, skates, game, team, roll, wrap

        var label: String {
            switch self {
            case .bag: "Pack my bag"
            case .directions: "Directions"
            case .game: "Open game"
            case .rink: "Rink details"
            case .skates: "Skate log"
            case .team: "Team"
            case .roll: "Roll call"
            case .wrap: "Wrap-up"
            }
        }
    }

    // Apple’s timer truncates partial units. Extend only the display
    // interval to round up through the final minute. The trip itself
    // advances at the original deadline, including while suspended.
    @available(iOS 18.0, *)
    static func minuteTimer(_ interval: ClosedRange<Date>) -> SystemFormatStyle.Timer {
        let end = Date(timeIntervalSinceReferenceDate: (interval.upperBound.timeIntervalSinceReferenceDate + 60).nextDown)
        return .init(
            countingDownIn: interval.lowerBound..<end, showsHours: false,
            maxFieldCount: 1, maxPrecision: .seconds(60))
    }

    let next: Step
    let related: [Step]
    let shortcut: Shortcut
    let rinkChanged: Bool
    /// The card's round buttons, left to right.
    var signs: [Shortcut] {
        switch next.target {
        // The new rink's page is safe to offer. Directions would have to know it.
        case _ where rinkChanged && next.target != .end: [.rink, .game]
        case _ where shortcut == .game: [.game]
        case .leave where shortcut == .directions: [.bag, .directions]
        case .arrive where shortcut == .directions: [.rink, .directions]
        case .dress, .start: [shortcut, .game]
        case .end: [.game]
        default: [shortcut]
        }
    }
    let counter: ClosedRange<Date>

    static func remaining(_ state: GameActivity.Trip, at date: Date) -> ArraySlice<Step> {
        guard state.captain != true, date < state.visibleUntil else { return [] }

        // Walking backwards keeps the later action when two times tie.
        // A zero-minute drive or a missing prep time never adds a stage.
        let start = Step(target: .start, time: state.start)
        let end = Step(target: .end, time: state.end)
        var steps = [start, end]
        if let back = state.back, back > state.end {
            if let headHome = state.headHome, state.end < headHome, headHome < back {
                steps.append(Step(target: .headHome, time: headHome))
            }
            steps.append(Step(target: .home, time: back))
        }
        let prep: [(Target, Date?)] = [
            (.dress, state.dress), (.arrive, state.arrive), (.leave, state.leave), (.pack, state.pack),
        ]
        for (target, time) in prep {
            if let time, time < steps[0].time {
                steps.insert(Step(target: target, time: time), at: 0)
            }
        }
        // An early final starts wrap-up without moving the planned journey home.
        return steps.drop(while: {
            $0.time <= date || (state.final == true && $0.target != .headHome && $0.target != .home)
        })
    }

    init?(_ state: GameActivity.Trip, at date: Date) {
        let future = Self.remaining(state, at: date)
        guard let first = future.first else { return nil }
        let start = Step(target: .start, time: state.start)
        let end = Step(target: .end, time: state.end)
        next = first
        counter = date...first.time
        switch first.target {
        case .pack:
            related = future.filter { $0.target == .leave || $0.target == .start }
        case .dress:
            related = [start]
        case .start:
            related = [end]
        case .home:
            related = state.driveMinutes == nil ? [end] : []
        default:
            related = Array(future.dropFirst().prefix(2))
        }
        rinkChanged = state.rinkChanged == true
        if rinkChanged {
            shortcut = .game
            return
        }
        switch first.target {
        case .pack:
            shortcut = .bag
        case .leave:
            shortcut = state.directions ? .directions : .bag
        case .arrive:
            shortcut = state.directions ? .directions : .rink
        case .dress, .start, .end:
            shortcut = .rink
        case .headHome, .home:
            shortcut = state.hasSkates == true ? .skates : .game
        }
    }
}

extension GameActivity.Trip {
    var rollExpiry: Date { min(checked.addingTimeInterval(300), captain == true ? start : end) }

    func currentRoll(at date: Date) -> GameActivity.Roll? {
        guard final != true, roll?.active == true, date >= checked, date < rollExpiry else { return nil }
        return roll
    }

    var tripEnd: Date {
        if captain == true { return teamTask == .complete ? checked : end.addingTimeInterval(3600) }
        return max(end, back ?? end)
    }

    var isLegacyRoll: Bool { roll != nil && captain != true }

    /// Keep a pending start away from the departure and duty alerts.
    var countdown: Date {
        let before = start.addingTimeInterval(-3 * 3600)
        if captain == true { return before }
        let prep = (pack ?? leave ?? start).addingTimeInterval(-15 * 60)
        return max(min(before, prep), start.addingTimeInterval(-7 * 3600))
    }

    var gameDay: GameDay? { GameDay(self, at: presented ?? checked) }

    var visibleUntil: Date { min(validUntil ?? tripEnd, tripEnd) }

    /// A Live Activity can be archived while the app is suspended. All of
    /// these dates are known up front, including the final privacy cutoff.
    var stages: [GameDay] {
        var result = [GameDay]()
        var next = gameDay
        while let day = next {
            result.append(day)
            next = GameDay(self, at: day.next.time)
        }
        return result
    }

    var driveMinutes: Int? {
        guard let back, let headHome, headHome >= end else { return nil }
        let minutes = Int(back.timeIntervalSince(headHome) / 60)
        return minutes > 0 ? minutes : nil
    }

    var warmupMinutes: Int? {
        guard let dress else { return nil }
        let minutes = Int(start.timeIntervalSince(dress) / 60)
        return minutes > 0 ? minutes : nil
    }
}
