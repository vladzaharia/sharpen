import EventKit
import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

final class HockeyCalendarTests: XCTestCase {
    func testMarkerDoesNotDiscloseAccountPlanOrDestination() throws {
        let schedule = PhoneFixture.schedule()
        let writer = UUID()
        let key = schedule.key(PhoneFixture.game)
        let marker = CalendarMarker(schedule: schedule, key: key, writer: writer)
        let restored = try XCTUnwrap(CalendarMarker(marker.url))
        XCTAssertEqual(restored.key, key)
        XCTAssertEqual(restored.writer, writer)
        XCTAssertNotEqual(restored.account, schedule.scope)
        XCTAssertFalse(marker.url.absoluteString.contains(PhoneFixture.guild))
        XCTAssertFalse(marker.url.absoluteString.contains(PhoneFixture.game))
        XCTAssertFalse(marker.url.absoluteString.contains("Owls"))
        XCTAssertNil(CalendarMarker(Product.current.home))
        XCTAssertNotEqual(
            key, PhoneFixture.schedule(scope: String(repeating: "e", count: 32)).key(PhoneFixture.game))
    }

    func testBusyBlocksNeedEveryContributingSourceBeforeRemoval() {
        var schedule = PhoneFixture.schedule()
        let start = schedule.plans[0].start
        let busy = CalendarDestination.Link(eventID: "travel", kind: .busy, start: start, alarm: nil)
        let game = CalendarDestination.Link(eventID: "game", kind: .game, start: start, alarm: nil)
        XCTAssertTrue(busy.canRemoveIfMissing(from: schedule))
        schedule.incomplete = [.ice]
        XCTAssertFalse(busy.canRemoveIfMissing(from: schedule))
        XCTAssertTrue(game.canRemoveIfMissing(from: schedule))
        schedule.incomplete = [.game]
        XCTAssertFalse(busy.canRemoveIfMissing(from: schedule))
        XCTAssertFalse(game.canRemoveIfMissing(from: schedule))
    }

    func testCalendarAndReminderTapsResolveOnlyWithinTheCurrentCard() throws {
        let product = Product.current
        let schedule = PhoneFixture.schedule()
        let plan = schedule.plans[0]
        let now = schedule.at
        let card = PhoneStore.Card(schedule: schedule, received: now)
        let marker = CalendarMarker(schedule: schedule, key: schedule.key(plan.id), writer: UUID())
        let calendar = product.publicURL(product.calendar)
        func resolve(_ url: URL, card: PhoneStore.Card? = card, at instant: Int64 = now) -> URL? {
            CalendarMarker.destination(for: url, card: card, at: instant)
        }
        XCTAssertEqual(resolve(marker.url), plan.destination)
        var android = try XCTUnwrap(URLComponents(url: marker.url, resolvingAgainstBaseURL: false))
        android.queryItems = android.queryItems?.reversed().map {
            $0.name == "writer" ? URLQueryItem(name: $0.name, value: $0.value?.lowercased()) : $0
        }
        XCTAssertEqual(resolve(try XCTUnwrap(android.url)), plan.destination)
        XCTAssertEqual(resolve(marker.url, card: nil), calendar)
        XCTAssertEqual(resolve(marker.url, at: plan.end), calendar)
        XCTAssertEqual(resolve(marker.url, at: schedule.expires), calendar)
        var missing = schedule
        missing.plans.removeAll()
        XCTAssertEqual(resolve(marker.url, card: .init(schedule: missing, received: now)), calendar)
        let switched = PhoneFixture.schedule(scope: String(repeating: "b", count: 32))
        XCTAssertEqual(resolve(marker.url, card: .init(schedule: switched, received: now)), calendar)
        let extra = marker.url.appending(queryItems: [.init(name: "answer", value: "out")])
        XCTAssertEqual(resolve(extra), calendar)
        let duplicate = marker.url.appending(queryItems: [.init(name: "plan", value: "fake")])
        XCTAssertEqual(resolve(duplicate), calendar)
        android.path = product.root
        XCTAssertEqual(resolve(try XCTUnwrap(android.url)), calendar)
        android.host = "untrusted.invalid"
        XCTAssertNil(resolve(try XCTUnwrap(android.url)))
        XCTAssertEqual(resolve(try XCTUnwrap(plan.destination)), plan.destination)
        #if STRIDE
            let duty = try XCTUnwrap(schedule.assignments(for: plan).first)
            let task = CalendarMarker(schedule: schedule, key: duty.key, writer: UUID())
            XCTAssertEqual(resolve(task.url), plan.destination)
        #endif
    }

    #if targetEnvironment(simulator)
        // Never touch an account calendar or request access from a unit-test host. Run the
        // full lifecycle on an isolated simulator with an existing calendar grant.
        @MainActor
        func testResetRecoversOnlyThisWritersSavedMarkersAndProtectsPersonalEvents() async throws {
            guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else {
                throw XCTSkip("Calendar access is not granted to this simulator.")
            }
            let store = EKEventStore()
            let calendar = EKCalendar(for: .event, eventStore: store)
            calendar.title = "Reset test \(UUID().uuidString)"
            calendar.source = try XCTUnwrap(store.sources.first(where: { $0.sourceType == .local }))
            try store.saveCalendar(calendar, commit: true)
            defer { try? store.removeCalendar(calendar, commit: true) }
            let id = try XCTUnwrap(calendar.calendarIdentifier)
            let service = HockeyCalendar()
            let schedule = PhoneFixture.schedule()
            let plan = schedule.plans[0]
            let key = schedule.key(plan.id)
            let destination = CalendarDestination(calendarID: id, writer: UUID(), detailed: true)
            let first = try await service.refresh(schedule, destination: destination)
            let eventID = try XCTUnwrap(first.destination.links[key]?.eventID)
            let managed = try XCTUnwrap(store.event(withIdentifier: eventID))
            managed.notes = "Personal note"
            try store.save(managed, span: .thisEvent)
            let personal = EKEvent(eventStore: store)
            personal.calendar = calendar
            plan.populate(personal, detailed: true)
            try store.save(personal, span: .thisEvent)
            let personalID = try XCTUnwrap(personal.eventIdentifier)
            // Both identifiers changed. The stale event ID even resolves to a personal copy.
            var missing = CalendarDestination(
                calendarID: UUID().uuidString, writer: destination.writer, detailed: true, active: false)
            missing.links[key] = .init(eventID: personalID, kind: plan.kind, start: plan.start, alarm: -3900)
            let foreign = CalendarDestination(
                calendarID: missing.calendarID, writer: UUID(), detailed: true, active: false, links: missing.links
            )
            for prior in [nil, foreign] {
                do {
                    _ = try await service.select(
                        calendarID: id, detailed: false, previous: prior, schedule: schedule)
                    XCTFail("No access to another installation's writer.")
                } catch DeviceFailure.managed {}
            }
            let selected = try await service.select(
                calendarID: id, detailed: false, previous: missing, schedule: schedule)
            XCTAssertTrue(selected.active)
            XCTAssertEqual(selected.writer, destination.writer)
            XCTAssertEqual(selected.links[key]?.eventID, eventID)
            let refreshed = try await service.refresh(schedule, destination: selected)
            XCTAssertFalse(refreshed.failed)
            let saved = EKEventStore()
            let updated = try XCTUnwrap(saved.event(withIdentifier: eventID))
            XCTAssertEqual(updated.notes, "Personal note")
            XCTAssertEqual(updated.title, plan.kind.genericTitle)
            let removed = try await service.refresh(schedule, destination: refreshed.destination, removing: true)
            XCTAssertFalse(removed.failed)
            XCTAssertTrue(removed.destination.links.isEmpty)
            let verification = EKEventStore()
            XCTAssertNil(verification.event(withIdentifier: eventID))
            XCTAssertEqual(verification.event(withIdentifier: personalID)?.title, plan.title)
        }

        @MainActor
        func testOwnedLocalCalendarMoveConflictsAndCancellation() async throws {
            guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else {
                throw XCTSkip("Calendar access is not granted to this simulator.")
            }
            let store = EKEventStore()
            let calendar = EKCalendar(for: .event, eventStore: store)
            calendar.title = "Test \(UUID().uuidString)"
            calendar.source = try XCTUnwrap(store.sources.first(where: { $0.sourceType == .local }))
            try store.saveCalendar(calendar, commit: true)
            defer { try? store.removeCalendar(calendar, commit: true) }
            let destination = CalendarDestination(
                calendarID: calendar.calendarIdentifier, writer: UUID(), detailed: true)
            let service = HockeyCalendar()
            var schedule = PhoneFixture.schedule()
            let plan = schedule.plans[0]
            let key = schedule.key(plan.id)
            // A previous installation's history cannot block a fresh writer.
            let past = EKEvent(eventStore: store)
            past.calendar = calendar
            past.title = "History"
            past.startDate = (schedule.at - 7_200_000).date
            past.endDate = (schedule.at - 3_600_000).date
            past.url = CalendarMarker(schedule: schedule, key: schedule.key("prior"), writer: UUID()).url
            try store.save(past, span: .thisEvent)
            let first = try await service.refresh(schedule, destination: destination)
            XCTAssertFalse(first.failed)
            let id = try XCTUnwrap(first.destination.links[key]?.eventID)
            let event = try XCTUnwrap(store.event(withIdentifier: id))
            XCTAssertEqual(event.title, plan.title)
            #if STRIDE
                let source = first.destination
                XCTAssertEqual(first.departures, [plan.id])
                let alarms = await service.existingDepartures(schedule, excluding: [], now: schedule.at)
                XCTAssertEqual(alarms, [plan.id])
                XCTAssertEqual(event.alarms?.map(\.relativeOffset), [-3900])
            #else
                XCTAssertTrue(first.departures.isEmpty)
                XCTAssertNil(first.destination.links[key]?.alarm)
                XCTAssertTrue(event.alarms?.isEmpty != false)
                // Simulate a prior version of this writer that set a personal alarm.
                var source = first.destination
                source.links[key] = .init(eventID: id, kind: plan.kind, start: plan.start, alarm: -3900)
                event.addAlarm(EKAlarm(relativeOffset: -3900))
            #endif
            event.notes = "Personal note"
            event.addAlarm(EKAlarm(relativeOffset: -300))
            try store.save(event, span: .thisEvent)
            let lookalike = EKEvent(eventStore: store)
            lookalike.calendar = calendar
            plan.populate(lookalike, detailed: true)
            try store.save(lookalike, span: .thisEvent)
            let personalID = try XCTUnwrap(lookalike.eventIdentifier)

            let range = ConflictWindow(id: plan.id, start: plan.start - 600_000, end: plan.end)
            let selected = [destination.calendarID]
            let conflict = try await service.busy([range], in: selected, schedule: schedule)
            XCTAssertEqual(conflict, [plan.id])
            lookalike.startDate = plan.end.date
            lookalike.endDate = (plan.end + 3_600_000).date
            try store.save(lookalike, span: .thisEvent)
            let own = try await service.busy([range], in: selected, schedule: schedule)
            XCTAssertTrue(own.isEmpty)

            let otherWriter = CalendarDestination(
                calendarID: destination.calendarID, writer: UUID(), detailed: true)
            do {
                _ = try await service.refresh(schedule, destination: otherWriter)
                XCTFail("A second app cannot take over an existing writer.")
            } catch DeviceFailure.managed {}

            schedule.plans[0].start += 1_800_000
            schedule.plans[0].end += 1_800_000
            #if STRIDE
                schedule.plans[0].leave = try XCTUnwrap(plan.leave) + 1_800_000
            #endif
            let moved = try await service.refresh(schedule, destination: source)
            XCTAssertFalse(moved.failed)
            XCTAssertEqual(moved.destination.links[key]?.eventID, id)
            let verification = EKEventStore()
            let updated = try XCTUnwrap(verification.event(withIdentifier: id))
            XCTAssertEqual(updated.notes, "Personal note")
            XCTAssertEqual(updated.startDate, schedule.plans[0].start.date)
            #if STRIDE
                XCTAssertEqual(updated.alarms?.map(\.relativeOffset).sorted(), [-3900, -300])
            #else
                XCTAssertNil(moved.destination.links[key]?.alarm)
                XCTAssertEqual(updated.alarms?.map(\.relativeOffset), [-300])
            #endif

            var tentative = schedule
            tentative.plans[0].confirmed = false
            let unconfirmed = try await service.refresh(tentative, destination: moved.destination)
            let afterChange = EKEventStore()
            let untouched = try XCTUnwrap(afterChange.event(withIdentifier: id))
            withExtendedLifetime(afterChange) {
                XCTAssertEqual(untouched.alarms?.map(\.relativeOffset), [-300])
            }
            XCTAssertTrue(unconfirmed.departures.isEmpty)
            #if STRIDE
                let remaining = await service.existingDepartures(schedule, excluding: [], now: schedule.at)
                XCTAssertTrue(remaining.isEmpty)
            #endif

            let unavailable = EKEvent(eventStore: store)
            unavailable.title = "Private all-day block"
            unavailable.calendar = calendar
            unavailable.isAllDay = true
            unavailable.startDate = Calendar.current.startOfDay(for: plan.start.date)
            unavailable.endDate = Calendar.current.date(byAdding: .day, value: 1, to: unavailable.startDate)
            try store.save(unavailable, span: .thisEvent)
            let blockedDay = try await service.busy([range], in: selected, schedule: schedule)
            XCTAssertEqual(blockedDay, [plan.id])

            var partial = schedule
            partial.plans.removeAll()
            partial.incomplete = [.game]
            let unchanged = try await service.refresh(partial, destination: moved.destination)
            XCTAssertEqual(unchanged.destination.links[key]?.eventID, id)

            schedule.plans[0].cancelled = true
            let cancelled = try await service.refresh(schedule, destination: unchanged.destination)
            XCTAssertTrue(cancelled.destination.links.isEmpty)
            let finalStore = EKEventStore()
            XCTAssertNil(finalStore.event(withIdentifier: id))
            XCTAssertNotNil(finalStore.event(withIdentifier: personalID))
        }
    #endif
}
