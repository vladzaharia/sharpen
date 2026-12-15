#if STRIDE
    import EventKit
    import Foundation

    struct DutyList: Codable, Sendable {
        struct Link: Codable, Sendable {
            let reminderID: String
            let kind: PlanKind
            let start: Int64
            let alarm: Int64?
            var covered: Bool?
        }

        let listID: String
        let writer: UUID
        var active = true
        var links: [String: Link] = [:]
    }

    struct DutyAssignment: Sendable {
        let plan: PhonePlan
        let title: String
        let due: Int64
        let key: String

        func populate(_ reminder: EKReminder, previous: Int64?) -> Int64? {
            var clock = Calendar(identifier: .gregorian)
            clock.timeZone = plan.timeZone
            let components = clock.dateComponents(
                [.calendar, .timeZone, .year, .month, .day, .hour, .minute, .second], from: due.date)
            reminder.title = title
            reminder.startDateComponents = components
            reminder.dueDateComponents = components
            if let previous, previous != due,
                let alarm = reminder.alarms?.first(where: { $0.absoluteDate == previous.date })
            {
                reminder.removeAlarm(alarm)
            }
            if reminder.alarms?.contains(where: { $0.absoluteDate == due.date }) == true {
                return previous == due ? due : nil
            }
            reminder.addAlarm(EKAlarm(absoluteDate: due.date))
            return due
        }
    }

    extension PhoneSchedule {
        func assignments(for plan: PhonePlan) -> [DutyAssignment] {
            guard plan.confirmed, plan.canOpen, let due = plan.pack, let duties = plan.duties else { return [] }
            return duties.enumerated().compactMap { index, title in
                guard !title.isEmpty else { return nil }
                // Older cards have no assignment ID. An occurrence index keeps two
                // equally named duties separate without depending on the whole list.
                let prior = duties.prefix(index).filter { $0 == title }.count
                let id = plan.dutyIds?[index] ?? "label:\(prior):\(title)"
                return DutyAssignment(plan: plan, title: title, due: due, key: key("duty:\(plan.id):\(id)"))
            }
        }

        func localDuties(_ plan: PhonePlan, settings: PhoneSettings) -> [DutyAssignment] {
            let assignments = assignments(for: plan)
            guard let list = settings.reminders, list.active else { return assignments }
            return assignments.filter { duty in
                guard let link = list.links[duty.key] else { return true }
                return !(link.covered ?? (link.alarm == duty.due))
            }
        }

        func legacyDutyKey(_ plan: PhonePlan, settings: PhoneSettings) -> String {
            let titles = localDuties(plan, settings: settings).map(\.title)
            return key(([plan.id] + titles).joined(separator: "\u{1F}"))
        }

        func migrateChecks(from previous: PhoneSchedule?, settings: inout PhoneSettings) {
            guard let previous, previous.scope == scope, !settings.duties.isEmpty else { return }
            let old = Dictionary(uniqueKeysWithValues: previous.plans.map { ($0.id, $0) })
            for plan in plans {
                let id = key(plan.id)
                guard let check = settings.duties[id], let prior = old[plan.id], prior.dutyIds != nil,
                    check.fingerprint == legacyDutyKey(prior, settings: settings),
                    let next = dutyKey(plan, settings: settings), next == dutyKey(prior, settings: settings)
                else { continue }
                settings.duties[id] = .init(fingerprint: next, snooze: check.snooze)
            }
        }

        // Include assignment identity as well as title. A new assignment can have the
        // same label as one the player already checked off. Display order is immaterial.
        func dutyKey(_ plan: PhonePlan, settings: PhoneSettings = PhoneSettings()) -> String? {
            let tasks = localDuties(plan, settings: settings)
            guard !tasks.isEmpty else { return nil }
            if plan.dutyIds == nil {
                return legacyDutyKey(plan, settings: settings)
            }
            return key(tasks.map { key($0.key + ":" + $0.title) }.sorted().joined())
        }
    }

    extension PlanSheets {
        func dutyList(previous: DutyList?) async throws -> DutyList {
            let store = EKEventStore()
            if EKEventStore.authorizationStatus(for: .reminder) != .fullAccess {
                guard try await store.requestFullAccessToReminders() else { throw DeviceFailure.denied }
            }
            if var previous, let list = store.calendar(withIdentifier: previous.listID),
                list.allowsContentModifications
            {
                previous.active = true
                return previous
            }
            guard let source = store.defaultCalendarForNewReminders()?.source else {
                throw DeviceFailure.unavailable
            }
            _ = try await ask("Hockey duties in \(source.title)?", ["Create list"])
            let list = EKCalendar(for: .reminder, eventStore: store)
            list.source = source
            list.title = "Hockey duties"
            try store.saveCalendar(list, commit: true)
            return DutyList(listID: list.calendarIdentifier, writer: UUID())
        }
    }

    struct DutyUpdate: Sendable {
        var list: DutyList
        var failed = false
    }

    /// Fetch just the dedicated list, including completed items. Transfer identifiers
    /// out of EventKit's callback, then verify the list and marker again before writes.
    enum DutyReminders {
        static func refresh(_ schedule: PhoneSchedule, list: DutyList, removing: Bool = false) async throws
            -> DutyUpdate
        {
            guard EKEventStore.authorizationStatus(for: .reminder) == .fullAccess else {
                throw DeviceFailure.denied
            }
            let store = EKEventStore()
            guard let calendar = store.calendar(withIdentifier: list.listID), calendar.allowsContentModifications
            else { throw DeviceFailure.unavailable }
            let account = schedule.key("")
            let predicate = store.predicateForReminders(in: [calendar])
            let indexed: [String: [String]] = try await withCheckedThrowingContinuation { continuation in
                _ = store.fetchReminders(matching: predicate) { reminders in
                    guard let reminders else { return continuation.resume(throwing: DeviceFailure.failed) }
                    var index: [String: [String]] = [:]
                    for reminder in reminders {
                        guard let marker = CalendarMarker(reminder.url), marker.account == account,
                            marker.writer == list.writer
                        else { continue }
                        index[marker.key, default: []].append(reminder.calendarItemIdentifier)
                    }
                    continuation.resume(returning: index)
                }
            }

            var update = DutyUpdate(list: list)
            let assignments = removing ? [] : schedule.plans.flatMap { schedule.assignments(for: $0) }
            let current = Dictionary(uniqueKeysWithValues: assignments.map { ($0.key, $0) })
            for key in Set(list.links.keys).union(current.keys) {
                let link = list.links[key]
                let duty = current[key]
                // An old ownership link alone cannot silence a local prompt.
                // Confirm each task independently on every successful list read.
                if duty != nil { update.list.links[key]?.covered = false }
                if let link, duty == nil {
                    if link.start < schedule.at {
                        update.list.links[key] = nil
                        continue
                    }
                    if !removing,
                        schedule.incomplete?.contains(link.kind) == true
                            || !(schedule.from..<schedule.to).contains(link.start)
                    {
                        continue
                    }
                }

                let ids = indexed[key] ?? []
                let marker = CalendarMarker(schedule: schedule, key: key, writer: list.writer)
                let prior = link.flatMap { store.calendarItem(withIdentifier: $0.reminderID) as? EKReminder }
                let restored = ids.first.flatMap { store.calendarItem(withIdentifier: $0) as? EKReminder }
                let reminder: EKReminder
                if let existing = prior ?? restored {
                    guard ids.count <= 1, existing.calendar.calendarIdentifier == list.listID,
                        existing.url == marker.url, !existing.hasRecurrenceRules, !existing.hasAttendees
                    else {
                        update.failed = true
                        continue
                    }
                    // A check-off belongs to the player even if the assignment moves.
                    if existing.isCompleted {
                        if let duty {
                            update.list.links[key] = DutyList.Link(
                                reminderID: existing.calendarItemIdentifier, kind: duty.plan.kind,
                                start: duty.plan.start, alarm: nil, covered: true)
                        }
                        continue
                    }
                    reminder = existing
                } else {
                    // Never recreate a deleted reminder or add a past-due task.
                    guard link == nil, ids.isEmpty, let duty, duty.due > schedule.at else { continue }
                    reminder = EKReminder(eventStore: store)
                    reminder.calendar = calendar
                    reminder.url = marker.url
                }

                do {
                    guard let duty else {
                        try store.remove(reminder, commit: true)
                        update.list.links[key] = nil
                        continue
                    }
                    let alarm = duty.populate(reminder, previous: link?.alarm)
                    if reminder.hasChanges { try store.save(reminder, commit: true) }
                    update.list.links[key] = DutyList.Link(
                        reminderID: reminder.calendarItemIdentifier, kind: duty.plan.kind,
                        start: duty.plan.start, alarm: alarm,
                        covered: reminder.alarms?.contains(where: { $0.absoluteDate == duty.due.date }) == true)
                } catch {
                    update.failed = true
                }
            }
            return update
        }
    }
#endif
