import Foundation
import UserNotifications
import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

final class NotificationTests: XCTestCase {
    private let now = PhoneFixture.now

    private func queue(
        _ schedule: PhoneSchedule, previous: PhoneSchedule? = nil, settings: PhoneSettings = PhoneSettings(),
        at time: Int64? = nil, pending: [UNNotificationRequest] = []
    ) -> PlanNotifications.Queue {
        .init(
            schedule, previous: previous, settings: settings, departures: [], now: time ?? now, pending: pending)
    }

    #if STRIDE
        private func laterGame() -> PhoneSchedule {
            var schedule = PhoneFixture.schedule()
            let delay: Int64 = 4 * 86_400_000
            schedule.plans[0].start += delay
            schedule.plans[0].end += delay
            schedule.plans[0].leave? += delay
            schedule.plans[0].pack? += delay
            schedule.plans[0].dress? += delay
            schedule.plans[0].arrive? += delay
            return schedule
        }
    #endif

    func testCancellationReplacesMoveAndSurvivesNextUnchangedReadUntilReinstated() throws {
        let original = PhoneFixture.schedule()
        var moved = original
        moved.plans[0].place = "East rink"
        let notices = queue(moved, previous: original).notices
        let change = try XCTUnwrap(notices.first(where: { $0.kind == .change })).request
        #if STRIDE
            let leave = try XCTUnwrap(notices.first(where: { $0.kind == .leave })).request
        #else
            XCTAssertEqual(notices.map(\.kind), [.change])
        #endif
        let lines = change.content.body.components(separatedBy: "\n")
        XCTAssertEqual(change.content.title, "Rink changed")
        XCTAssertEqual(lines.count, 3)
        XCTAssertEqual(lines.first, "\(moved.plans[0].noticeWhen(moved.plans[0].start)), East rink")
        XCTAssertEqual(lines[1], "Was West rink")
        XCTAssertFalse(change.content.body.contains("·"))
        #if STRIDE
            XCTAssertTrue(lines.contains(where: { $0.hasPrefix("Leave ") }))
        #else
            XCTAssertFalse(change.content.body.contains("Leave "))
            XCTAssertTrue(lines.contains(where: { $0.hasPrefix("Dressed by ") }))
            XCTAssertEqual(change.content.categoryIdentifier, PlanNotice.directions)
        #endif
        XCTAssertFalse(change.content.body.contains("Owls"))
        XCTAssertFalse(queue(moved, previous: moved).removeDelivered(change))
        var cancelled = moved
        cancelled.plans[0].cancelled = true
        let update = queue(cancelled, previous: moved)
        XCTAssertTrue(update.removeDelivered(change))
        #if STRIDE
            XCTAssertTrue(update.removeDelivered(leave))
            XCTAssertTrue(update.removePending(leave))
        #endif
        let cancellation = try XCTUnwrap(update.notices.first).request
        XCTAssertFalse(queue(cancelled, previous: cancelled).removeDelivered(cancellation))
        let restored = queue(moved, previous: cancelled)
        XCTAssertTrue(restored.removeDelivered(cancellation))
        let back = try XCTUnwrap(restored.notices.first(where: { $0.kind == .change }))
        XCTAssertEqual(back.title, "Game back on")
        XCTAssertTrue(back.body.contains("East rink"))
        XCTAssertFalse(back.body.contains("Was "))
        XCTAssertTrue(queue(cancelled, previous: cancelled, at: moved.plans[0].end).removeDelivered(cancellation))
        var deleted = cancelled
        deleted.plans = []
        XCTAssertTrue(queue(deleted, previous: cancelled).removeDelivered(cancellation))
    }

    func testOneFormOfADayAndATimeSaysTheZoneOnlyForARinkFarAway() throws {
        var plan = PhoneFixture.schedule().plans[0]
        plan.start = 1_800_006_000_000  // Fri Jan 15, 2027, 1:40 AM in Los Angeles
        plan.place = "Kraken Community Iceplex, Rink 2"
        let home = try XCTUnwrap(TimeZone(identifier: "America/Los_Angeles"))
        XCTAssertEqual(plan.noticeWhen(plan.start, phone: home), "Fri Jan 15, 1:40 AM")
        let east = try XCTUnwrap(TimeZone(identifier: "America/New_York"))
        XCTAssertEqual(plan.noticeWhen(plan.start, phone: east), "Fri Jan 15, 1:40 AM PST")
        XCTAssertEqual(RinkWords.place(plan.place), "Iceplex, Rink 2")
        XCTAssertEqual(RinkWords.former("Iceplex Rink 1", now: plan.place), "Rink 1")
        XCTAssertEqual(RinkWords.place("Pineglass Arena Rink 2"), "Pineglass Arena, Rink 2")
    }

    func testAChangeToTheEndTimeShowsTheNewFinishFirstAndKeepsTheGamePrivate() throws {
        let original = PhoneFixture.schedule()
        var later = original
        later.plans[0].end += 900_000
        let plan = later.plans[0]
        let changes = queue(later, previous: original).notices.filter { $0.kind == .change }
        XCTAssertEqual(changes.count, 1)
        let change = try XCTUnwrap(changes.first)
        let lines = change.body.components(separatedBy: "\n")
        XCTAssertEqual(change.title, "Game end changed")
        XCTAssertTrue(lines.first?.contains("ends \(plan.noticeClock(plan.end))") == true)
        XCTAssertEqual(lines.dropFirst().first, "Was \(plan.noticeClock(original.plans[0].end))")
        XCTAssertFalse(change.body.contains(plan.title))
        XCTAssertFalse(queue(later, previous: later).notices.contains { $0.kind == .change })
    }

    #if RALLY
        func testLegacyTripDoesNotScheduleDepartureOrHideTeamDeadlineChanges() throws {
            let current = PhoneFixture.schedule()
            var body = try XCTUnwrap(
                JSONSerialization.jsonObject(with: JSONEncoder().encode(current)) as? [String: Any])
            var plans = try XCTUnwrap(body["plans"] as? [[String: Any]])
            let start = current.plans[0].start
            let personal = ["pack", "leave", "arrive", "headHome", "back"]
            for (offset, key) in personal.enumerated() { plans[0][key] = start - Int64(5 - offset) * 60_000 }
            body["plans"] = plans
            let legacy = try JSONDecoder().decode(PhoneSchedule.self, from: JSONSerialization.data(withJSONObject: body))
            try legacy.validate()
            let encoded = try XCTUnwrap(
                JSONSerialization.jsonObject(with: JSONEncoder().encode(legacy.plans[0])) as? [String: Any])
            XCTAssertTrue(Set(personal).isDisjoint(with: encoded.keys))
            XCTAssertTrue(queue(legacy, previous: current).notices.isEmpty)
            var changed = legacy
            changed.plans[0].dress? -= 8 * 60_000
            let updates = queue(changed, previous: legacy).notices
            XCTAssertEqual(updates.map(\.kind), [.change])
            let notice = try XCTUnwrap(updates.first)
            XCTAssertTrue(notice.body.hasPrefix("Dressed by "))
            XCTAssertTrue(notice.body.contains("\nWas "))
            XCTAssertFalse(notice.body.contains("Leave "))
            XCTAssertTrue(notice.directions)
        }

        func testPartialReadKeepsTeamAlertsAndRetiresOnlyPersonalOnes() {
            let schedule = PhoneFixture.schedule()
            let key = schedule.key(schedule.plans[0].id)
            var settings = PhoneSettings(lastRead: now, alerts: true)
            settings.noticeRoutes = schedule.routes(for: [key], settings: settings, now: now)
            var partial = schedule
            partial.plans = []
            partial.incomplete = [.game]
            let held = queue(partial, previous: schedule, settings: settings)
            let team = PlanNotice(key: key, kind: .change, title: "Game moved", body: "").request
            XCTAssertFalse(held.removePending(team))
            XCTAssertFalse(held.removeDelivered(team))
            XCTAssertNotNil(held.routes(delivered: [team])[key])
            for id in ["hockey.leave." + key, "hockey.pack." + key, "wake.test"] {
                let old = UNNotificationRequest(identifier: id, content: team.content, trigger: nil)
                XCTAssertTrue(held.removePending(old))
                XCTAssertTrue(held.removeDelivered(old))
            }
            XCTAssertEqual(Set(PlanNotice.categories().map(\.identifier)), ["directions", "change"])
        }
    #else
        func testTeamDressAndGoalieChangesMoveTheTripButLocalEditsDoNotAlert() throws {
            var first = PhoneFixture.schedule()
            first.refresh = "{\"drive\":25}"
            var edited = first
            edited.plans[0].leave? -= 5 * 60_000
            edited.refresh = "{\"drive\":30}"
            XCTAssertFalse(queue(edited, previous: first).notices.contains { $0.kind == .change })
            var earlier = edited
            earlier.plans[0].dress? -= 8 * 60_000
            earlier.plans[0].leave? -= 8 * 60_000
            let update = queue(earlier, previous: edited).notices
            let change = try XCTUnwrap(update.first { $0.kind == .change })
            let plan = earlier.plans[0]
            let leave = try XCTUnwrap(plan.leave)
            XCTAssertEqual(update.first { $0.kind == .leave }?.time, leave)
            XCTAssertTrue(change.body.hasPrefix("Leave \(plan.noticeStep(leave))\nWas "))
            let dress = try XCTUnwrap(plan.dress)
            XCTAssertTrue(change.body.contains("Dressed by \(plan.noticeStep(dress))"))
            XCTAssertEqual(plan.start, first.plans[0].start)
            var goalie = earlier
            goalie.plans[0].leave? -= 15 * 60_000
            XCTAssertTrue(queue(goalie, previous: earlier).notices.contains { $0.kind == .change })
            goalie.plans[0].confirmed = false
            XCTAssertFalse(queue(goalie, previous: earlier).notices.contains { $0.kind == .change })
        }

        func testFutureDepartureKeepsExactRouteButNeverOpensMapsFromExpiredDetails() throws {
            let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: folder) }
            let store = PhoneStore(folder: folder)
            let schedule = laterGame()
            try schedule.validate()
            let plan = schedule.plans[0]
            let notices = queue(schedule)
            let departure = try XCTUnwrap(notices.notices.first(where: { $0.kind == .leave }))
            let time = try XCTUnwrap(departure.time)
            XCTAssertGreaterThan(time, schedule.expires)
            XCTAssertFalse(departure.directions)
            XCTAssertFalse(departure.body.contains(plan.place))
            XCTAssertFalse(departure.request.content.userInfo.description.contains(PhoneFixture.guild))
            var settings = PhoneSettings(lastRead: now, alerts: true)
            settings.noticeRoutes = notices.routes(delivered: [])
            let encoded = String(decoding: try JSONEncoder().encode(settings), as: UTF8.self)
            for text in [plan.title, plan.place, "Bring pucks", "Light"] { XCTAssertFalse(encoded.contains(text)) }
            try store.save(schedule, at: now)
            try store.save(settings, for: schedule)
            let tap = NotificationAction(key: departure.key, action: PlanNotice.directions, check: nil, duty: nil)
            XCTAssertEqual(tap.target(in: store, at: now)?.plan?.place, plan.place)
            XCTAssertNil(store.card(at: time))
            let target = try XCTUnwrap(tap.target(in: store, at: time))
            XCTAssertNil(target.plan)
            XCTAssertEqual(target.route.destination(for: tap, now: time), plan.destination)
            XCTAssertNil(tap.target(in: store, at: now - 300_001))
            XCTAssertNil(tap.target(in: store, at: plan.end))
            XCTAssertNil(store.settings(schedule).noticeRoutes?[departure.key])
            XCTAssertNil(target.route.destination(for: tap, now: plan.end))

            store.disconnect(scope: schedule.scope, revoked: false, signedOut: false)
            XCTAssertNil(store.settings(schedule).noticeRoutes)
            XCTAssertTrue(store.settings(schedule).alerts)
            XCTAssertNil(tap.target(in: store, at: time))
            try store.save(settings, for: schedule)
            let other = PhoneFixture.schedule(scope: String(repeating: "c", count: 32))
            try store.save(other, at: now)
            XCTAssertNil(tap.target(in: store, at: now))
            store.disconnect(scope: other.scope, revoked: false, signedOut: true)
            store.clear()
            XCTAssertNil(store.settings(schedule).noticeRoutes)
        }

        func testPartialReadRetainsOutstandingAlertsUntilAnAuthoritativeDeletion() throws {
            let schedule = laterGame()
            let first = queue(schedule)
            let departure = try XCTUnwrap(first.notices.first(where: { $0.kind == .leave })).request
            var settings = PhoneSettings(lastRead: now, alerts: true)
            settings.noticeRoutes = first.routes(delivered: [])
            var partial = schedule
            partial.plans = []
            partial.incomplete = [.game]
            let held = queue(partial, previous: schedule, settings: settings, pending: [departure])
            XCTAssertFalse(held.removePending(departure))
            XCTAssertFalse(held.removeDelivered(departure))
            XCTAssertNotNil(held.routes(delivered: [])[departure.content.threadIdentifier])
            partial.incomplete = nil
            let removed = queue(partial, previous: schedule, settings: settings, pending: [departure])
            XCTAssertTrue(removed.removePending(departure))
            XCTAssertTrue(removed.removeDelivered(departure))
            XCTAssertTrue(removed.routes(delivered: []).isEmpty)
        }

        func testExplicitOneOffRemindersSurviveAlertQueueReplenishmentAndOverflowIsVisible() throws {
            var schedule = PhoneFixture.schedule()
            let plan = schedule.plans[0]
            schedule.plans = (0..<60).map { index in
                let offset = Int64(index) * 60_000
                return PhonePlan(
                    id: "game-\(index)", kind: .game, title: plan.title, place: plan.place,
                    start: plan.start + offset, end: plan.end + offset, zone: plan.zone, path: plan.path,
                    confirmed: true, include: true, cancelled: false, leave: (plan.leave ?? now) + offset)
            }
            let alarm = UNNotificationRequest(
                identifier: "wake.test", content: UNMutableNotificationContent(), trigger: nil)
            let result = queue(schedule, pending: [alarm])
            XCTAssertFalse(result.removePending(alarm))
            XCTAssertFalse(result.removeDelivered(alarm))
            XCTAssertTrue(result.overflow)
            XCTAssertEqual(result.notices.count, 56)
            XCTAssertEqual(result.notices.first?.time, plan.leave)
        }

        func testChangedUnansweredGameGetsOneImmediateAlertWithNewDirections() throws {
            var before = PhoneFixture.schedule()
            before.plans[0].confirmed = false
            before.plans[0].reply = PhoneFixture.reply
            var moved = before
            moved.plans[0].place = "East rink"
            moved.plans[0].reply = String(repeating: "d", count: 32)
            let notices = queue(moved, previous: before).notices
            XCTAssertEqual(notices.map(\.kind), [.change])
            XCTAssertTrue(try XCTUnwrap(notices.first).directions)
        }

        func testFutureAnswerSurvivesCardExpiryButNeverSuppliesAnExpiredOrReplacedRevision() throws {
            let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: folder) }
            let store = PhoneStore(folder: folder)
            var schedule = laterGame()
            schedule.plans[0].confirmed = false
            schedule.plans[0].reply = PhoneFixture.reply
            let plan = schedule.plans[0]
            let prepared = queue(schedule)
            let answer = try XCTUnwrap(prepared.notices.first(where: { $0.kind == .answer }))
            let time = try XCTUnwrap(answer.time)
            XCTAssertGreaterThan(time, schedule.expires)
            let tap = NotificationAction(key: answer.key, action: "in", check: answer.check, duty: nil)
            var settings = PhoneSettings(lastRead: now, alerts: true)
            settings.noticeRoutes = prepared.routes(delivered: [])
            try store.save(schedule, at: now)
            try store.save(settings, for: schedule)
            let target = try XCTUnwrap(tap.target(in: store, at: time))
            XCTAssertNil(target.plan)
            XCTAssertTrue(target.route.destination(for: tap, now: time)?.query?.contains("answer=in") == true)
            XCTAssertEqual(target.route.destination(for: tap, now: plan.start), plan.destination)
            let shown = queue(schedule, previous: schedule, settings: settings, at: time + 1)
            XCTAssertFalse(shown.removeDelivered(answer.request))
            XCTAssertTrue(shown.notices.isEmpty)
            schedule.plans[0].reply = String(repeating: "d", count: 32)
            let changed = queue(schedule, settings: settings, at: time + 1)
            XCTAssertTrue(changed.removeDelivered(answer.request))
            let revised = try XCTUnwrap(changed.routes(delivered: [])[answer.key])
            XCTAssertEqual(revised.destination(for: tap, now: time + 1), plan.destination)
            schedule.plans[0].reply = nil
            let answered = queue(schedule, settings: settings, at: time + 1)
            XCTAssertTrue(answered.removeDelivered(answer.request))
            XCTAssertTrue(answered.routes(delivered: [answer.request]).isEmpty)
            XCTAssertTrue(answered.removePending(answer.request))
        }

        func testSameLabelReassignmentDiscardsStaleDoneOrSnoozeAndHidesPrivateText() throws {
            var schedule = laterGame()
            schedule.plans[0].duties = ["Private name"]
            schedule.plans[0].dutyIds = ["prior"]
            let first = queue(schedule)
            let pack = try XCTUnwrap(first.notices.first(where: { $0.kind == .pack }))
            let time = try XCTUnwrap(pack.time) + 1
            XCTAssertFalse(pack.request.content.body.contains("Private name"))
            XCTAssertFalse(pack.request.content.userInfo.description.contains("Private name"))
            let fingerprint = try XCTUnwrap(pack.duty)
            let shown = queue(schedule, previous: schedule, at: time)
            XCTAssertFalse(shown.removeDelivered(pack.request))
            for snooze in [nil, time + 600_000] {
                var settings = PhoneSettings(lastRead: now, alerts: true)
                settings.duties[pack.key] = .init(fingerprint: fingerprint, snooze: snooze)
                settings.noticeRoutes = first.routes(delivered: [])
                let acknowledged = queue(schedule, previous: schedule, settings: settings, at: time)
                XCTAssertTrue(acknowledged.removeDelivered(pack.request))
                var other = schedule
                other.plans[0].dutyIds = ["replacement"]
                let changed = queue(other, previous: schedule, settings: settings, at: time)
                XCTAssertTrue(changed.removeDelivered(pack.request))
                let next = try XCTUnwrap(changed.notices.first(where: { $0.kind == .pack }))
                XCTAssertNotEqual(next.duty, fingerprint)
                XCTAssertNil(next.time)
                other.plans[0].duties = nil
                other.plans[0].dutyIds = nil
                let handoff = queue(other, previous: schedule, settings: settings, at: time)
                XCTAssertTrue(handoff.removeDelivered(pack.request))
                XCTAssertTrue(handoff.removePending(pack.request))
            }
        }

        func testUpgradeMigratesCompletionOnlyWhenTheActualAssignmentIsUnchanged() throws {
            var first = PhoneFixture.schedule()
            first.plans[0].dutyIds = ["prior"]
            let plan = first.plans[0]
            let key = first.key(plan.id)
            var old = PhoneSettings()
            let labelOnly = first.legacyDutyKey(plan, settings: old)
            old.duties[key] = .init(fingerprint: labelOnly, snooze: nil)
            var unchanged = old
            first.migrateChecks(from: first, settings: &unchanged)
            XCTAssertEqual(unchanged.duties[key]?.fingerprint, first.dutyKey(plan))
            XCTAssertFalse(
                queue(first, previous: first, settings: unchanged).notices.contains { $0.kind == .pack })
            var reassigned = first
            reassigned.plans[0].dutyIds = ["next"]
            reassigned.migrateChecks(from: first, settings: &old)
            XCTAssertEqual(old.duties[key]?.fingerprint, labelOnly)
            XCTAssertTrue(queue(reassigned, previous: first, settings: old).notices.contains { $0.kind == .pack })
        }

        func testSkateAlertUsesNoPairNameOrOutingCountAndClearsAfterReset() throws {
            var schedule = PhoneFixture.schedule()
            schedule.skates = [
                .init(id: "pair", name: "My private pair", count: 23, interval: 20, dueKey: PhoneFixture.reply)
            ]
            let key = try XCTUnwrap(schedule.duePairs.keys.first)
            let alert = PlanNotice.sharpening(key: key, revision: PhoneFixture.reply).request
            XCTAssertFalse(alert.content.body.contains("private"))
            XCTAssertFalse(alert.content.body.contains("23"))
            XCTAssertFalse(queue(schedule).removeDelivered(alert))
            schedule.skates = []
            XCTAssertTrue(queue(schedule).removeDelivered(alert))
        }
    #endif
}
