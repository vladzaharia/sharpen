import Foundation

/// The Home Screen gets one member's own training in this app. The account-scoped
/// key opens the current selection after unlock. No roster, film or log is copied.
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

    let key: String
    let team: String
    let tier: Tier
    let checked: Date
    let ice: Ice?
    let favorite: Favorite?
    let away: Workout?

    enum Focus: String, Codable, Sendable {
        case automatic, ice, favorite, workout

        // Resolve the user's choice without putting the current workout or
        // favorite on the Lock Screen. The app will look it up after unlock.
        var shortcut: WidgetTarget {
            switch self {
            case .automatic: .training
            case .ice: .plan
            case .favorite: .favorite
            case .workout: .resume
            }
        }

        private func priority(_ team: TrainingBoard) -> Int {
            let active = team.tier == .plus && team.away != nil
            switch self {
            case .automatic:
                if active { return 3 }
                if team.ice != nil { return 2 }
                return team.favorite == nil ? 0 : 1
            case .ice: return team.ice == nil ? 0 : 1
            case .favorite: return team.favorite == nil ? 0 : 1
            case .workout: return active ? 2 : team.tier == .plus ? 1 : 0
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
            if tier == .plus && away != nil { return .resume }
            if ice != nil { return .plan }
            return favorite == nil ? .onIce : .favorite
        case .ice: return ice == nil ? .onIce : .plan
        case .favorite: return favorite == nil ? .onIce : .favorite
        case .workout:
            guard tier == .plus else { return .onIce }
            return away == nil ? .workouts : .resume
        }
    }
}

/// Widgets hand the app an opaque lookup, never a caller-selected path.
enum WidgetTarget: String, Sendable {
    case game, bag, rink, team, roll
    case training, plan, favorite, onIce, workouts, resume

    func link(base: URL?, key: String?) -> URL? {
        guard let base, let key, !key.isEmpty else { return nil }
        return base.appending(queryItems: [
            .init(name: "widget", value: key),
            .init(name: "open", value: rawValue),
        ])
    }
}
