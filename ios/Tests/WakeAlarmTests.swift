#if STRIDE
    import UserNotifications
    import XCTest
    @testable import Stride

    final class WakeAlarmTests: XCTestCase {
        func testOnlyExplicitCurrentConfirmedIceGetsAnAlarm() throws {
            var plan = PhoneFixture.plan()
            let now = PhoneFixture.now
            XCTAssertThrowsError(try WakeAlarm(plan: plan, time: now, now: now))
            XCTAssertThrowsError(try WakeAlarm(plan: plan, time: plan.start, now: now))
            plan.confirmed = false
            XCTAssertThrowsError(try WakeAlarm(plan: plan, time: now + 60_000, now: now))
            plan.confirmed = true
            plan.cancelled = true
            XCTAssertThrowsError(try WakeAlarm(plan: plan, time: now + 60_000, now: now))
        }

        func testDeliveredWakeReminderExpiresOnCancellationButNotOnAPartialRead() {
            var schedule = PhoneFixture.schedule()
            let plan = schedule.plans[0]
            let content = UNMutableNotificationContent()
            content.userInfo = ["plan": schedule.key(plan.id)]
            let reminder = UNNotificationRequest(identifier: "wake.test", content: content, trigger: nil)
            let unrelated = UNNotificationRequest(identifier: "other", content: content, trigger: nil)
            XCTAssertFalse(WakeAlarm.obsoleteDelivery(reminder, schedule: schedule, now: schedule.at))
            XCTAssertTrue(WakeAlarm.obsoleteDelivery(reminder, schedule: schedule, now: plan.end))
            schedule.plans[0].cancelled = true
            XCTAssertTrue(WakeAlarm.obsoleteDelivery(reminder, schedule: schedule, now: schedule.at))
            XCTAssertFalse(WakeAlarm.obsoleteDelivery(unrelated, schedule: schedule, now: schedule.at))
            schedule.plans = []
            schedule.incomplete = [.game]
            XCTAssertFalse(WakeAlarm.obsoleteDelivery(reminder, schedule: schedule, now: schedule.at))
            schedule.incomplete = nil
            XCTAssertTrue(WakeAlarm.obsoleteDelivery(reminder, schedule: schedule, now: schedule.at))
        }

        func testWakeUpTracksDepartureUntilCancelledWithoutMovingAnElapsedAlarm() throws {
            var schedule = PhoneFixture.schedule()
            let plan = schedule.plans[0]
            let leave = try XCTUnwrap(plan.leave)
            let time = leave - 45 * 60_000
            let alarm = try WakeAlarm(plan: plan, time: time, now: schedule.at)
            schedule.plans[0].leave = leave + 30 * 60_000
            let moved = try XCTUnwrap(alarm.updated(plan: plan.id, schedule: schedule, now: schedule.at))
            XCTAssertEqual(moved.id, alarm.id)
            XCTAssertEqual(moved.time, time + 30 * 60_000)
            XCTAssertNil(alarm.updated(plan: plan.id, schedule: schedule, now: time))
            schedule.plans[0].cancelled = true
            XCTAssertNil(alarm.updated(plan: plan.id, schedule: schedule, now: schedule.at))
            schedule.plans = []
            schedule.incomplete = [.game]
            XCTAssertEqual(alarm.updated(plan: plan.id, schedule: schedule, now: schedule.at)?.time, time)
            schedule.incomplete = nil
            XCTAssertNil(alarm.updated(plan: plan.id, schedule: schedule, now: schedule.at))
        }
    }
#endif
