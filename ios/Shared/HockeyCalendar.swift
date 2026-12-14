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
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
            let scope = items.first(where: { $0.name == "hockey" })?.value,
            let key = items.first(where: { $0.name == "plan" })?.value,
            let owner = items.first(where: { $0.name == "writer" })?.value,
            let writer = UUID(uuidString: owner)
        else { return nil }
        self.account = scope
        self.key = key
        self.writer = writer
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

    func updateAlarm(_ event: EKEvent, previous: Int64?) -> Int64? {
        let wanted = kind == .busy ? nil : leave.map { ($0 - start) / 1000 }
        if let previous, previous != wanted,
            let alarm = event.alarms?.first(where: {
                $0.absoluteDate == nil && $0.relativeOffset == Double(previous)
            })
        {
            event.removeAlarm(alarm)
        }
        guard let wanted else { return nil }
        let alreadySet =
            event.alarms?.contains(where: {
                $0.absoluteDate == nil && $0.relativeOffset == Double(wanted)
            }) ?? false
        if alreadySet { return previous == wanted ? wanted : nil }
        event.addAlarm(EKAlarm(relativeOffset: Double(wanted)))
        return wanted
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

    func refresh(_ schedule: PhoneSchedule, destination: CalendarDestination, removing: Bool = false) throws
        -> CalendarUpdate
    {
        guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else { throw DeviceFailure.denied }
        let store = EKEventStore()
        guard let calendar = store.calendar(withIdentifier: destination.calendarID),
            calendar.allowsContentModifications
        else { throw DeviceFailure.unavailable }

        let predicate = store.predicateForEvents(
            withStart: (schedule.from - 2 * 86_400_000).date, end: (schedule.to + 3 * 86_400_000).date,
            calendars: [calendar])
        let account = schedule.key("")
        var indexed: [String: [EKEvent]] = [:]
        for event in store.events(matching: predicate) {
            guard let marker = CalendarMarker(event.url), marker.account == account else { continue }
            // Stride, Rally and installations on other devices each have a different writer.
            guard removing || marker.writer == destination.writer else { throw DeviceFailure.managed }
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
                guard link.start >= schedule.at else {
                    result.destination.links[key] = nil
                    continue
                }
                if !removing && plan == nil {
                    guard (schedule.from..<schedule.to).contains(link.start),
                        schedule.incomplete?.contains(link.kind) != true
                    else { continue }
                }
            }
            let marker = CalendarMarker(schedule: schedule, key: key, writer: destination.writer)
            let candidates = indexed[key] ?? []
            let saved = link.flatMap { store.event(withIdentifier: $0.eventID) }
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
                    try store.remove(event, span: .thisEvent)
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
                if let leave = plan.leave,
                    event.alarms?.contains(where: {
                        $0.absoluteDate == nil && $0.relativeOffset == Double((leave - plan.start) / 1000)
                    }) == true
                {
                    result.departures.insert(plan.id)
                }
            } catch {
                result.failed = true
            }
        }
        return result
    }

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
                guard !event.isAllDay, event.status != .canceled, event.availability != .free,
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
