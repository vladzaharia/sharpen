import Foundation

/// The account-scoped key resolves the current selection after unlock.
/// Rally's Codable models omit workouts, including on reads of older cards.
struct TrainingBoard: Codable, Equatable, Sendable {
    enum Tier: String, Codable, Sendable {
        case training, hone, plus
    }

    struct Ice: Codable, Equatable, Sendable {
        let minutes: Int
        let people: Int
        let goalie: Bool
        let drills: [String]
        var durations: [Int]?
        var pace: String?

        var group: String {
            let skaters = people - (goalie ? 1 : 0)
            let players = skaters == 1 ? "1 skater" : "\(skaters) skaters"
            guard goalie else { return players }
            return skaters == 0 ? "1 goalie" : "1 goalie + \(players)"
        }
    }

    struct Favorite: Codable, Equatable, Sendable {
        let drill: Int
        let title: String
        let minutes: Int
    }

    #if STRIDE
        struct Workout: Codable, Equatable, Sendable {
            let title: String
            let move: String
            let reps: String
            let set: Int
            let sets: Int
            let done: Int
            let total: Int
            var equipment: String?
            var next: String?

            /// Keep the unit with its qualifier. A custom instruction that does
            /// not follow the catalog format is displayed as one complete phrase.
            var dose: (value: String, qualifier: String)? {
                let words = reps.split(separator: " ", maxSplits: 1)
                guard words.count == 2, Int(words[0]) != nil, words[1].count <= 21 else { return nil }
                return (String(words[0]), String(words[1]))
            }

            var progress: String { "Set \(set) of \(sets)" }
            var completed: String { "\(done) of \(total) sets done" }
        }
    #endif

    let key: String
    let team: String
    let tier: Tier
    let checked: Date
    let ice: Ice?
    let favorite: Favorite?
    #if STRIDE
        var away: Workout?
        var hasWorkout: Bool { tier == .plus && away != nil }
    #else
        var hasWorkout: Bool { false }
    #endif

    enum Focus: String, Codable, Sendable {
        case automatic, ice, favorite
        #if STRIDE
            case workout
        #endif

        // Resolve the user's choice without putting the current workout or
        // favorite on the Lock Screen. The app will look it up after unlock.
        var shortcut: WidgetTarget {
            switch self {
            case .automatic: .training
            case .ice: .plan
            case .favorite: .favorite
            #if STRIDE
                case .workout: .resume
            #endif
            }
        }

        private func priority(_ team: TrainingBoard) -> Int {
            switch self {
            case .automatic:
                if team.hasWorkout { return 3 }
                if team.ice != nil { return 2 }
                return team.favorite == nil ? 0 : 1
            case .ice: return team.ice == nil ? 0 : 1
            case .favorite: return team.favorite == nil ? 0 : 1
            #if STRIDE
                case .workout: return team.hasWorkout ? 2 : team.tier == .plus ? 1 : 0
            #endif
            }
        }

        func select(_ teams: [TrainingBoard], team: String?) -> TrainingBoard? {
            if let team { return teams.first { $0.key == team } }
            return teams.max { priority($0) < priority($1) }
        }
    }

    /// A specific widget stays on its own activity even if the other one changes.
    func target(for focus: Focus) -> WidgetTarget {
        switch focus {
        case .automatic:
            #if STRIDE
                if hasWorkout { return .resume }
            #endif
            if ice != nil { return .plan }
            return favorite == nil ? .onIce : .favorite
        case .ice: return ice == nil ? .onIce : .plan
        case .favorite: return favorite == nil ? .onIce : .favorite
        #if STRIDE
            case .workout:
                guard tier == .plus else { return .onIce }
                return away == nil ? .workouts : .resume
        #endif
        }
    }
}

/// Widgets hand the app an opaque lookup, never a caller-selected path.
enum WidgetTarget: String, Sendable {
    case game, bag, rink, team, roll
    case training, plan, favorite, onIce
    #if STRIDE
        case workouts, resume
    #endif

    func link(base: URL?, key: String?) -> URL? {
        guard let base, let key, !key.isEmpty else { return nil }
        return base.appending(queryItems: [
            .init(name: "widget", value: key),
            .init(name: "open", value: rawValue),
        ])
    }
}
