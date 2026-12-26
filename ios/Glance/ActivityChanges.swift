import Foundation

extension GameActivity {
    // Updates from the club contain no account, location, route or player.
    // Use integer Unix seconds to avoid platform-specific Date encodings.
    struct Change: Codable, Hashable, Sendable {
        let checked: Int64
        let start: Int64
        let end: Int64
        let zone: String
        let practice: Bool
        let final: Bool
        let rinkChanged: Bool
        var dressMinutes: Int?
        var roll: Roll?
        var teamTask: TeamTask?
        var hasLineup: Bool?
        var facts: Facts?
    }

    struct ContentState: Codable, Hashable, Sendable {
        var local: Trip?
        var change: Change?
    }

    /// Keep every route and personal buffer on the device. A moved puck
    /// drop moves prep by the same amount, unless the team changed its
    /// dressed-by time. The trip home follows the *end*, independently.
    func resolve(_ state: ContentState) -> Trip {
        if let local = state.local { return local }
        guard let change = state.change, change.start < change.end,
            change.checked >= Int64(original.checked.timeIntervalSince1970),
            TimeZone(identifier: change.zone) != nil
        else {
            var closed = original
            closed.validUntil = original.checked
            closed.roll = nil
            return closed
        }
        let checked = Date(timeIntervalSince1970: TimeInterval(change.checked))
        let start = Date(timeIntervalSince1970: TimeInterval(change.start))
        let end = Date(timeIntervalSince1970: TimeInterval(change.end))
        var trip = Trip(
            game: original.game, directions: original.captain != true && !change.rinkChanged && original.directions,
            checked: checked, start: start, end: end, zone: change.zone, practice: change.practice)
        trip.validUntil = original.validUntil
        trip.presented = checked
        trip.hasSkates = original.hasSkates
        trip.captain = original.captain
        trip.final = change.final
        let puckShift = start.timeIntervalSince(original.start)
        let dress =
            change.dressMinutes.map { start.addingTimeInterval(-TimeInterval($0) * 60) }
            ?? original.dress?.addingTimeInterval(puckShift)
        if original.captain == true {
            trip.dress = dress
            trip.teamTask = change.teamTask
            trip.hasLineup = change.hasLineup
            if !change.final, checked < start, change.teamTask == nil {
                trip.roll = change.roll
            }
            // Only the presence of a published lineup reaches the Lock Screen.
            trip.rinkChanged = change.rinkChanged
            trip.facts = original.facts
            if change.rinkChanged { trip.facts?.newRink = change.facts?.rink }
            return trip
        }
        // The club's facts are the whole truth when it sends them. The rink, the
        // skates and the next game stay as the phone filled them.
        var facts = original.facts
        if let pushed = change.facts {
            facts = facts ?? Facts()
            facts?.opponent = pushed.opponent
            facts?.jersey = pushed.jersey
            // A push carries numbered rooms only, so a room known by name stays.
            let named = original.facts?.room.flatMap { $0.hasPrefix("Locker room") ? nil : $0 }
            facts?.room = pushed.room ?? (change.rinkChanged ? nil : named)
            facts?.beer = pushed.beer
            facts?.result = pushed.result
        }
        if change.rinkChanged {
            if change.facts == nil { facts?.room = nil }
            facts?.newRink = change.facts?.rink
        }
        trip.facts = facts
        // A drive to a different rink requires a new estimate from the player.
        guard !change.rinkChanged else {
            trip.rinkChanged = true
            return trip
        }
        let prepShift = (dress ?? start).timeIntervalSince(original.dress ?? original.start)
        let returnShift = end.timeIntervalSince(original.end)
        trip.pack = original.pack?.addingTimeInterval(prepShift)
        trip.leave = original.leave?.addingTimeInterval(prepShift)
        trip.arrive = original.arrive?.addingTimeInterval(prepShift)
        trip.dress = dress
        trip.headHome = original.headHome?.addingTimeInterval(returnShift)
        trip.back = original.back?.addingTimeInterval(returnShift)
        return trip
    }
}

extension GameActivity.Trip {
    /// Attributes are immutable. Replace the activity if a new personal plan
    /// can no longer be reconstructed from its original dates on a remote update.
    func needsNewBaseline(since original: Self) -> Bool {
        let move = start.timeIntervalSince(original.start)
        let home = end.timeIntervalSince(original.end)
        return original.game != game || original.directions != directions
            || original.captain != captain || original.hasSkates != hasSkates
            || original.pack?.addingTimeInterval(move) != pack
            || original.leave?.addingTimeInterval(move) != leave
            || original.arrive?.addingTimeInterval(move) != arrive
            || original.dress?.addingTimeInterval(move) != dress
            || original.headHome?.addingTimeInterval(home) != headHome
            || original.back?.addingTimeInterval(home) != back
    }
}
