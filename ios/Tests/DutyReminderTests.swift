#if STRIDE
    import EventKit
    import XCTest
    @testable import Stride

    final class DutyReminderTests: XCTestCase {
        func testAssignmentIdentityIsIndependentOfTitleOrderAndDeparture() throws {
            var card = PhoneFixture.schedule()
            card.plans[0].duties = ["Pucks", "Snacks"]
            card.plans[0].dutyIds = ["bring-pucks", "bring-snacks"]
            try card.validate()
            let before = card.assignments(for: card.plans[0])
            card.plans[0].duties = ["Fruit", "Pucks"]
            card.plans[0].dutyIds = ["bring-snacks", "bring-pucks"]
            card.plans[0].pack = PhoneFixture.now + 1_800_000
            try card.validate()
            let after = card.assignments(for: card.plans[0])
            XCTAssertEqual(before.map(\.key), after.map(\.key).reversed())
            XCTAssertNotEqual(before[1].due, after[0].due)
            card.plans[0].dutyIds = ["same", "same"]
            XCTAssertThrowsError(try card.validate())
            card.plans[0].dutyIds = ["missing"]
            XCTAssertThrowsError(try card.validate())
            card.plans[0].dutyIds = nil
            card.plans[0].duties = ["Pucks", "Pucks"]
            XCTAssertEqual(Set(card.assignments(for: card.plans[0]).map(\.key)).count, 2)
        }

        func testLinkedDutiesReplaceOnlyThePackingPrompt() throws {
            let card = PhoneFixture.schedule()
            let plan = card.plans[0]
            let assignment = try XCTUnwrap(card.assignments(for: plan).first)
            var settings = PhoneSettings()
            func notices() -> [PlanNotice.Kind] {
                card.notices(previous: nil, settings: settings, departures: [], now: PhoneFixture.now).map(\.kind)
            }
            XCTAssertEqual(notices(), [.pack, .leave])
            settings.reminders = DutyList(listID: "list", writer: UUID())
            settings.reminders?.links[assignment.key] = DutyList.Link(
                reminderID: "item", kind: plan.kind, start: plan.start, alarm: plan.pack)
            XCTAssertEqual(notices(), [.leave])
        }

        func testPartiallySyncedAndInactiveListsDoNotSuppressUncoveredTasks() throws {
            var card = PhoneFixture.schedule()
            card.plans[0].duties = ["Pucks", "Snacks"]
            let plan = card.plans[0]
            let assignments = card.assignments(for: plan)
            var settings = PhoneSettings()
            settings.reminders = DutyList(listID: "list", writer: UUID())
            settings.reminders?.links[assignments[0].key] = DutyList.Link(
                reminderID: "one", kind: plan.kind, start: plan.start, alarm: plan.pack, covered: true)
            settings.reminders?.links[assignments[1].key] = DutyList.Link(
                reminderID: "two", kind: plan.kind, start: plan.start, alarm: plan.pack, covered: false)
            func prompt() -> PlanNotice? {
                card.notices(previous: nil, settings: settings, departures: [], now: card.at)
                    .first { $0.kind == .pack }
            }
            XCTAssertEqual(card.localDuties(plan, settings: settings).map(\.title), ["Snacks"])
            XCTAssertFalse(try XCTUnwrap(prompt()).body.contains("Snacks"))
            let previous = prompt()?.duty
            settings.reminders?.active = false
            XCTAssertEqual(card.localDuties(plan, settings: settings).map(\.title), ["Pucks", "Snacks"])
            XCTAssertFalse(try XCTUnwrap(prompt()).body.contains("Pucks"))
            XCTAssertNotEqual(prompt()?.duty, previous)
        }

        #if targetEnvironment(simulator)
            func testLocalRemindersFollowMovesRespectCompletionAndLeaveLookalikesAlone() async throws {
                guard EKEventStore.authorizationStatus(for: .reminder) == .fullAccess else {
                    throw XCTSkip("Reminders access has not been granted to this simulator.")
                }
                let store = EKEventStore()
                let calendar = EKCalendar(for: .reminder, eventStore: store)
                calendar.title = "Test \(UUID().uuidString)"
                calendar.source = try XCTUnwrap(store.sources.first(where: { $0.sourceType == .local }))
                try store.saveCalendar(calendar, commit: true)
                defer { try? store.removeCalendar(calendar, commit: true) }
                let list = DutyList(listID: calendar.calendarIdentifier, writer: UUID())
                var card = PhoneFixture.schedule()
                card.plans[0].duties = ["Pucks", "Snacks"]
                card.plans[0].dutyIds = ["pucks", "snacks"]
                let keys = card.assignments(for: card.plans[0]).map(\.key)
                let first = try await DutyReminders.refresh(card, list: list)
                XCTAssertFalse(first.failed)
                XCTAssertEqual(first.list.links.count, 2)
                let pucksID = try XCTUnwrap(first.list.links[keys[0]]?.reminderID)
                let snacksID = try XCTUnwrap(first.list.links[keys[1]]?.reminderID)
                let edit = EKEventStore()
                let done = try XCTUnwrap(edit.calendarItem(withIdentifier: snacksID) as? EKReminder)
                done.isCompleted = true
                try edit.save(done, commit: true)
                let extra = EKReminder(eventStore: store)
                extra.title = "Pucks"
                extra.calendar = calendar
                try store.save(extra, commit: true)
                let extraID = extra.calendarItemIdentifier

                card.plans[0].duties = ["Warm-up pucks", "Fruit"]
                let revised = try XCTUnwrap(card.plans[0].pack) + 600_000
                card.plans[0].pack = revised
                let moved = try await DutyReminders.refresh(card, list: first.list)
                XCTAssertFalse(moved.failed)
                XCTAssertEqual(moved.list.links[keys[0]]?.reminderID, pucksID)
                let check = EKEventStore()
                let pucks = try XCTUnwrap(check.calendarItem(withIdentifier: pucksID) as? EKReminder)
                XCTAssertEqual(pucks.title, "Warm-up pucks")
                XCTAssertEqual(pucks.alarms?.count, 1)
                XCTAssertEqual(pucks.alarms?.first?.absoluteDate, revised.date)
                let snacks = try XCTUnwrap(check.calendarItem(withIdentifier: snacksID) as? EKReminder)
                XCTAssertEqual(snacks.title, "Snacks")
                XCTAssertTrue(snacks.isCompleted)

                card.plans[0].cancelled = true
                let cancelled = try await DutyReminders.refresh(card, list: moved.list)
                XCTAssertFalse(cancelled.failed)
                let final = EKEventStore()
                XCTAssertNil(final.calendarItem(withIdentifier: pucksID))
                XCTAssertNotNil(final.calendarItem(withIdentifier: snacksID))
                XCTAssertNotNil(final.calendarItem(withIdentifier: extraID))
            }
        #endif
    }
#endif
