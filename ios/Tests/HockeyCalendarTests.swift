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

    #if targetEnvironment(simulator)
        // Never touch an account calendar or request access from a unit-test host. Run the
        // full lifecycle on an isolated simulator with an existing calendar grant.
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
            let first = try await service.refresh(schedule, destination: destination)
            XCTAssertFalse(first.failed)
            XCTAssertEqual(first.departures, [plan.id])
            let id = try XCTUnwrap(first.destination.links[key]?.eventID)
            let event = try XCTUnwrap(store.event(withIdentifier: id))
            XCTAssertEqual(event.title, plan.title)
            XCTAssertEqual(event.alarms?.map(\.relativeOffset), [-3900])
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
            schedule.plans[0].leave = try XCTUnwrap(plan.leave) + 1_800_000
            let moved = try await service.refresh(schedule, destination: first.destination)
            XCTAssertFalse(moved.failed)
            XCTAssertEqual(moved.destination.links[key]?.eventID, id)
            let verification = EKEventStore()
            let updated = try XCTUnwrap(verification.event(withIdentifier: id))
            XCTAssertEqual(updated.notes, "Personal note")
            XCTAssertEqual(updated.startDate, schedule.plans[0].start.date)
            XCTAssertEqual(updated.alarms?.map(\.relativeOffset).sorted(), [-3900, -300])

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
