import ActivityKit
import Foundation
import Security

/// The Lock Screen gets dates, aggregate counts and a player's own few facts
/// about their game. It never gets a person's name.
struct GameActivity: ActivityAttributes, Sendable {
    struct Roll: Codable, Hashable, Sendable {
        let expected: Int
        let arrived: Int
        let missing: Int
        let goalies: Int
        let active: Bool
        let short: Int?
        var goaliesHere: Int?
    }

    /// What the card says beside the time. Every field is optional, so an older
    /// app or server is read as saying nothing.
    struct Facts: Codable, Hashable, Sendable {
        var opponent: String?
        var rink: String?
        /// Filled from a push once the rink has moved; `rink` then stays where the night began.
        var newRink: String?
        var jersey: String?
        var room: String?
        var beer: Bool?
        var result: String?
        var skates: Int?
        var nextOpponent: String?
        var next: Date?
    }

    struct Trip: Codable, Hashable, Sendable {
        let game: URL
        let directions: Bool
        let checked: Date
        let start: Date
        let end: Date
        let zone: String
        let practice: Bool
        var pack: Date?
        var leave: Date?
        var arrive: Date?
        var dress: Date?
        var headHome: Date?
        var back: Date?
        var presented: Date?
        var validUntil: Date?
        var hasSkates: Bool?
        var captain: Bool?
        var teamTask: TeamTask?
        var hasLineup: Bool?
        var final: Bool?
        var rinkChanged: Bool?
        var roll: Roll?
        var facts: Facts?

        var destination: URL {
            if captain == true {
                return game.appending(queryItems: [.init(name: "tab", value: "game")])
            }
            if roll?.active == true {
                return game.appending(queryItems: [.init(name: "tab", value: "roll")])
            }
            return game
        }

        var stale: Date {
            roll != nil && captain != true ? rollExpiry : visibleUntil
        }

        var timeZone: TimeZone { TimeZone(identifier: zone) ?? .gmt }
        var title: String { practice ? "Practice" : "Puck drop" }

        func time(_ date: Date, day: Bool = false) -> String {
            date.formatted(
                Date.FormatStyle(date: day ? .abbreviated : .omitted, time: .shortened, timeZone: timeZone))
        }
    }

    let key: String
    let original: Trip
}

/// Shortcuts return the original value to automations. Spoken feedback, the
/// offline card and Home Screen widgets all use the same readable wording.
struct HockeyJersey: Equatable, Sendable {
    enum Tone: Sendable { case light, dark }

    let tone: Tone?
    let value: String
    let label: String

    init?(_ raw: String?) {
        guard let raw else { return nil }
        let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return nil }
        value = raw
        switch name.lowercased() {
        case "dark":
            tone = .dark
            label = "Dark jersey"
        case "light":
            tone = .light
            label = "Light jersey"
        default:
            tone = nil
            label = name
        }
    }
}

struct GlanceGame: Codable, Hashable, Sendable {
    let key: String
    let state: GameActivity.Trip
    let teamID: String?
    let team: String?
    var jersey: String?
    var duties: Int = 0
    var dutyNames: [String]?
    var opponent: String?
    var rink: String?

    /// Only Home Screen entries carry team and kit details. Lock Screen
    /// entries can show phase times and aggregate Roll call counts.
    var lockScreen: Self {
        Self(key: key, state: state, teamID: nil, team: nil)
    }
}

struct GlanceCard: Codable, Sendable {
    let expires: Date
    let games: [GlanceGame]
    var subAvailableUntil: Date?
    var followed: GlanceGame?
    var linkBase: URL?
    var training: [TrainingBoard]?

    func next(team: String?, at date: Date, accessory: Bool = false) -> GlanceGame? {
        guard date < expires else { return nil }
        if accessory, let followed, team == nil || followed.teamID == team,
            date >= followed.state.countdown, date < followed.state.tripEnd
        {
            return followed.lockScreen
        }
        return games.first { $0.state.end > date && (team == nil || $0.teamID == team) }
    }

    func schedule(team: String?, at now: Date) -> [GlanceGame] {
        guard now < expires else { return [] }
        return Array(games.lazy.filter {
            $0.state.end > now && $0.state.final != true && (team == nil || $0.teamID == team)
        }.prefix(8))
    }

    func timeline(team: String?, now: Date, kind: HockeyWidgetKind = .next) -> [Date] {
        guard now < expires else { return [now] }
        var transitions = Set([now, expires])
        // The day's drill and the word "Today" change at midnight.
        func midnights(_ zone: TimeZone) {
            var calendar = Calendar.current
            calendar.timeZone = zone
            var day = now
            while let next = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: day)), next < expires {
                transitions.insert(next)
                day = next
            }
        }
        if kind == .training {
            midnights(.current)
            return transitions.sorted()
        }
        if kind == .schedule {
            midnights(games.first?.state.timeZone ?? .current)
            for game in games where team == nil || game.teamID == team {
                if game.state.end > now && game.state.end < expires { transitions.insert(game.state.end) }
            }
            return transitions.sorted()
        }
        var candidates = games
        if let followed, followed.state.tripEnd > now { candidates.append(followed) }
        for game in candidates where team == nil || game.teamID == team {
            let state = game.state
            if state.captain == true {
                let dates = [state.countdown, state.rollCall, state.startWindow, state.start, state.end,
                             state.checked.addingTimeInterval(300), state.tripEnd]
                for date in dates where date > now && date < expires { transitions.insert(date) }
                continue
            }
            let review: Date? = state.roll == nil ? nil : state.start.addingTimeInterval(-3600)
            var moments: [Date?] = [
                review, state.roll.map { _ in state.rollExpiry }, state.pack, state.leave, state.arrive,
                state.dress, state.start, state.end,
            ]
            moments.append(state.countdown)
            if followed?.key == game.key { moments += [state.headHome, state.back] }
            for instant in moments.compactMap({ $0 }) where instant > now && instant < expires {
                transitions.insert(instant)
            }
        }
        return transitions.sorted()
    }
}

/// A separate, device-only access group per product. Neither extension can
/// access the other product or the app's browser, account or offline cache.
enum GlanceStore {
    private static var item: [String: Any]? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "SharpenGlanceGroup") as? String,
            !group.isEmpty
        else { return nil }
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "NextGame",
            kSecAttrAccount as String: "Current",
            kSecAttrSynchronizable as String: false,
            kSecAttrAccessGroup as String: group,
        ]
    }

    static func read(at date: Date = Date()) -> GlanceCard? {
        guard var query = item else { return nil }
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
            let data = result as? Data,
            let card = try? PropertyListDecoder().decode(GlanceCard.self, from: data),
            card.expires > date
        else { return nil }
        return card
    }

    #if !WIDGETS
        static func replace(with card: GlanceCard?) {
            guard let query = item else { return }
            guard let card, let data = try? PropertyListEncoder().encode(card) else {
                SecItemDelete(query as CFDictionary)
                return
            }
            let values: [String: Any] = [
                kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
                kSecValueData as String: data,
            ]
            if SecItemUpdate(query as CFDictionary, values as CFDictionary) == errSecItemNotFound {
                SecItemAdd(query.merging(values) { _, value in value } as CFDictionary, nil)
            }
        }
    #endif
}
