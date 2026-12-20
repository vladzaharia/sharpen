import EventKit
import Foundation

/// Keep just the reconciliation data after a private game card expires. Calendar IDs can
/// change on a full account sync. An ID on its own is never authority to edit or delete.
struct CalendarDestination: Codable, Sendable {
    struct Link: Codable, Sendable {
        let eventID: String
        let kind: PlanKind
        let start: Int64
        let alarm: Int64?

        func canRemoveIfMissing(from schedule: PhoneSchedule) -> Bool {
            // Travel intervals can combine multiple games and public ice. An
            // incomplete contribution makes the combined interval uncertain.
            if kind == .busy, schedule.incomplete?.isEmpty == false { return false }
            return (schedule.from..<schedule.to).contains(start) && schedule.incomplete?.contains(kind) != true
        }
    }

    let calendarID: String
    let writer: UUID
    var detailed: Bool
    var active = true
    var links: [String: Link] = [:]
}

struct CalendarMarker {
    let account: String
    let key: String
    let writer: UUID

    init(schedule: PhoneSchedule, key: String, writer: UUID) {
        account = schedule.key("")
        self.key = key
        self.writer = writer
    }

    init?(_ url: URL?) {
        guard let url, url.secureHost != nil,
            let parts = URLComponents(url: url, resolvingAgainstBaseURL: false), parts.fragment == nil,
            let items = parts.queryItems, items.count == 3,
            let scope = items.first(where: { $0.name == "hockey" })?.value, scope.opaqueID,
            let key = items.first(where: { $0.name == "plan" })?.value, key.opaqueID,
            let owner = items.first(where: { $0.name == "writer" })?.value,
            let writer = UUID(uuidString: owner)
        else { return nil }
        self.account = scope
        self.key = key
        self.writer = writer
    }

    /// A marker can be shared by either product or another installation. Resolve
    /// it only on this product's own calendar path, using the currently valid
    /// account. No writer ID or incidental query fields leave the device.
    static func destination(
        for url: URL, card: @autoclosure () -> PhoneStore.Card?, at time: Int64
    ) -> URL? {
        let product = Product.current
        guard product.accepts(url),
            let parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
        else { return nil }
        let items = parts.queryItems ?? []
        let names = Set(items.map(\.name))
        let fields: Set<String> = ["hockey", "plan", "writer"]
        guard !fields.isDisjoint(with: names) else { return url }
        let fallback = product.publicURL(product.calendar)
        guard parts.percentEncodedPath == product.calendar, names == fields, items.count == fields.count,
            let marker = Self(url), let card = card(), card.valid(at: time),
            marker.account == card.schedule.key("")
        else { return fallback }
        let now = card.time(at: time)
        for plan in card.schedule.plans where plan.end > now && plan.canOpen {
            if marker.key == card.schedule.key(plan.id) { return plan.destination ?? fallback }
            #if STRIDE
                if card.schedule.assignments(for: plan).contains(where: { $0.key == marker.key }) {
                    return plan.destination ?? fallback
                }
            #endif
        }
        return fallback
    }

    var url: URL {
        let product = Product.current
        return product.publicURL(product.calendar).appending(queryItems: [
            URLQueryItem(name: "hockey", value: account), URLQueryItem(name: "plan", value: key),
            URLQueryItem(name: "writer", value: writer.uuidString),
        ])
    }
}

extension PhonePlan {
    /// The one-off editor has no ownership marker. Saving that copy never opts in to updates.
    func populate(_ event: EKEvent, detailed: Bool) {
        let details = detailed && kind != .busy
        event.title = details ? title : kind.genericTitle
        event.location = details && !place.isEmpty ? place : nil
        event.timeZone = timeZone
        event.startDate = start.date
        event.endDate = end.date
    }

    #if STRIDE
        func hasDepartureAlarm(in event: EKEvent) -> Bool {
            guard confirmed, canOpen, let leave else { return false }
            return event.alarms?.contains(where: { alarm in
                let date = alarm.absoluteDate ?? event.startDate.addingTimeInterval(alarm.relativeOffset)
                return abs(date.timeIntervalSince(leave.date)) < 60
            }) == true
        }
    #endif

    func updateAlarm(_ event: EKEvent, previous: Int64?) -> Int64? {
        #if STRIDE
            let wanted = confirmed && canOpen ? leave.map { ($0 - start) / 1000 } : nil
        #else
            // Retire only the exact relative alarm this writer previously recorded.
            // Other alerts, including personal absolute alarms, stay with the event.
            let wanted: Int64? = nil
        #endif
        if let previous, previous != wanted,
            let alarm = event.alarms?.first(where: {
                $0.absoluteDate == nil && $0.relativeOffset == Double(previous)
            })
        {
            event.removeAlarm(alarm)
        }
        #if STRIDE
            guard let wanted else { return nil }
            if hasDepartureAlarm(in: event) { return previous == wanted ? wanted : nil }
            event.addAlarm(EKAlarm(relativeOffset: Double(wanted)))
            return wanted
        #else
            return nil
        #endif
    }
}

struct CalendarUpdate: Sendable {
    var destination: CalendarDestination
    var departures = Set<String>()
    var failed = false
}

/// EventKit fetches are synchronous. Keep all mutable objects on this actor and pass
/// only opaque references and a list of busy plan IDs back to the shell.
actor HockeyCalendar {
    static let shared = HockeyCalendar()

    /// Check the chosen destination before replacing a saved writer. A full account
    /// re-sync can change both calendar and event IDs. Only an exact saved marker
    /// can reconnect that installation, and only after the old calendar disappeared.
    func select(
        calendarID: String, detailed: Bool, previous: CalendarDestination?, schedule: PhoneSchedule
    ) throws -> CalendarDestination {
        guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else { throw DeviceFailure.denied }
        let store = EKEventStore()
        guard let calendar = store.calendar(withIdentifier: calendarID), calendar.allowsContentModifications
        else { throw DeviceFailure.unavailable }

        let events = markedEvents(schedule, in: calendar, store: store)
        var selected = CalendarDestination(calendarID: calendarID, writer: UUID(), detailed: detailed)
        if let previous {
            if previous.calendarID == calendarID {
                selected = previous
                selected.detailed = detailed
                selected.active = true
            } else if store.calendar(withIdentifier: previous.calendarID) == nil {
                var links = previous.links
                var recovered = Set<String>()
                for (marker, event) in events where marker.writer == previous.writer {
                    guard let link = previous.links[marker.key] else { continue }
                    let expected = CalendarMarker(schedule: schedule, key: marker.key, writer: previous.writer)
                    guard event.url == expected.url,
                        !event.hasAttendees, !event.hasRecurrenceRules, !event.isDetached,
                        let id = event.eventIdentifier, recovered.insert(marker.key).inserted
                    else { throw DeviceFailure.failed }
                    links[marker.key] = .init(eventID: id, kind: link.kind, start: link.start, alarm: link.alarm)
                }
                if !recovered.isEmpty {
                    selected = CalendarDestination(
                        calendarID: calendarID, writer: previous.writer, detailed: detailed, links: links)
                }
            }
        }
        try checkWriter(selected.writer, events: events, now: schedule.at)
        return selected
    }

    private func markedEvents(_ schedule: PhoneSchedule, in calendar: EKCalendar, store: EKEventStore)
        -> [(CalendarMarker, EKEvent)]
    {
        let predicate = store.predicateForEvents(
            withStart: (schedule.from - 2 * 86_400_000).date, end: (schedule.to + 3 * 86_400_000).date,
            calendars: [calendar])
        let account = schedule.key("")
        return store.events(matching: predicate).compactMap { event in
            guard let marker = CalendarMarker(event.url), marker.account == account else { return nil }
            return (marker, event)
        }
    }

    private func checkWriter(_ writer: UUID, events: [(CalendarMarker, EKEvent)], now: Int64) throws {
        for (marker, event) in events where marker.writer != writer {
            if event.status != .canceled, event.endDate > now.date { throw DeviceFailure.managed }
        }
    }

    func refresh(_ schedule: PhoneSchedule, destination: CalendarDestination, removing: Bool = false) throws
        -> CalendarUpdate
    {
        guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else { throw DeviceFailure.denied }
        let store = EKEventStore()
        guard let calendar = store.calendar(withIdentifier: destination.calendarID),
            calendar.allowsContentModifications
        else { throw DeviceFailure.unavailable }

        let events = markedEvents(schedule, in: calendar, store: store)
        if !removing { try checkWriter(destination.writer, events: events, now: schedule.at) }
        var indexed: [String: [EKEvent]] = [:]
        for (marker, event) in events where marker.writer == destination.writer {
            indexed[marker.key, default: []].append(event)
        }

        var result = CalendarUpdate(destination: destination)
        let plans = Dictionary(uniqueKeysWithValues: schedule.plans.map { (schedule.key($0.id), $0) })
        for key in Set(destination.links.keys).union(removing ? [] : Set(plans.keys)) {
            let link = destination.links[key]
            let plan = plans[key]
            let include = !removing && plan?.inCalendar == true
            if !include {
                guard let link else { continue }
                let underway = !removing && link.kind == .busy && link.start >= schedule.from - 86_400_000
                guard link.start >= schedule.at || underway else {
                    result.destination.links[key] = nil
                    continue
                }
                if !removing && plan == nil && !link.canRemoveIfMissing(from: schedule) { continue }
            }
            let marker = CalendarMarker(schedule: schedule, key: key, writer: destination.writer)
            let candidates = indexed[key] ?? []
            let saved = link.flatMap { link in
                candidates.first(where: { $0.eventIdentifier == link.eventID })
                    ?? store.event(withIdentifier: link.eventID)
            }
            let event: EKEvent
            if let existing = saved ?? candidates.first {
                guard candidates.count <= 1,
                    existing.calendar.calendarIdentifier == destination.calendarID,
                    existing.url == marker.url, !existing.hasAttendees,
                    !existing.hasRecurrenceRules, !existing.isDetached
                else {
                    result.failed = true
                    continue
                }
                event = existing
            } else {
                // A record the user deleted is an opt-out. Never recreate it by title and date.
                guard include, link == nil, let plan, plan.end > schedule.at else { continue }
                event = EKEvent(eventStore: store)
                event.calendar = calendar
                event.url = marker.url
            }

            do {
                guard include, let plan else {
                    if event.endDate > schedule.at.date { try store.remove(event, span: .thisEvent) }
                    result.destination.links[key] = nil
                    continue
                }
                if plan.kind == .busy {
                    guard calendar.supportedEventAvailabilities.contains(.busy) else {
                        result.failed = true
                        continue
                    }
                    event.availability = .busy
                }
                plan.populate(event, detailed: destination.detailed)
                let alarm = plan.updateAlarm(event, previous: link?.alarm)
                if event.hasChanges { try store.save(event, span: .thisEvent) }
                guard let id = event.eventIdentifier else { throw DeviceFailure.failed }
                result.destination.links[key] = CalendarDestination.Link(
                    eventID: id, kind: plan.kind, start: plan.start, alarm: alarm)
                #if STRIDE
                    if plan.hasDepartureAlarm(in: event) {
                        result.departures.insert(plan.id)
                    }
                #endif
            } catch {
                result.failed = true
            }
        }
        return result
    }

    #if STRIDE
        /// Full access may already be granted for another opted-in integration.
        /// Inspect only scoped ownership markers and matching alarms. Never ask for
        /// access on a background read or expose any calendar entries to the page.
        func existingDepartures(_ schedule: PhoneSchedule, excluding covered: Set<String>, now: Int64) -> Set<String> {
            guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else { return [] }
            let plans = schedule.plans.filter {
                $0.confirmed && $0.canOpen && ($0.leave ?? now) > now && !covered.contains($0.id)
            }
            guard let end = plans.map(\.end).max(), end > now else { return [] }
            let indexed = Dictionary(uniqueKeysWithValues: plans.map { (schedule.key($0.id), $0) })
            let account = schedule.key("")
            let store = EKEventStore()
            let window = store.predicateForEvents(withStart: now.date, end: end.date, calendars: nil)
            var matched = Set<String>()
            for event in store.events(matching: window) {
                guard event.status != .canceled, event.endDate > now.date,
                    let marker = CalendarMarker(event.url), marker.account == account,
                    let plan = indexed[marker.key], plan.hasDepartureAlarm(in: event)
                else { continue }
                matched.insert(plan.id)
            }
            return matched
        }
    #endif

    func busy(_ ranges: [ConflictWindow], in calendarIDs: [String], schedule: PhoneSchedule) throws -> [String] {
        guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else { throw DeviceFailure.denied }
        let store = EKEventStore()
        let calendars = calendarIDs.compactMap { store.calendar(withIdentifier: $0) }
        guard !calendars.isEmpty, calendars.count == calendarIDs.count else { throw DeviceFailure.unavailable }
        let account = schedule.key("")
        let buffers = Set(schedule.plans.filter { $0.kind == .busy }.map { schedule.key($0.id) })
        return ranges.compactMap { range in
            let related = Set(([range.id] + (range.related ?? [])).map { schedule.key($0) })
            let predicate = store.predicateForEvents(
                withStart: range.start.date, end: range.end.date, calendars: calendars)
            let overlap = store.events(matching: predicate).contains { event in
                guard event.status != .canceled, event.availability != .free,
                    event.startDate < range.end.date, event.endDate > range.start.date,
                    event.attendees?.contains(where: { $0.isCurrentUser && $0.participantStatus == .declined })
                        != true
                else { return false }
                if let marker = CalendarMarker(event.url), marker.account == account,
                    related.contains(marker.key) || buffers.contains(marker.key)
                {
                    return false
                }
                return true
            }
            return overlap ? range.id : nil
        }
    }
}
