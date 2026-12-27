import Foundation

// The phone retains the log recipe. Only the coaching cues and timing cross
// WatchConnectivity. A watch never receives a credential, roster or clip.
enum TrainingProblem: Error { case invalid, full, unavailable }

struct WatchOffer: Codable, Equatable, Sendable {
    struct Card: Codable, Equatable, Sendable {
        struct Map: Codable, Equatable, Sendable {
            struct Route: Codable, Equatable, Sendable {
                enum Role: String, Codable { case lead, partner, goalie, opponent, puck }
                var points: [[Double]]
                var read: [Double]?
                var exit: Int?
                var label: String
                var role: Role
            }
            var crop: [Double]
            var cones: [[Double]]?
            var routes: [Route]
            var beats: [String]?

            var valid: Bool {
                func points(_ values: [[Double]]) -> Bool {
                    values.allSatisfy { $0.count == 2 && $0.allSatisfy { (-100...300).contains($0) } }
                }
                return crop.count == 4 && crop.allSatisfy { (-100...300).contains($0) }
                    && crop[2] > 1 && crop[3] > 1 && (cones?.count ?? 0) <= 30 && points(cones ?? [])
                    && (beats.map { $0.count == 3 && $0.allSatisfy { $0.trainingText(280) } } ?? true)
                    && (1...12).contains(routes.count)
                    && routes.allSatisfy {
                        (1...128).contains($0.points.count) && points($0.points)
                            && ($0.read.map { points([$0]) } ?? (beats == nil))
                            && ($0.exit.map { $0 == 1 || $0 == 2 } ?? true)
                            && $0.label.count <= 3 && $0.label.utf8.allSatisfy { (48...57).contains($0) || (65...90).contains($0) || $0 == 112 }
                    }
            }
        }
        var title: String
        var setup: String
        var cue: String
        var steps: [String]
        /// Where the steps after the setup begin, then where the finish does.
        var starts: [Int]?
        var map: Map?
        var eachSide: Bool?

        var valid: Bool {
            title.trainingText(96) && setup.trainingText(128) && cue.trainingText(280)
                && (1...18).contains(steps.count) && steps.allSatisfy { $0.trainingText(400) }
                && map?.valid != false
                && (starts.map { $0.count <= 2 && $0 == Set($0).sorted() && $0.allSatisfy(steps.indices.contains) && $0.first != 0 } ?? true)
        }

        /// The steps under their heads, or all of them in one part.
        var parts: [[String]] {
            let cuts = [0] + (starts ?? []) + [steps.count]
            return zip(cuts, cuts.dropFirst()).map { Array(steps[$0..<$1]) }
        }
    }

    struct Interval: Codable, Equatable, Sendable {
        var card: Int
        var target: String
        var seconds: Int
        var rest: Int
    }

    let title: String
    var cards: [Card]
    var intervals: [Interval]
    var recipe: TrainingRecipe
    var unit: WristSet.Unit?

    func validate() throws {
        guard title.trainingText(96), (1...25).contains(cards.count), cards.allSatisfy(\.valid),
            (1...144).contains(intervals.count),
            intervals.allSatisfy({
                cards.indices.contains($0.card) && $0.target.trainingText(280)
                    && (0...7200).contains($0.seconds) && (0...600).contains($0.rest)
            }),
            try JSONEncoder().encode(self).count < 56_000
        else { throw TrainingProblem.invalid }
        switch recipe.kind {
        case .hockey:
            guard unit == nil, recipe.lines == nil, recipe.name == nil, recipe.saved == nil, recipe.goalie != nil, let drills = recipe.drills, let counts = recipe.counts,
                drills.count == cards.count, counts.count == cards.count,
                drills.allSatisfy({ (0...999).contains($0) }), counts.allSatisfy({ (1...3).contains($0) }),
                intervals.map(\.card) == Array(cards.indices),
                intervals.allSatisfy({ $0.seconds > 0 && $0.rest == 0 })
            else { throw TrainingProblem.invalid }
        case .strength:
            guard recipe.drills == nil, recipe.counts == nil, recipe.goalie == nil,
                recipe.name.map({ $0 == title && $0.utf16.count <= 56 }) != false,
                recipe.saved.map({ UUID(uuidString: $0) != nil && recipe.name == nil }) != false,
                let lines = recipe.lines, lines.count == cards.count, lines.count <= 12,
                lines.allSatisfy(\.valid), Set(lines.map(\.id)).count == lines.count,
                cards.allSatisfy({ $0.map == nil }),
                lines.indices.allSatisfy({ n in
                    intervals.filter { $0.card == n }.count == lines[n].sets.count
                })
            else { throw TrainingProblem.invalid }
        }
    }
}

extension String {
    fileprivate func trainingText(_ count: Int) -> Bool {
        !isEmpty && self.count <= count && rangeOfCharacter(from: .controlCharacters) == nil
    }
}

struct TrainingRecipe: Codable, Equatable, Sendable {
    enum Kind: String, Codable { case hockey, strength }
    struct Line: Codable, Equatable, Sendable {
        struct SetTarget: Codable, Equatable, Sendable {
            var value: Int
            var grams: Int?
            var kind: String?
        }
        var id: String
        var sets: [SetTarget]
        var pair: Bool?
        var rest: Int
        var valid: Bool {
            id.trainingText(48) && (0...600).contains(rest) && (1...12).contains(sets.count)
                && sets.allSatisfy {
                    (1...3600).contains($0.value) && (0...1_000_000).contains($0.grams ?? 0)
                        && ["Working", "Drop", "Warm-up"].contains($0.kind ?? "Working")
                }
        }
    }
    var kind: Kind
    var counts: [Int]?
    var drills: [Int]?
    var goalie: Bool?
    var lines: [Line]?
    var name: String?
    var saved: String?
}

/// The order is the actual lifting order. A superset alternates cards, so
/// the ordinal on each exercise is distinct from the position in the workout.
struct WristSet: Codable, Equatable, Sendable {
    enum Unit: String, Codable {
        case kg, lb
        var scale: Double { self == .kg ? 1000 : 453.59237 }
    }
    let ordinal: Int
    let value: Int
    let grams: Int
    let unit: Unit
    let timed: Bool

    var weight: Double { (Double(grams) * 100 / unit.scale).rounded() / 100 }

    func load(_ displayed: Double) -> Int {
        // Editing reps alone must preserve every gram across unit conversions.
        displayed == weight ? grams : Int(min(1_000_000, max(0, (displayed * unit.scale).rounded())))
    }

    func accepts(_ repsOrSeconds: Int, _ load: Int) -> Bool {
        (1...(timed ? 3600 : 999)).contains(repsOrSeconds) && (0...1_000_000).contains(load)
    }
}

struct WristPlan: Codable, Equatable, Sendable {
    let id: String
    let issued: Int
    let expires: Int
    let title: String
    let kind: TrainingRecipe.Kind
    let cards: [WatchOffer.Card]
    let intervals: [WatchOffer.Interval]
    let sets: [WristSet]?

    init(_ offer: WatchOffer, now: Int, expires: Int, id: String = UUID().uuidString.lowercased()) throws {
        try offer.validate()
        guard expires > now else { throw TrainingProblem.invalid }
        self.id = id
        issued = now
        self.expires = min(expires, now + 12 * 3600)
        title = offer.title
        kind = offer.recipe.kind
        cards = offer.cards
        intervals = offer.intervals
        if let unit = offer.unit, let lines = offer.recipe.lines {
            var counts = Array(repeating: 0, count: lines.count)
            sets = try offer.intervals.map { item in
                let n = counts[item.card]
                counts[item.card] += 1
                let set = lines[item.card].sets[n]
                let target = WristSet(ordinal: n, value: set.value, grams: set.grams ?? 0,
                                      unit: unit, timed: item.seconds > 0)
                guard target.accepts(target.value, target.grams),
                      !target.timed || item.seconds == target.value * (offer.cards[item.card].eachSide == true ? 2 : 1)
                else { throw TrainingProblem.invalid }
                return target
            }
        } else {
            sets = nil
        }
        guard try JSONEncoder().encode(self).count < 56_000 else { throw TrainingProblem.invalid }
    }
    var playable: Bool {
        UUID(uuidString: id) != nil && !intervals.isEmpty && intervals.count <= 144
            && (sets == nil || sets?.count == intervals.count)
            && cards.allSatisfy(\.valid) && intervals.allSatisfy { cards.indices.contains($0.card) }
    }
}

// Unix seconds, including the exact intervals for which the athlete paused.
struct WristReceipt: Codable, Sendable, Equatable {
    var id: String
    var started: Int
    var at: Int
    var pauses: [[Int]]
    var done: Int
    // Only changed intervals travel back. A compact triple keeps eight
    // offline finishes within one WatchConnectivity application context.
    var edits: [[Int]]?

    func matches(_ plan: WristPlan, now: Int) -> Bool {
        guard id == plan.id, (1...plan.intervals.count).contains(done),
            started >= plan.issued - 300, started < plan.expires, at <= plan.expires,
            at > started, at <= now + 300, at >= now - 3 * 86400, pauses.count <= 200
        else { return false }
        var last = -1
        for row in edits ?? [] {
            guard plan.kind == .strength, let sets = plan.sets, row.count == 3,
                  row[0] > last, row[0] < done, sets.indices.contains(row[0]),
                  sets[row[0]].accepts(row[1], row[2]) else { return false }
            last = row[0]
        }
        var cursor = started
        var work = at - started
        for pair in pauses {
            guard pair.count == 2, pair[0] >= cursor, pair[1] > pair[0], pair[1] <= at else { return false }
            cursor = pair[1]
            work -= pair[1] - pair[0]
        }
        return work > 0
    }
}

// Each side publishes its complete outstanding state. Replacing a context
// while offline can't lose a finish, and replaying a context is harmless.
struct WristDelivery: Codable, Sendable {
    let epoch: String
    let revision: Int
    let plan: WristPlan?
    let acknowledged: [String]
}

struct WristReport: Codable, Equatable, Sendable {
    let epoch: String
    let pending: [WristReceipt]
    let revision: Int
    let retained: [String]
}

struct TrainingFile: Sendable {
    let url: URL

    init(_ name: String, in root: URL = URL.applicationSupportDirectory) {
        url = root.appending(path: name)
    }

    func load<T: Decodable>(_ type: T.Type) -> T? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    func save<T: Encodable>(_ value: T) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(value).write(to: url, options: [.atomic, .completeFileProtection])
        var resource = URLResourceValues()
        resource.isExcludedFromBackup = true
        var file = url
        try file.setResourceValues(resource)
    }

    func clear() {
        try? FileManager.default.removeItem(at: url)
    }
}

extension Date {
    var trainingSecond: Int { Int(timeIntervalSince1970) }
}
