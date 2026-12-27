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
    var cancellation = false

    #if STRIDE
        /// A duty's own words are the Captain's and may name a person, so only the jersey is said.
        static func packing(key: String, time: Int64?, duty: String, jersey: String? = nil) -> Self {
            Self(
                key: key, kind: .pack, title: "Time to pack",
                body: HockeyJersey(jersey)?.label ?? "Review your packing list.", time: time, duty: duty)
        }

        static func sharpening(key: String, revision: String) -> Self {
            Self(key: key, kind: .skates, title: "Sharpening due", body: "Review your skate log.", check: revision)
        }
    #endif

    var id: String { "\(Self.prefix)\(kind.rawValue).\(key)" }

    static func categories() -> Set<UNNotificationCategory> {
        func action(_ id: String, _ title: String, foreground: Bool = true) -> UNNotificationAction {
            UNNotificationAction(
                identifier: id, title: title,
                options: foreground ? [.authenticationRequired, .foreground] : [.authenticationRequired])
        }
        func category(_ id: String, _ actions: [UNNotificationAction]) -> UNNotificationCategory {
            UNNotificationCategory(
                identifier: id, actions: actions, intentIdentifiers: [],
                hiddenPreviewsBodyPlaceholder: "Hockey update", options: [])
        }
        var categories: Set<UNNotificationCategory> = [
            category(directions, [action(directions, "Directions"), action(open, "Open game")]),
            category(Kind.change.rawValue, []),
        ]
        #if STRIDE
            categories.insert(category(Kind.leave.rawValue, []))
            categories.insert(category(Kind.skates.rawValue, []))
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
        if cancellation { content.userInfo["cancellation"] = true }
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
    func routes(for keys: Set<String>, settings: PhoneSettings, now: Int64) -> [String: NoticeRoute] {
        var required = keys
        #if STRIDE
            for (id, alarm) in settings.alarms ?? [:] where alarm.reminder { required.insert(key(id)) }
        #endif
        guard !required.isEmpty else { return [:] }
        var routes = (settings.noticeRoutes ?? [:]).filter { key, route in
            required.contains(key) && route.end > now && incomplete?.contains(route.kind) == true
        }
        for plan in plans where plan.end > now {
            let id = key(plan.id)
            guard required.contains(id) else { continue }
            routes[id] = NoticeRoute(plan, schedule: self, settings: settings)
        }
        return routes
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
            let change = old.flatMap {
                plan.changeNotice(
                    from: $0, key: id, now: now,
                    samePreferences: refresh?.isEmpty == false && previous?.refresh == refresh)
            }
            if let change { notices.append(change) }
            guard plan.canOpen, plan.start > now else { continue }
            #if STRIDE
                if let leave = plan.leave, leave > now, plan.confirmed, !departures.contains(plan.id) {
                    notices.append(
                        PlanNotice(
                            key: id, kind: .leave, title: "Time to leave",
                            body: leave < expires ? plan.leaveBy(leave) : "Open the schedule for directions.",
                            time: leave, directions: leave < expires && !plan.place.isEmpty))
                }
                if let check = plan.reply, !plan.confirmed, plan.kind == .game || plan.kind == .practice {
                    let due = plan.start - 86_400_000
                    let previousCheck = old?.reply ?? (old == nil ? settings.noticeRoutes?[id]?.check : nil)
                    let movedInsideWindow = old.map { $0.start - 86_400_000 > now } ?? false
                    if due > now || (change == nil && (previousCheck != check || movedInsideWindow)) {
                        notices.append(
                            PlanNotice(
                                key: id, kind: .answer, title: "Can you play?",
                                body: due < expires ? plan.whenAndWhere : "Open the schedule to confirm.",
                                time: due > now ? due : nil, check: check))
                    }
                }
                if let pack = plan.pack, let fingerprint = dutyKey(plan, settings: settings) {
                    let choice = settings.duties[id]
                    let due = choice?.fingerprint == fingerprint ? choice?.snooze : pack
                    guard let due, due < plan.start else { continue }
                    let earlierDuty =
                        old.flatMap { dutyKey($0, settings: settings) } ?? settings.noticeRoutes?[id]?.duty
                    if due > now
                        || (earlierDuty != fingerprint && due == pack && choice?.fingerprint != fingerprint)
                    {
                        notices.append(
                            .packing(key: id, time: due > now ? due : nil, duty: fingerprint, jersey: plan.jersey))
                    }
                }
            #endif
        }
        return notices.sorted {
            ($0.time ?? now, $0.id) < ($1.time ?? now, $1.id)
        }
    }
}

extension PhoneSchedule {
    /// What a wake-up's reminder says under its name.
    func wakeWords(_ id: String) -> String { plans.first { $0.id == id }?.whenAndWhere ?? "" }
}

extension PhonePlan {
    private func noticeRink(_ place: String) -> String? {
        guard kind == .game || kind == .practice || kind == .ice else { return nil }
        let words = RinkWords.place(place)
        return words.isEmpty ? nil : String(words.prefix(80))
    }

    private func said(_ instant: Int64, as format: String) -> String {
        let words = DateFormatter()
        words.locale = Locale(identifier: "en_US_POSIX")
        words.timeZone = timeZone
        words.dateFormat = format
        return words.string(from: instant.date)
    }

    /// The zone is said only when the rink's clock differs from the phone's.
    private func noticeZone(_ instant: Int64, phone: TimeZone) -> String {
        guard timeZone.secondsFromGMT(for: instant.date) != phone.secondsFromGMT(for: instant.date),
            let zone = timeZone.abbreviation(for: instant.date)
        else { return "" }
        return " \(zone)"
    }

    func noticeDay(_ instant: Int64) -> String { said(instant, as: "EEE MMM d") }

    func noticeClock(_ instant: Int64, phone: TimeZone = .current) -> String {
        said(instant, as: "h:mm a") + noticeZone(instant, phone: phone)
    }

    /// "Fri Jan 15, 1:40 AM", the one form of a day and a time.
    func noticeWhen(_ instant: Int64, phone: TimeZone = .current) -> String {
        "\(noticeDay(instant)), \(noticeClock(instant, phone: phone))"
    }

    /// A time on the day of the game needs no day.
    func noticeStep(_ instant: Int64) -> String {
        noticeDay(instant) == noticeDay(start) ? noticeClock(instant) : noticeWhen(instant)
    }

    var whenAndWhere: String { [noticeWhen(start), noticeRink(place)].compactMap { $0 }.joined(separator: ", ") }

    #if STRIDE
        func leaveBy(_ leave: Int64) -> String {
            "Leave by \(noticeStep(leave))" + (noticeRink(place).map { " for \($0)" } ?? "")
        }
    #endif

    private var intervalAndPlace: String {
        var from = noticeClock(start)
        let to = noticeStep(end)
        // "8:15 to 9:15 PM" says the half of the day once.
        for half in [" AM", " PM"] where from.hasSuffix(half) && to.hasSuffix(half) && noticeDay(end) == noticeDay(start) {
            from.removeLast(half.count)
        }
        return ["\(noticeDay(start)), \(from) to \(to)", noticeRink(place)].compactMap { $0 }.joined(separator: ", ")
    }

    private func revision(_ label: String, _ time: Int64, previous: Int64?) -> String {
        let value = "\(label) \(noticeStep(time))"
        guard let previous, previous != time else { return value }
        return "\(value)\nWas \(noticeStep(previous))"
    }

    /// What holds now, then only what it was, on its own line.
    private func movedWords(from old: PhonePlan) -> [String] {
        let ends = start == old.start && zone == old.zone && end != old.end
        var words = [ends ? "\(noticeDay(start)), ends \(noticeStep(end))" : noticeWhen(start)]
        let rink = noticeRink(place)
        if let rink { words.append(rink) }
        var was: [String] = []
        if ends {
            was.append(noticeStep(old.end))
        } else if start != old.start || zone != old.zone {
            was.append(old.noticeDay(old.start) == noticeDay(start) ? old.noticeClock(old.start) : old.noticeWhen(old.start))
        }
        if old.noticeRink(old.place) != nil, old.noticeRink(old.place) != rink {
            was.append(RinkWords.former(old.place, now: place))
        }
        let now = words.joined(separator: ", ")
        return was.isEmpty ? [now] : [now, "Was \(was.joined(separator: ", "))"]
    }

    /// The title names what it is, never who it is against.
    private func titled(_ what: String) -> String {
        let noun: String? =
            switch kind {
            case .game: "Game"
            case .practice: "Practice"
            case .ice: "Ice"
            case .event: "Event"
            case .sharpening, .busy: nil
            }
        guard let noun else { return what.prefix(1).uppercased() + what.dropFirst() }
        return "\(noun) \(what)"
    }

    fileprivate func changeNotice(from old: PhonePlan, key: String, now: Int64, samePreferences: Bool)
        -> PlanNotice?
    {
        guard end > now else { return nil }
        if old.cancelled {
            guard !cancelled, confirmed || include || reply != nil else { return nil }
            return PlanNotice(
                key: key, kind: .change, title: titled("back on"),
                body: intervalAndPlace, directions: !place.isEmpty)
        }
        guard old.end > now, old.confirmed || old.include || old.reply != nil else { return nil }
        if cancelled {
            return PlanNotice(
                key: key, kind: .change, title: titled("cancelled"),
                body: old.whenAndWhere, cancellation: true)
        }
        // In a collapsed banner the player may see only the first line.
        let moved = start != old.start || zone != old.zone
        if moved || place != old.place || end != old.end {
            var lines = movedWords(from: old)
            // The time to act on stands before what the game was, so a short notice never cuts it.
            #if STRIDE
                if let leave { lines.insert("Leave \(noticeStep(leave))", at: min(1, lines.count)) }
            #else
                if let dress { lines.insert("Dressed by \(noticeStep(dress))", at: min(1, lines.count)) }
            #endif
            return PlanNotice(
                key: key, kind: .change,
                title: moved ? titled("moved") : place != old.place ? "Rink changed" : titled("end changed"),
                body: lines.joined(separator: "\n"), directions: !place.isEmpty)
        }
        guard confirmed, old.confirmed, start > now, kind == .game || kind == .practice,
            let dress, let previousDress = old.dress
        else { return nil }
        #if STRIDE
            // Ignore an edit to the player's own drive and changing times.
            guard samePreferences, dress != previousDress || (leave != nil && old.leave != nil && leave != old.leave)
            else { return nil }
            let title = "Trip changed"
        #else
            guard dress != previousDress else { return nil }
            let title = "Dressed-by time changed"
        #endif
        var steps = [revision("Dressed by", dress, previous: previousDress)]
        #if STRIDE
            if let leave { steps.insert(revision("Leave", leave, previous: old.leave), at: 0) }
        #endif
        steps.append([noticeDay(start), noticeRink(place)].compactMap { $0 }.joined(separator: ", "))
        return PlanNotice(
            key: key, kind: .change, title: title, body: steps.joined(separator: "\n"),
            directions: !place.isEmpty)
    }
}

enum PlanNotifications {
    #if RALLY
        // Old scheduled departures can fire before the first online refresh.
        // Leave team updates intact, including during a partial schedule read.
        static func personal(_ id: String) -> Bool {
            id.hasPrefix(PlanNotice.prefix + "leave.") || id.hasPrefix(PlanNotice.prefix + "pack.")
                || id.hasPrefix("wake.")
        }

        static func removePersonalNotices() async {
            let center = UNUserNotificationCenter.current()
            let pending = await center.pendingNotificationRequests().map(\.identifier).filter(personal)
            let delivered = await center.deliveredNotifications().map(\.request.identifier).filter(personal)
            if !pending.isEmpty { center.removePendingNotificationRequests(withIdentifiers: pending) }
            if !delivered.isEmpty { center.removeDeliveredNotifications(withIdentifiers: delivered) }
        }
    #endif

    static func requestAccess() async throws -> Bool {
        try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
    }

    static func allowed() async -> Bool {
        switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
        case .authorized, .provisional, .ephemeral: return true
        default: return false
        }
    }

    /// A partial read must not cancel another team's reminders. Keep previously
    /// scheduled requests only when that kind is explicitly marked incomplete.
    struct Queue: Sendable {
        let schedule: PhoneSchedule
        let settings: PhoneSettings
        let plans: [String: PhonePlan]
        let now: Int64
        let notices: [PlanNotice]
        let planned: Set<String>
        let overflow: Bool
        private let retained: Set<String>

        init(
            _ schedule: PhoneSchedule, previous: PhoneSchedule?, settings: PhoneSettings, departures: Set<String>,
            now: Int64, pending: [UNNotificationRequest]
        ) {
            self.schedule = schedule
            self.settings = settings
            self.now = now
            let plans = Dictionary(uniqueKeysWithValues: schedule.plans.map { (schedule.key($0.id), $0) })
            self.plans = plans
            let held = (settings.noticeRoutes ?? [:]).filter { key, route in
                plans[key] == nil && route.end > now && schedule.incomplete?.contains(route.kind) == true
            }
            retained = Set(held.keys)
            let available = max(
                0,
                64
                    - pending.filter {
                        !$0.identifier.hasPrefix(PlanNotice.prefix) || held[$0.content.threadIdentifier] != nil
                    }.count)
            let all = schedule.notices(previous: previous, settings: settings, departures: departures, now: now)
            // Leave space for explicit one-off alarms. Immediate changes don't
            // consume the slots reserved for time-triggered requests.
            let immediate = all.filter { $0.time == nil }
            let future = all.filter { $0.time != nil }
            notices = immediate + future.prefix(min(56, available))
            planned = Set(notices.map(\.id))
            overflow = all.count > notices.count
        }

        func removePending(_ request: UNNotificationRequest) -> Bool {
            #if RALLY
                if PlanNotifications.personal(request.identifier) { return true }
            #endif
            return request.identifier.hasPrefix(PlanNotice.prefix) && !planned.contains(request.identifier)
                && !retained.contains(request.content.threadIdentifier)
        }

        func removeDelivered(_ request: UNNotificationRequest) -> Bool {
            let id = request.identifier
            #if RALLY
                if PlanNotifications.personal(id) { return true }
            #endif
            let key = request.content.threadIdentifier
            guard id.hasPrefix(PlanNotice.prefix), !retained.contains(key) else { return false }
            if planned.contains(id) || planned.contains("\(PlanNotice.prefix)change.\(key)") { return true }
            let data = request.content.userInfo
            if id == "\(PlanNotice.prefix)skates.\(key)" {
                guard let due = schedule.duePairs[key]?.dueKey else { return true }
                return data["check"] as? String != due
            }
            guard let plan = plans[key], plan.end > now else { return true }
            if id == "\(PlanNotice.prefix)change.\(key)" {
                return plan.cancelled != (data["cancellation"] as? Bool == true)
            }
            guard plan.canOpen, plan.start > now else { return true }
            #if STRIDE
                if id == "\(PlanNotice.prefix)leave.\(key)" {
                    guard let leave = plan.leave else { return true }
                    return !plan.confirmed || leave > now
                }
                if id == "\(PlanNotice.prefix)answer.\(key)" {
                    return plan.confirmed || plan.reply == nil || plan.reply != data["check"] as? String
                }
                if id == "\(PlanNotice.prefix)pack.\(key)" {
                    guard let fingerprint = schedule.dutyKey(plan, settings: settings),
                        fingerprint == data["duty"] as? String
                    else { return true }
                    let choice = settings.duties[key]
                    return choice?.fingerprint == fingerprint && choice?.snooze == nil
                }
            #endif
            return true
        }

        func routes(delivered: [UNNotificationRequest]) -> [String: NoticeRoute] {
            var keys = Set(notices.map(\.key))
            keys.formUnion(retained)
            keys.formUnion(delivered.filter { !removeDelivered($0) }.map(\.content.threadIdentifier))
            return schedule.routes(for: keys, settings: settings, now: now)
        }
    }

    struct Update: Sendable {
        var routes: [String: NoticeRoute]
        var pairs: [String: String] = [:]
        var failed: Bool
    }

    static func update(
        _ schedule: PhoneSchedule, previous: PhoneSchedule?, settings: PhoneSettings, departures: Set<String>,
        now: Int64
    ) async -> Update {
        let center = UNUserNotificationCenter.current()
        let pending = await center.pendingNotificationRequests()
        let queue = Queue(
            schedule, previous: previous, settings: settings, departures: departures, now: now, pending: pending)
        let delivered = await center.deliveredNotifications().map(\.request)
        center.removePendingNotificationRequests(
            withIdentifiers: pending.filter(queue.removePending).map(\.identifier))
        center.removeDeliveredNotifications(
            withIdentifiers: delivered.filter(queue.removeDelivered).map(\.identifier))
        var update = Update(routes: queue.routes(delivered: delivered), failed: queue.overflow)
        for notice in queue.notices {
            do {
                try await center.add(notice.request)
            } catch {
                update.failed = true
            }
        }
        #if STRIDE
            for (key, pair) in schedule.duePairs {
                guard let revision = pair.dueKey else { continue }
                if settings.remindedPairs?[key] != revision {
                    do {
                        try await center.add(PlanNotice.sharpening(key: key, revision: revision).request)
                    } catch {
                        update.failed = true
                        continue
                    }
                }
                update.pairs[key] = revision
            }
        #endif
        return update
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
