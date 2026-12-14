import Foundation
import UserNotifications

struct PlanNotice: Sendable {
    enum Kind: String, Sendable {
        case change, answer, leave, pack, skates
    }

    static let prefix = "hockey."
    static let open = "openGame"
    static let directions = "directions"
    static let snooze = "snooze"
    static let done = "done"
    static let answers = ["in", "maybe", "out"]

    let key: String
    let kind: Kind
    let title: String
    let body: String
    var time: Int64?
    var check: String?
    var duty: String?
    var directions = false

    var id: String { "\(Self.prefix)\(kind.rawValue).\(key)" }

    static func categories() -> Set<UNNotificationCategory> {
        func action(_ id: String, _ title: String, foreground: Bool = true) -> UNNotificationAction {
            UNNotificationAction(
                identifier: id, title: title,
                options: foreground ? [.authenticationRequired, .foreground] : [.authenticationRequired])
        }
        func category(_ id: String, _ actions: [UNNotificationAction]) -> UNNotificationCategory {
            UNNotificationCategory(identifier: id, actions: actions, intentIdentifiers: [], options: [])
        }
        var categories: Set<UNNotificationCategory> = [
            category(directions, [action(directions, "Directions"), action(open, "Open game")])
        ]
        #if STRIDE
            categories.insert(
                category(
                    Kind.answer.rawValue,
                    [
                        action("in", "In"), action("maybe", "Maybe"), action("out", "Out"),
                    ]))
            categories.insert(
                category(
                    Kind.pack.rawValue,
                    [
                        action(done, "Done", foreground: false),
                        action(snooze, "In 10 minutes", foreground: false),
                        action(open, "Open game"),
                    ]))
        #endif
        return categories
    }

    var request: UNNotificationRequest {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        content.threadIdentifier = key
        content.userInfo["plan"] = key
        if let check { content.userInfo["check"] = check }
        if let duty { content.userInfo["duty"] = duty }
        content.categoryIdentifier = directions ? Self.directions : kind.rawValue
        let trigger = time.map { time in
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = .gmt
            let components = calendar.dateComponents(
                [.timeZone, .year, .month, .day, .hour, .minute, .second], from: time.date)
            return UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
        }
        return UNNotificationRequest(identifier: id, content: content, trigger: trigger)
    }
}

extension PhoneSchedule {
    func dutyKey(_ plan: PhonePlan, titles: [String]? = nil) -> String {
        key([plan.id] + (titles ?? plan.duties ?? []))
    }

    private func key(_ fields: [String]) -> String {
        key(fields.joined(separator: "\u{1F}"))
    }

    func notices(previous: PhoneSchedule?, settings: PhoneSettings, departures: Set<String>, now: Int64)
        -> [PlanNotice]
    {
        let earlier = previous?.scope == scope ? previous?.plans ?? [] : []
        let previousPlans = Dictionary(uniqueKeysWithValues: earlier.map { ($0.id, $0) })
        var notices: [PlanNotice] = []
        for plan in plans where plan.kind != .busy {
            let id = key(plan.id)
            let old = previousPlans[plan.id]
            if let old, !old.cancelled, old.end > now, old.confirmed || old.include || old.reply != nil {
                if plan.cancelled {
                    notices.append(
                        PlanNotice(
                            key: id, kind: .change, title: "\(old.kind.genericTitle) cancelled",
                            body: old.whenAndWhere))
                } else if plan.start != old.start || plan.place != old.place || plan.zone != old.zone {
                    notices.append(
                        PlanNotice(
                            key: id, kind: .change, title: "\(plan.kind.genericTitle) moved",
                            body: "\(old.whenAndWhere) → \(plan.whenAndWhere)", directions: !plan.place.isEmpty))
                }
            }
            guard plan.canOpen, plan.start > now else { continue }
            if let leave = plan.leave, leave > now, plan.confirmed, !departures.contains(plan.id) {
                notices.append(
                    PlanNotice(
                        key: id, kind: .leave, title: "Time to leave", body: plan.whenAndWhere,
                        time: leave, directions: !plan.place.isEmpty))
            }
            #if STRIDE
                if let check = plan.reply, !plan.confirmed, plan.kind == .game || plan.kind == .practice {
                    let due = plan.start - 86_400_000
                    if due > now || old == nil || old?.reply == nil {
                        notices.append(
                            PlanNotice(
                                key: id, kind: .answer, title: "Can you play?", body: plan.whenAndWhere,
                                time: due > now ? due : nil, check: check))
                    }
                }
                if plan.confirmed, let pack = plan.pack {
                    let duties = localDuties(plan, settings: settings)
                    guard !duties.isEmpty else { continue }
                    let fingerprint = dutyKey(plan, titles: duties)
                    let choice = settings.duties[id]
                    let due = choice?.fingerprint == fingerprint ? choice?.snooze : pack
                    if let due, due > now, due < plan.start {
                        notices.append(
                            PlanNotice(
                                key: id, kind: .pack, title: "Team duties", body: duties.joined(separator: ", "),
                                time: due, duty: fingerprint))
                    }
                }
            #endif
        }
        return notices.sorted {
            ($0.time ?? now, $0.id) < ($1.time ?? now, $1.id)
        }
    }
}

extension PhonePlan {
    var whenAndWhere: String {
        let time = time(start, day: true)
        return place.isEmpty ? time : "\(time) · \(place)"
    }
}

enum PlanNotifications {
    static func allowed(request: Bool = false) async throws -> Bool {
        let center = UNUserNotificationCenter.current()
        if request { return try await center.requestAuthorization(options: [.alert, .sound]) }
        switch await center.notificationSettings().authorizationStatus {
        case .authorized, .provisional, .ephemeral: return true
        default: return false
        }
    }

    static func update(
        _ schedule: PhoneSchedule, previous: PhoneSchedule?, settings: PhoneSettings, departures: Set<String>,
        now: Int64
    ) async throws {
        let center = UNUserNotificationCenter.current()
        // Reserve room for explicit one-off reminders. The next read replenishes this queue.
        let notices = schedule.notices(previous: previous, settings: settings, departures: departures, now: now)
            .prefix(56)
        let planned = Set(notices.map(\.id))
        let pending = await center.pendingNotificationRequests().map(\.identifier)
        center.removePendingNotificationRequests(
            withIdentifiers: pending.filter {
                $0.hasPrefix(PlanNotice.prefix) && !planned.contains($0)
            })
        let current = Set(schedule.plans.filter(\.canOpen).map { schedule.key($0.id) })
            .union(schedule.duePairs.keys)
        let delivered = await center.deliveredNotifications().map(\.request)
        center.removeDeliveredNotifications(
            withIdentifiers: delivered.compactMap { request in
                guard request.identifier.hasPrefix(PlanNotice.prefix) else { return nil }
                let key = request.content.threadIdentifier
                if !current.contains(key) || planned.contains(request.identifier)
                    || planned.contains("\(PlanNotice.prefix)change.\(key)")
                {
                    return request.identifier
                }
                return nil
            })
        for notice in notices { try await center.add(notice.request) }
    }

    static func remind(_ schedule: PhoneSchedule, previously: [String: String]) async throws -> [String: String] {
        var delivered: [String: String] = [:]
        #if STRIDE
            for (key, pair) in schedule.duePairs {
                guard let dueKey = pair.dueKey else { continue }
                if previously[key] != dueKey {
                    let notice = PlanNotice(
                        key: key, kind: .skates, title: "Sharpening due",
                        body: "\(pair.name) · \(pair.count) \(pair.count == 1 ? "outing" : "outings")")
                    try await UNUserNotificationCenter.current().add(notice.request)
                }
                delivered[key] = dueKey
            }
        #endif
        return delivered
    }

    static func disable() async {
        let center = UNUserNotificationCenter.current()
        let pending = await center.pendingNotificationRequests().map(\.identifier)
        let displayed = await center.deliveredNotifications().map(\.request.identifier)
        center.removePendingNotificationRequests(
            withIdentifiers: pending.filter { $0.hasPrefix(PlanNotice.prefix) })
        center.removeDeliveredNotifications(withIdentifiers: displayed.filter { $0.hasPrefix(PlanNotice.prefix) })
    }

    static func clear() {
        let center = UNUserNotificationCenter.current()
        center.removeAllPendingNotificationRequests()
        center.removeAllDeliveredNotifications()
    }
}
