import CryptoKit
import Foundation

enum DeviceFailure: String, Error, Codable {
    case denied, unsupported, cancelled, failed, stale, unavailable, managed
}

struct DeviceRequest: Decodable {
    let v: Int
    let id: String
    let action: String
    var scope: String?
    var snapshot: PhoneSchedule?
    var plan: String?
    var icon: String?
    var enabled: Bool?
    var signedOut: Bool?
    var revoked: Bool?
    var otherPerson: Bool?
    var ranges: [ConflictWindow]?
    var kind: Feel?
    #if STRIDE
        var time: Int64?
        var workout: HealthWorkout?
        var training: TrainingRequest?
    #endif

    var clearsConflicts: Bool { action == "conflicts" && enabled == false && ranges?.isEmpty == true }

    static func decode(_ body: Any) throws -> Self {
        guard let text = body as? String, text.utf8.count <= 1_048_576 else { throw DeviceFailure.failed }
        let request = try JSONDecoder().decode(Self.self, from: Data(text.utf8))
        guard request.v == 1, request.id.isToken(max: 64), request.action.isToken(max: 24) else {
            throw DeviceFailure.unsupported
        }
        #if STRIDE
            if request.action == "training" {
                guard let payload = request.training, request.scope?.opaqueID == true,
                    let command = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
                    command.count == 5
                else { throw DeviceFailure.failed }
                try payload.validate()
            } else if request.training != nil { throw DeviceFailure.failed }
            if request.action == "workout" {
                guard let workout = request.workout, request.scope?.opaqueID == true,
                    let command = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
                    command.count == 5, let payload = command["workout"] as? [String: Any], payload.count == 5
                else { throw DeviceFailure.failed }
                try workout.validate(now: Date().milliseconds)
            } else if request.workout != nil {
                throw DeviceFailure.failed
            }
        #else
            if ["training", "workout", "drive", "wake"].contains(request.action) {
                throw DeviceFailure.unsupported
            }
        #endif
        if let icon = request.icon {
            guard request.action == "icon", icon.isToken(max: 32) else { throw DeviceFailure.failed }
        }
        guard (request.action == "feel") == (request.kind != nil) else { throw DeviceFailure.failed }
        if request.action == "sync" {
            guard let snapshot = request.snapshot else { throw DeviceFailure.failed }
            try snapshot.validate()
        } else if request.snapshot != nil {
            throw DeviceFailure.failed
        }
        return request
    }
}

struct DeviceReply: Encodable {
    let v = 1
    let id: String
    var ok = true
    var accepted: Bool?
    var error: DeviceFailure?
    var calendar: Bool?
    var alerts: Bool?
    var reminders: Bool?
    var background: Bool?
    var search: Bool?
    var busy: [String]?
    var following: String?
    var features: [String]?
    #if STRIDE
        var alarms: [WakeTime]?
        var driveMinutes: Int?
        var estimatedAt: Int64?
        var result: TrainingResult?
    #endif

    mutating func record(_ issue: Error) {
        if error == nil { error = issue as? DeviceFailure ?? .failed }
        ok = false
    }

    // Called only for a current, successfully persisted card. A failure in an
    // optional system service must not strand the page on its previous snapshot.
    mutating func report(_ settings: PhoneSettings, for request: DeviceRequest) {
        if request.action == "sync", request.snapshot != nil { accepted = true }
        calendar = settings.calendar?.active == true
        alerts = settings.alerts
        search = settings.search == true
        background = settings.background == true
        #if STRIDE
            reminders = settings.reminders?.active == true
            alarms = (settings.alarms ?? [:]).map {
                WakeTime(plan: $0.key, time: $0.value.time, reminder: $0.value.reminder)
            }.sorted { $0.time < $1.time }
        #endif
    }

    func encoded() throws -> String {
        String(decoding: try JSONEncoder().encode(self), as: UTF8.self)
    }
}

extension String {
    func isToken(max: Int = 100) -> Bool {
        (1...max).contains(utf8.count)
            && utf8.allSatisfy {
                (65...90).contains($0) || (97...122).contains($0) || (48...57).contains($0)
                    || $0 == 45 || $0 == 95
            }
    }

    var opaqueID: Bool {
        utf8.count == 32 && utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    func isPlainText(_ limit: Int) -> Bool {
        utf16.count <= limit && !unicodeScalars.contains { CharacterSet.controlCharacters.contains($0) }
    }
}

extension Int64 {
    var date: Date { Date(timeIntervalSince1970: Double(self) / 1000) }
}

extension Date {
    var milliseconds: Int64 { Int64((timeIntervalSince1970 * 1000).rounded()) }
}

struct ConflictWindow: Decodable, Sendable {
    let id: String
    let start: Int64
    let end: Int64
    var related: [String]?

    func valid(for schedule: PhoneSchedule) -> Bool {
        id.isToken() && (related ?? []).count <= 16 && related?.allSatisfy({ $0.isToken() }) != false
            && start >= schedule.from - 86_400_000 && end <= schedule.to + 86_400_000
            && start < end && end - start <= 2 * 86_400_000
    }
}

enum PlanKind: String, Codable, Sendable {
    case game, practice, event, ice, sharpening, busy

    var genericTitle: String {
        switch self {
        case .game: "Hockey game"
        case .practice: "Hockey practice"
        case .event: "Hockey"
        case .ice: "Public ice"
        case .sharpening: "Sharpening"
        case .busy: "Busy"
        }
    }
}

struct PhonePlan: Codable, Sendable {
    struct Roll: Codable, Sendable {
        let expected: Int
        let arrived: Int
        let goalies: Int
        let missing: Int
        let active: Bool
        var short: Int?
        var goaliesHere: Int?
    }

    let id: String
    let kind: PlanKind
    var title: String
    var place: String
    var start: Int64
    var end: Int64
    let zone: String
    let path: String
    var confirmed: Bool
    var include: Bool
    var cancelled: Bool
    var team: String?
    var teamId: String?
    var opponent: String?
    // Rally decodes only the team deadline, even from older offline schedules.
    #if STRIDE
        var leave: Int64?
        var arrive: Int64?
        var headHome: Int64?
        var back: Int64?
        var pack: Int64?
    #endif
    var dress: Int64?
    var jersey: String?
    var spot: String?
    var room: String?
    var duties: [String]?
    var dutyIds: [String]?
    var reply: String?
    var bench: [String]?
    var published: Int64?
    var roll: Roll?
    var captain: Bool?
    var teamTask: TeamTask?
    var final: Bool?

    var timeZone: TimeZone { TimeZone(identifier: zone) ?? .gmt }
    var inCalendar: Bool { include && !cancelled }
    var canOpen: Bool { !cancelled && kind != .busy }

    // Never forward a sign-in signature, a credential or an arbitrary route from a cached record.
    var destination: URL? { Self.destination(for: path) }

    static func destination(for path: String) -> URL? {
        let product = Product.current
        guard path.utf8.count <= 512, path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains("\\"),
            let url = URL(string: path, relativeTo: product.home)?.absoluteURL, product.accepts(url),
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
            Set(items.map(\.name)).count == items.count, items.contains(where: { $0.name == "guild" }),
            items.allSatisfy({ item in
                ["guild", "team", "day"].contains(item.name) && item.value?.isToken() == true
            })
        else { return nil }
        return url
    }

    func validate(from: Int64, to: Int64) throws {
        #if STRIDE
            let deadlines = [leave, arrive, dress, pack, headHome, back]
            if let leave, leave >= start { throw DeviceFailure.failed }
        #else
            let deadlines = [dress]
        #endif
        guard id.isToken(), !title.isEmpty, title.isPlainText(300), place.isPlainText(500), destination != nil,
            zone.utf8.count <= 100, TimeZone(identifier: zone) != nil,
            start >= from - 86_400_000, end <= to + 3 * 86_400_000,
            start < end, end - start <= 7 * 86_400_000,
            [team, opponent, jersey, spot, room].compactMap({ $0 }).allSatisfy({ $0.isPlainText(300) }),
            (duties ?? []).count <= 32, duties?.allSatisfy({ $0.isPlainText(180) }) != false,
            (bench ?? []).count <= 100, bench?.allSatisfy({ $0.isPlainText(500) }) != false,
            deadlines.compactMap({ $0 }).allSatisfy({
                (start - 2 * 86_400_000...end + 2 * 86_400_000).contains($0)
            }),
            reply?.opaqueID != false, teamId?.opaqueID != false
        else { throw DeviceFailure.failed }
        if let dutyIds {
            guard dutyIds.count == (duties?.count ?? 0), Set(dutyIds).count == dutyIds.count,
                dutyIds.allSatisfy({ $0.isToken() })
            else { throw DeviceFailure.failed }
        }
        if let roll {
            guard [roll.arrived, roll.expected, roll.goalies, roll.missing, roll.short ?? 0].allSatisfy({
                (0...10000).contains($0)
            }), (roll.goaliesHere ?? 0) >= 0, (roll.goaliesHere ?? 0) <= min(roll.arrived, roll.goalies)
            else { throw DeviceFailure.failed }
        }
        if teamTask != nil && captain != true { throw DeviceFailure.failed }
    }

    func time(_ instant: Int64, day: Bool = false) -> String {
        instant.date.formatted(
            Date.FormatStyle(
                date: day ? .abbreviated : .omitted, time: .shortened, timeZone: timeZone))
    }
}

struct PhoneSchedule: Codable, Sendable {
    struct Rule: Codable, Sendable {
        let id: String
        let title: String
        let path: String

        func destination(guild: String?) -> URL? {
            let product = Product.current
            #if STRIDE
                let route = product.root + "/rules"
            #else
                let route = product.root + "/team/rules"
            #endif
            guard id.opaqueID, !title.isEmpty, title.isPlainText(200), let guild,
                path.utf8.count <= 512, path.hasPrefix(route + "?"),
                let url = URL(string: path, relativeTo: product.home)?.absoluteURL, product.accepts(url),
                let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
                items.count == Set(items.map(\.name)).count,
                items.contains(where: { $0.name == "guild" && $0.value == guild }),
                items.contains(where: { $0.name == "rule" && $0.value == id }),
                items.allSatisfy({ ["guild", "team", "rule"].contains($0.name) && $0.value?.isToken() == true })
            else { return nil }
            return url
        }
    }

    struct Skates: Codable, Sendable {
        let id: String
        let name: String
        let count: Int
        let interval: Int
        var dueKey: String?

        var valid: Bool {
            id.isToken(max: 64) && name.isPlainText(300) && count >= 0 && interval >= 0
                && dueKey?.opaqueID != false
        }
    }

    let scope: String
    var at: Int64
    var expires: Int64
    let from: Int64
    let to: Int64
    var plans: [PhonePlan]
    var incomplete: [PlanKind]?
    var subAvailableUntil: Int64?
    var guild: String?
    var refresh: String?
    var skates: [Skates]?
    var rules: [Rule]?
    var training: [PhoneTraining]?

    func validate() throws {
        guard scope.opaqueID, (946_684_800_000...4_102_444_800_000).contains(at),
            expires > at, expires <= at + 36 * 3_600_000,
            from >= at - 3 * 86_400_000, from <= at, to > at, to <= at + 70 * 86_400_000,
            (rules?.count ?? 0) <= 320, rules?.allSatisfy({ $0.destination(guild: guild) != nil }) != false,
            (refresh?.utf8.count ?? 0) <= 8192, (skates?.count ?? 0) <= 12,
            skates?.allSatisfy(\.valid) != false, Set((skates ?? []).map(\.id)).count == (skates ?? []).count,
            plans.count <= 512, Set(plans.map(\.id)).count == plans.count
        else { throw DeviceFailure.failed }
        if let training {
            guard training.count <= 12, training.isEmpty || guild != nil, training.allSatisfy({ $0.valid(guild: guild) }),
                Set(training.map(\.id)).count == training.count,
                Set(training.map(\.teamId)).count == training.count
            else { throw DeviceFailure.failed }
        }
        if let guild {
            guard (17...20).contains(guild.utf8.count), guild.utf8.allSatisfy({ (48...57).contains($0) }),
                plans.allSatisfy({ plan in
                    guard let destination = plan.destination else { return false }
                    return URLComponents(url: destination, resolvingAgainstBaseURL: false)?.queryItems?
                        .contains(where: { $0.name == "guild" && $0.value == guild }) == true
                })
            else { throw DeviceFailure.failed }
        }
        for plan in plans { try plan.validate(from: from, to: to) }
    }

    var duePairs: [String: Skates] {
        let pairs = (skates ?? []).filter { $0.dueKey != nil }
        return Dictionary(uniqueKeysWithValues: pairs.map { (key("pair:\($0.id)"), $0) })
    }

    func next(at now: Int64, for requested: URL) -> PhonePlan? {
        let product = Product.current
        guard product.accepts(requested) else { return nil }
        let query = URLComponents(url: requested, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let filters = query.filter { $0.name == "guild" || $0.name == "team" }
        if let guild, filters.contains(where: { $0.name == "guild" && $0.value != guild }) { return nil }
        let upcoming = plans.filter { plan in
            guard plan.canOpen, plan.end > now, let target = plan.destination,
                let params = URLComponents(url: target, resolvingAgainstBaseURL: false)?.queryItems
            else { return false }
            return filters.allSatisfy(params.contains)
        }
        #if STRIDE
            let direct = requested.path.hasPrefix(product.root + "/games/")
            if requested.path == product.root + "/sharpening" {
                return upcoming.filter { $0.kind == .sharpening && $0.confirmed }.min { $0.start < $1.start }
            }
        #else
            let direct =
                requested.path.hasPrefix(product.root + "/")
                && !requested.path.hasPrefix(product.root + "/team/")
                || UUID(uuidString: String(requested.path.dropFirst())) != nil
        #endif
        if direct {
            return upcoming.first { $0.destination?.lastPathComponent == requested.lastPathComponent }
        }
        let skating = upcoming.filter { $0.kind == .game || $0.kind == .practice }
        return skating.filter(\.confirmed).min { $0.start < $1.start }
            ?? skating.min { $0.start < $1.start }
            ?? upcoming.filter(\.confirmed).min { $0.start < $1.start }
    }

    func plan(_ id: String?) throws -> PhonePlan {
        guard let plan = plans.first(where: { $0.id == id && $0.canOpen }) else { throw DeviceFailure.stale }
        return plan
    }

    // Calendar URLs and system identifiers must not reveal account, club or game IDs.
    func key(_ id: String) -> String { Self.key(id, scope: scope) }

    static func key(_ id: String, scope: String) -> String {
        SHA256.hash(data: Data("\(scope):\(id)".utf8)).prefix(16).map { String(format: "%02x", $0) }.joined()
    }
}
