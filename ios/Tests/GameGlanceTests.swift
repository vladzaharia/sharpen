import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

final class GameGlanceTests: XCTestCase {
    let now = PhoneFixture.now

    func testHomeWidgetIsScopedByTeamAndExpires() throws {
        var schedule = PhoneFixture.schedule()
        schedule.plans[0].team = "Owls"
        schedule.plans[0].teamId = "team-1"
        var other = PhoneFixture.plan()
        other.start += 10 * 3_600_000
        other.end += 10 * 3_600_000
        other.teamId = "team-2"
        other.team = "Bears"
        schedule.plans.append(other)
        let card = schedule.glance(at: now)
        XCTAssertEqual(card.next(team: nil, at: now.date)?.team, "Owls")
        XCTAssertEqual(card.next(team: nil, at: schedule.plans[0].end.date)?.team, "Bears")
        XCTAssertEqual(card.next(team: "team-2", at: now.date)?.team, "Bears")
        XCTAssertNil(card.next(team: "removed-team", at: now.date))
        XCTAssertNil(card.next(team: "team-1", at: schedule.plans[0].end.date))
        XCTAssertNil(card.next(team: "team-2", at: schedule.expires.date))
        XCTAssertEqual(card.timeline(team: nil, now: now.date).last, schedule.expires.date)
        XCTAssertEqual(card.timeline(team: "removed-team", now: now.date), [now.date, schedule.expires.date])
    }

    func testActivityAndWidgetMinimizePrivateData() throws {
        var schedule = PhoneFixture.schedule()
        schedule.plans[0].bench = ["Private player"]
        schedule.plans[0].team = "Team name"
        schedule.plans[0].room = "Room 402"
        schedule.plans[0].spot = "Left wing"
        schedule.plans[0].reply = PhoneFixture.reply
        let card = schedule.glance(at: now)
        let stripped = String(decoding: try JSONEncoder().encode(card), as: UTF8.self)
        for value in [
            "Private player", "Left wing", "Room 402", "Bring pucks", "West rink", "Owls", PhoneFixture.reply,
            PhoneFixture.scope,
        ] {
            XCTAssertFalse(stripped.contains(value))
        }
        let game = try XCTUnwrap(card.games.first)
        XCTAssertEqual(game.key, schedule.key(PhoneFixture.game))
        let locked = game.lockScreen
        XCTAssertNil(locked.jersey)
        XCTAssertNil(locked.teamID)
        XCTAssertNil(locked.team)
        XCTAssertEqual(locked.duties, 0)
        XCTAssertEqual(locked.state, game.state)
        let activity = String(decoding: try JSONEncoder().encode(game.state), as: UTF8.self)
        XCTAssertFalse(activity.contains("Team name"))
        XCTAssertFalse(activity.contains("Light"))
        XCTAssertEqual(game.state.game, schedule.plans[0].destination)

        let plist = try PropertyListEncoder().encode(card)
        XCTAssertEqual(try PropertyListDecoder().decode(GlanceCard.self, from: plist).games, card.games)
    }

    func testOnlyUpcomingConfirmedPlansAppear() {
        for state in ["cancelled", "out", "past"] {
            var schedule = PhoneFixture.schedule()
            if state == "cancelled" { schedule.plans[0].cancelled = true }
            if state == "out" { schedule.plans[0].confirmed = false }
            let time = state == "past" ? schedule.plans[0].end : now
            XCTAssertTrue(schedule.glance(at: time).games.isEmpty)
            XCTAssertNil(schedule.plans[0].follow(checked: now, now: time, expires: schedule.expires))
        }
    }

    #if STRIDE
        func testHomeAndSpokenJerseyKeepTheRawShortcutValueAndRedactOnLock() throws {
            var schedule = PhoneFixture.schedule()
            for (value, label) in [
                ("dark", "Dark jersey"), ("light", "Light jersey"), ("Light jersey", "Light jersey"),
                ("Away whites", "Away whites"),
            ] {
                schedule.plans[0].jersey = value
                let game = try XCTUnwrap(schedule.glance(at: now).games.first)
                let jersey = try XCTUnwrap(HockeyJersey(game.jersey))
                XCTAssertEqual(jersey.label, label)
                XCTAssertEqual(jersey.value, value)
                XCTAssertNil(HockeyJersey(game.lockScreen.jersey))
            }
            XCTAssertNil(HockeyJersey("  "))
        }

        func testTripTransitionsAndCountdownStartAvoidDepartureAndDuty() throws {
            let schedule = PhoneFixture.schedule()
            let plan = schedule.plans[0]
            let card = schedule.glance(at: now)
            let game = try XCTUnwrap(card.games.first)
            XCTAssertEqual(game.jersey, plan.jersey)
            XCTAssertEqual(game.duties, 1)
            let state = try XCTUnwrap(plan.follow(checked: now, now: now, expires: schedule.expires))
            let timeline = card.timeline(team: nil, now: now.date)
            for moment in [plan.pack, plan.leave, plan.arrive, plan.dress, plan.start, plan.end] {
                XCTAssertTrue(timeline.contains(try XCTUnwrap(moment).date))
            }
            XCTAssertEqual(timeline, Set(timeline).sorted())
            XCTAssertEqual(state.countdown, try XCTUnwrap(plan.pack).date.addingTimeInterval(-600))
            XCTAssertEqual(state.stale, plan.start.date)
            XCTAssertNil(plan.follow(checked: now, now: plan.start, expires: schedule.expires))
            XCTAssertNil(plan.follow(checked: now, now: now, expires: plan.start - 1))
        }
    #else
        func testOnlyActiveRollCanGoLiveWithShortfallAndReview() throws {
            let schedule = PhoneFixture.schedule()
            var plan = schedule.plans[0]
            plan.roll = .init(expected: 12, arrived: 9, goalies: 1, missing: 3, active: false, short: 2)
            XCTAssertNil(plan.follow(checked: now, now: now, expires: schedule.expires))
            XCTAssertNil(plan.activity(checked: now)?.roll?.short)
            plan.roll = .init(expected: 12, arrived: 10, goalies: 1, missing: 2, active: true, short: 1)
            let current = try XCTUnwrap(plan.follow(checked: now, now: now, expires: schedule.expires))
            XCTAssertEqual(current.stale, now.date.addingTimeInterval(300))
            XCTAssertEqual(current.roll?.short, 1)
            XCTAssertEqual(current.roll?.arrived, 10)
            XCTAssertTrue(current.destination.absoluteString.hasSuffix("&tab=roll"))
            XCTAssertTrue(Product.current.accepts(current.destination))
        }
    #endif
}
