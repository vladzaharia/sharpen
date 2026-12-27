import SwiftUI
import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

final class GameGlanceTests: XCTestCase {
    let now = PhoneFixture.now

    func testCountdownRoundsUpToTheDeadlineAndNeverShowsSeconds() {
        guard #available(iOS 18.0, *) else { return }
        let deadline = Date(timeIntervalSince1970: 1_790_000_000)
        let range = deadline.addingTimeInterval(-7200)...deadline
        let display = GameDay.minuteTimer(range).locale(Locale(identifier: "en_US"))
        for (seconds, expected) in [
            (0.25, "1 minute"), (29, "1 minute"), (60, "1 minute"), (60.25, "2 minutes"),
            (570, "10 minutes"), (3_600, "60 minutes"), (3_601, "61 minutes"),
        ] {
            let actual = display.format(deadline.addingTimeInterval(-seconds))
            XCTAssertEqual(String(actual.characters), expected)
        }
    }

    func testClubUpdatesKeepPersonalBuffersAndTheSignedInDestination() throws {
        var schedule = PhoneFixture.schedule()
        var plan = schedule.plans[0]
        #if RALLY
            plan.captain = true
        #else
            plan.headHome = plan.end + 20 * 60_000
            plan.back = plan.end + 45 * 60_000
        #endif
        schedule.plans = [plan]
        let key = schedule.key(plan.id)
        let original = try XCTUnwrap(schedule.followedState(plan, now: now))
        let model = GameActivity(key: key, original: original)
        let local = GameActivity.ContentState(local: original)
        XCTAssertEqual(model.resolve(local), original)
        let packed = try JSONEncoder().encode(model).count + JSONEncoder().encode(local).count
        XCTAssertLessThan(packed, 4096)
        // Exactly the wire shape the server sends, including the real ActivityKit
        // default decoder (no per-app Date decoding strategy).
        let updated: [String: Any] = [
            "start": plan.start / 1000 + 600, "end": plan.end / 1000 + 900, "checked": now / 1000 + 1,
            "practice": false, "final": false, "zone": plan.zone, "rinkChanged": false,
            "dressMinutes": 15,
            "roll": ["active": true, "expected": 12, "missing": 3, "arrived": 9, "goalies": 1, "short": 1],
        ]
        func apply(_ fields: [String: Any]) throws -> GameActivity.Trip {
            let bytes = try JSONSerialization.data(withJSONObject: ["change": fields])
            return model.resolve(try JSONDecoder().decode(GameActivity.ContentState.self, from: bytes))
        }
        let moved = try apply(updated)
        XCTAssertEqual(moved.start, original.start.addingTimeInterval(600))
        XCTAssertEqual(moved.game, original.game)
        XCTAssertFalse(original.needsNewBaseline(since: original))
        XCTAssertNil(moved.currentRoll(at: moved.checked.addingTimeInterval(300)))
        var fields = updated
        fields["rinkChanged"] = true
        let revised = try apply(fields)
        XCTAssertNil(revised.leave)
        XCTAssertNil(revised.back)
        XCTAssertFalse(revised.directions)
        fields["rinkChanged"] = false
        fields["final"] = true
        let final = try apply(fields)
        XCTAssertNil(final.roll)
        XCTAssertNil(model.resolve(.init()).shortcut)
        XCTAssertNil(schedule.currentTrip(key: "different", now: now, live: moved))
        let shifted = schedule.currentTrip(key: key, now: plan.start, live: moved)
        #if RALLY
            XCTAssertNil(moved.pack)
            XCTAssertNil(moved.arrive)
            XCTAssertEqual(moved.dress, moved.start.addingTimeInterval(-15 * 60))
            XCTAssertEqual(revised.dress, moved.dress)
            XCTAssertEqual(moved.teamDay?.dressedBy, moved.widgetTime(try XCTUnwrap(moved.dress), relativeTo: moved.start))
            XCTAssertNil(final.teamDay?.dressedBy)
            XCTAssertNil(moved.driveMinutes)
            XCTAssertTrue(moved.needsNewBaseline(since: original))
            var shiftedGame = updated
            shiftedGame.removeValue(forKey: "dressMinutes")
            XCTAssertEqual(try apply(shiftedGame).dress, original.dress?.addingTimeInterval(600))
            XCTAssertEqual(moved.currentRoll(at: moved.checked)?.arrived, 9)
            XCTAssertEqual(revised.teamDay?.detail, "Rink changed")
            XCTAssertEqual(revised.shortcut, .team)
            XCTAssertEqual(shifted?.shortcut, .roll)
            XCTAssertEqual(final.shortcut, .wrap)
            fields["teamTask"] = "mvp"
            XCTAssertEqual(try apply(fields).teamDay?.headline, "Choose MVP")
            fields["teamTask"] = "complete"
            XCTAssertNil(try apply(fields).shortcut)
            fields["teamTask"] = "bench"
            fields["final"] = false
            fields["hasLineup"] = true
            let handedOff = try apply(fields)
            XCTAssertNil(handedOff.roll)
            XCTAssertEqual(handedOff.teamDay?.phase, .bench)
            XCTAssertEqual(handedOff.teamDay?.headline, "Roll call confirmed")
            XCTAssertEqual(handedOff.teamDay?.detail, "Review lineup")
        #else
            XCTAssertEqual(moved.dress, original.dress?.addingTimeInterval(300))
            XCTAssertEqual(moved.leave, original.leave?.addingTimeInterval(300))
            XCTAssertEqual(moved.pack, original.pack?.addingTimeInterval(300))
            XCTAssertEqual(moved.back, original.back?.addingTimeInterval(900))
            XCTAssertEqual(moved.driveMinutes, 25)
            XCTAssertTrue(moved.needsNewBaseline(since: original))
            XCTAssertNil(moved.roll)
            XCTAssertEqual(revised.gameDay?.shortcut, .game)
            XCTAssertEqual(final.gameDay?.next.target, .headHome)
            XCTAssertEqual(shifted?.gameDay?.next.target, .start)
        #endif
        schedule.plans[0].confirmed = false
        XCTAssertNil(schedule.currentTrip(key: key, now: plan.start, live: moved))
    }

    func testRegistrationNeverUploadsKitNamesTravelSettingsOrTheCalendar() throws {
        var schedule = PhoneFixture.schedule()
        #if RALLY
            schedule.plans[0].captain = true
        #endif
        schedule.refresh = "Private settings"
        let key = schedule.key(schedule.plans[0].id)
        let token = Data(repeating: 0xB1, count: 32)
        let valid = try XCTUnwrap(
            TripRegistration(schedule: schedule, key: key, activity: "one", token: token, now: now))
        let bytes = try JSONEncoder().encode(valid)
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
        let common: Set<String> = ["activity", "scope", "plan", "token", "start", "end", "until", "venue"]
        #if RALLY
            XCTAssertEqual(Set(body.keys), common.union(["teamView"]))
            XCTAssertEqual(body["teamView"] as? Bool, true)
            XCTAssertEqual(body["until"] as? Int64, schedule.plans[0].end / 1000 + 3600)
        #else
            XCTAssertEqual(Set(body.keys), common)
        #endif
        XCTAssertEqual(body["token"] as? String, String(repeating: "b1", count: 32))
        XCTAssertEqual(body["end"] as? Int64, schedule.plans[0].end / 1000)
        let text = String(decoding: bytes, as: UTF8.self)
        for forbidden in ["Private settings", "Owls", "West rink", "Light", "Bring pucks", "/apps/"] {
            XCTAssertFalse(text.contains(forbidden))
        }
        XCTAssertNil(TripRegistration(schedule: schedule, key: key, activity: "one", token: Data(), now: now))
        XCTAssertNil(TripRegistration(schedule: schedule, key: "other", activity: "one", token: token, now: now))
        schedule.plans[0].cancelled = true
        XCTAssertNil(TripRegistration(schedule: schedule, key: key, activity: "one", token: token, now: now))
    }

    #if RALLY
        func testCaptainAndAlternateTripRoutesAndFreshness() throws {
            var schedule = PhoneFixture.schedule()
            var plan = schedule.plans[0]
            plan.captain = true
            plan.roll = .init(expected: 12, arrived: 9, goalies: 1, missing: 3, active: true, short: 1, goaliesHere: 0)
            schedule.plans = [plan]
            let key = schedule.key(plan.id)
            let original = try XCTUnwrap(schedule.followedState(plan, now: now))
            XCTAssertTrue(original.stages.isEmpty)
            XCTAssertNil(original.leave)
            XCTAssertNil(original.arrive)
            let dress = try XCTUnwrap(plan.dress).date
            XCTAssertEqual(original.dress, dress)
            let deadline = try XCTUnwrap(original.teamDay?.dressedBy)
            XCTAssertEqual(deadline, original.widgetTime(dress, relativeTo: original.start))
            XCTAssertNotEqual(deadline, original.time(dress)) // Dressed Thursday for a Friday midnight game.
            XCTAssertNil(TeamDay(original, at: plan.start.date)?.dressedBy)
            XCTAssertEqual(schedule.glance(at: now).games.first?.state.dress, dress)
            XCTAssertNil(original.back)
            XCTAssertFalse(original.directions)
            XCTAssertEqual(original.countdown, (plan.start - 180 * 60_000).date)
            XCTAssertEqual(original.teamStages.map(\.phase), [.replies, .replies, .roll, .bench, .after])
            XCTAssertEqual(original.teamDay?.headline, "3 to reply")
            XCTAssertEqual(original.teamDay?.detail, "12 expected · 1 goalie")
            XCTAssertEqual(original.stale, (plan.end + 3_600_000).date)
            XCTAssertEqual(original.currentRoll(at: now.date.addingTimeInterval(299))?.short, 1)
            XCTAssertNil(original.currentRoll(at: now.date.addingTimeInterval(300)))
            XCTAssertEqual(original.teamStages[1].headline, "Check replies")
            XCTAssertNil(original.teamStages[1].stamp)
            for (time, shortcut, tab) in [
                (now, GameDay.Shortcut.team, "lineup"), (plan.start - 90 * 60_000, .roll, "roll"),
                (plan.start, .team, "lineup"), (plan.end, .wrap, "after"),
                (plan.end + 3_599_999, .wrap, "after"),
            ] {
                let destination = try XCTUnwrap(schedule.tripRoute(key: key, shortcut: shortcut, now: time))
                XCTAssertTrue(destination.absoluteString.hasSuffix("&tab=" + tab))
                XCTAssertTrue(Product.current.accepts(destination))
                XCTAssertTrue(destination.absoluteString.contains(PhoneFixture.game))
            }
            XCTAssertNil(schedule.tripRoute(key: key, shortcut: .wrap, now: plan.end + 3_600_000))
            schedule.plans[0].captain = nil
            XCTAssertNil(schedule.currentTrip(key: key, now: now, live: original))
            schedule.plans[0].captain = true
            schedule.plans[0].roll = nil
            let unknown = try XCTUnwrap(schedule.followedState(schedule.plans[0], now: try XCTUnwrap(plan.dress)))
            XCTAssertEqual(unknown.teamDay?.headline, "Check arrivals")
            XCTAssertEqual(unknown.shortcut, .roll)
        }

        func testOnlyFreshRinkChecksShowShortagesAndGoalieArrivals() throws {
            var plan = PhoneFixture.plan()
            plan.captain = true
            plan.roll = .init(expected: 12, arrived: 8, goalies: 1, missing: 2, active: true, short: 1, goaliesHere: 0)
            let checked = plan.start - 16 * 60_000
            let state = try XCTUnwrap(plan.activity(checked: checked))
            XCTAssertEqual(state.teamDay?.headline, "8 of 12 here")
            XCTAssertEqual(state.teamDay?.detail, "Goalie unmarked")
            XCTAssertEqual(state.teamDay?.chip, "8/12")
            XCTAssertEqual(state.teamStages.map(\.headline), [
                "8 of 12 here", "1 short to start", "Check arrivals", "Check team", "Review wrap-up",
            ])
            XCTAssertEqual(state.teamStages[1].chip, "1 short")
            XCTAssertEqual(state.teamStages[1].from, (plan.start - 15 * 60_000).date)
            XCTAssertEqual(state.teamStages[2].from, (checked + 300_000).date)
            XCTAssertEqual(state.teamStages[2].detail, "")
            XCTAssertNil(state.teamStages[2].stamp)
            plan.roll?.goaliesHere = 1
            XCTAssertEqual(plan.activity(checked: checked)?.teamStages[1].detail, "8 of 12 here · 1 goalie here")
            plan.roll?.short = nil
            XCTAssertFalse(try XCTUnwrap(plan.activity(checked: checked)).teamStages.contains {
                $0.headline.contains("short")
            })
            plan.roll = .init(expected: 8, arrived: 8, goalies: 0, missing: 0, active: true, short: 2)
            let all = try XCTUnwrap(plan.activity(checked: checked))
            XCTAssertEqual(all.shortcut, .roll)
            XCTAssertEqual(all.teamDay?.detail, "No goalie confirmed")
            XCTAssertEqual(plan.activity(checked: plan.start - 120 * 60_000)?.teamDay?.headline, "No goalie confirmed")
            let practice = GameActivity.Trip(
                game: all.game, directions: false, checked: all.checked, start: all.start, end: all.end,
                zone: all.zone, practice: true, captain: true, roll: all.roll)
            XCTAssertEqual(practice.teamDay?.detail, "")
            XCTAssertEqual(practice.teamStages[1].headline, "Check arrivals")
            XCTAssertNil(plan.activity(checked: plan.start)?.currentRoll(at: plan.start.date))
        }

        func testTeamHandoffLineupAndWrapUpCanFinishWithoutATrip() throws {
            let schedule = PhoneFixture.schedule()
            var plan = schedule.plans[0]
            plan.captain = true
            plan.teamTask = .bench
            plan.dress = nil
            let checked = plan.start - 60_000
            let confirmed = try XCTUnwrap(plan.activity(checked: checked))
            XCTAssertEqual(confirmed.teamDay?.headline, "Roll call confirmed")
            XCTAssertEqual(confirmed.teamDay?.detail, "")
            XCTAssertEqual(confirmed.shortcut, .team)
            plan.bench = ["Private names"]
            plan.published = checked
            let lineup = try XCTUnwrap(plan.activity(checked: checked))
            XCTAssertEqual(lineup.teamDay?.detail, "Review lineup")
            XCTAssertEqual(lineup.teamStages[1].headline, "Review lineup")
            XCTAssertEqual(lineup.teamStages[1].detail, "")
            XCTAssertFalse(String(decoding: try JSONEncoder().encode(lineup), as: UTF8.self).contains("Private names"))
            plan.teamTask = .attendance
            let after = try XCTUnwrap(plan.follow(checked: plan.end, now: plan.end, expires: schedule.expires))
            XCTAssertEqual(after.shortcut, .wrap)
            XCTAssertEqual(after.teamDay?.headline, "Confirm attendance")
            plan.teamTask = .mvp
            XCTAssertEqual(plan.activity(checked: plan.end)?.teamDay?.headline, "Choose MVP")
            plan.teamTask = .complete
            XCTAssertNil(plan.follow(checked: plan.end, now: plan.end, expires: schedule.expires))
        }
    #endif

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
            "Private player", "Left wing", "Room 402", "Bring pucks", "Owls", PhoneFixture.reply,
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
        // The Home Screen names the rink. A locked phone never gets it.
        XCTAssertEqual(game.rink, "West rink")
        XCTAssertNil(locked.rink)
        XCTAssertFalse(String(decoding: try JSONEncoder().encode(locked), as: UTF8.self).contains("West rink"))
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

        func testEachGameDayBoundaryAdvancesToOneFutureTarget() throws {
            var schedule = PhoneFixture.schedule()
            var plan = schedule.plans[0]
            let home = plan.end + 48 * 60_000
            let leaveRink = plan.end + 23 * 60_000
            plan.back = home
            plan.headHome = leaveRink
            schedule.plans = [plan]
            schedule.skates = [.init(id: "one", name: "Private skates", count: 2, interval: 10)]
            let pack = try XCTUnwrap(plan.pack)
            let leave = try XCTUnwrap(plan.leave)
            let arrive = try XCTUnwrap(plan.arrive)
            let dress = try XCTUnwrap(plan.dress)
            let stages: [(Int64, GameDay.Target, Int64, [GameDay.Target], GameDay.Shortcut)] = [
                (now, .pack, pack, [.leave, .start], .bag),
                (pack, .leave, leave, [.arrive, .dress], .directions),
                (leave, .arrive, arrive, [.dress, .start], .directions),
                (arrive, .dress, dress, [.start], .rink),
                (dress, .start, plan.start, [.end], .rink),
                (plan.start, .end, plan.end, [.headHome, .home], .rink),
                (plan.end, .headHome, leaveRink, [.home], .skates),
                (leaveRink, .home, home, [], .skates),
            ]
            let scheduleState = try XCTUnwrap(schedule.followedState(plan, now: now))
            XCTAssertEqual(scheduleState.stages.map(\.next.target), stages.map { $0.1 })
            XCTAssertEqual(scheduleState.stages.map(\.counter.lowerBound), stages.map { $0.0.date })
            XCTAssertEqual(scheduleState.stages.map(\.counter.upperBound), stages.map { $0.2.date })
            XCTAssertEqual(scheduleState.visibleUntil, home.date)
            for (date, target, deadline, related, shortcut) in stages {
                let state = try XCTUnwrap(schedule.followedState(plan, now: date))
                let day = try XCTUnwrap(state.gameDay)
                XCTAssertEqual(day.next.target, target)
                XCTAssertEqual(day.next.time, deadline.date)
                XCTAssertEqual(day.related.map(\.target), related)
                XCTAssertEqual(day.shortcut, shortcut)
                XCTAssertEqual(day.counter, date.date...deadline.date)
                XCTAssertEqual(state.stale, home.date)
                XCTAssertEqual(state.warmupMinutes, 10)
                XCTAssertEqual(state.driveMinutes, 25)
                XCTAssertEqual(GameDay(state, at: (deadline - 1).date)?.next.target, target)
                XCTAssertNotEqual(GameDay(state, at: deadline.date)?.next.target, target)
                let wire = try JSONEncoder().encode(state)
                XCTAssertLessThan(wire.count, 4096)
                XCTAssertFalse(String(decoding: wire, as: UTF8.self).contains("Private skates"))
                XCTAssertEqual(try JSONDecoder().decode(GameActivity.Trip.self, from: wire), state)
            }
            XCTAssertNil(schedule.followedState(plan, now: home))
            schedule.skates = nil
            XCTAssertEqual(schedule.followedState(plan, now: plan.end)?.gameDay?.shortcut, .game)
        }

        func testLockWidgetHasOfflineTimelineThroughReturnForTheFollowedTeamOnly() throws {
            var schedule = PhoneFixture.schedule()
            var plan = schedule.plans[0]
            let ride = plan.end + 25 * 60_000
            let home = ride + 20 * 60_000
            plan.headHome = ride
            plan.back = home
            plan.teamId = "one"
            schedule.plans = [plan]
            let card = schedule.glance(at: now, followedKey: schedule.key(plan.id))
            let moments = card.timeline(team: "one", now: now.date)
            let chosen = try XCTUnwrap(card.followed)
            for time in [chosen.state.countdown, plan.end.date, ride.date, home.date] {
                XCTAssertTrue(moments.contains(time))
            }
            XCTAssertEqual(card.timeline(team: "other", now: now.date), [now.date, schedule.expires.date])
            XCTAssertNil(card.next(team: nil, at: plan.end.date))
            XCTAssertNil(card.next(team: "other", at: ride.date, accessory: true))
            let locked = try XCTUnwrap(card.next(team: "one", at: ride.date, accessory: true))
            XCTAssertNil(locked.teamID)
            XCTAssertNil(locked.jersey)
            XCTAssertEqual(GameDay(locked.state, at: ride.date)?.next.target, .home)
            XCTAssertNil(card.next(team: nil, at: home.date, accessory: true))
            XCTAssertNil(schedule.glance(at: plan.end).next(team: nil, at: ride.date, accessory: true))
        }

        func testShortcutsStayWithTheSelectedGameAndAccount() throws {
            var schedule = PhoneFixture.schedule()
            schedule.guild = PhoneFixture.guild
            let plan = schedule.plans[0]
            let key = schedule.key(plan.id)
            for (time, shortcut) in [(now, GameDay.Shortcut.bag), (plan.start, .rink)] {
                let url = try XCTUnwrap(schedule.tripRoute(key: key, shortcut: shortcut, now: time))
                XCTAssertTrue(Product.current.accepts(url))
                XCTAssertEqual(url.path, Product.current.calendar)
                let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
                XCTAssertEqual(Set(query.map(\.name)), ["guild", "trip", "kit"])
                XCTAssertTrue(query.contains(URLQueryItem(name: "trip", value: plan.id)))
                XCTAssertTrue(query.contains(URLQueryItem(name: "kit", value: shortcut.rawValue)))
                XCTAssertTrue(query.contains(URLQueryItem(name: "guild", value: PhoneFixture.guild)))
            }
            XCTAssertNil(schedule.tripRoute(key: "other", shortcut: .bag, now: now))
            XCTAssertEqual(schedule.tripRoute(key: key, shortcut: .bag, now: plan.start), plan.destination)
            XCTAssertNil(schedule.tripRoute(key: key, shortcut: .rink, now: plan.end))
            schedule.plans[0].back = plan.end + 30 * 60_000
            schedule.skates = [.init(id: "one", name: "Skates", count: 2, interval: 10)]
            XCTAssertEqual(
                schedule.tripRoute(key: key, shortcut: .skates, now: plan.end),
                Product.current.skateLog(guild: PhoneFixture.guild))
            schedule.plans[0].confirmed = false
            XCTAssertNil(schedule.tripRoute(key: key, shortcut: .skates, now: plan.end))
            schedule.plans[0].confirmed = true
            schedule.plans[0].cancelled = true
            XCTAssertNil(schedule.tripRoute(key: key, shortcut: .bag, now: now))
        }

        func testZeroBuffersLateStartsAndExpiryNeverRelabelAPastTime() throws {
            var plan = PhoneFixture.plan()
            plan.pack = plan.leave
            plan.arrive = plan.dress
            plan.back = plan.end
            plan.place = ""
            let initial = try XCTUnwrap(plan.follow(checked: now, now: now, expires: plan.end))
            XCTAssertEqual(initial.gameDay?.next.target, .leave)
            XCTAssertEqual(try XCTUnwrap(initial.gameDay).shortcut, .bag)
            XCTAssertEqual(GameDay(initial, at: try XCTUnwrap(plan.leave).date)?.next.target, .dress)
            XCTAssertEqual(GameDay(initial, at: plan.start.date)?.next.target, .end)
            XCTAssertNil(GameDay(initial, at: plan.end.date))
            plan.pack = nil
            plan.leave = nil
            plan.dress = plan.start
            plan.arrive = plan.start
            plan.back = plan.end + 60_000
            plan.headHome = plan.back
            let state = try XCTUnwrap(plan.follow(checked: now, now: now, expires: plan.end + 5_000))
            XCTAssertNil(state.driveMinutes)
            XCTAssertNil(state.warmupMinutes)
            XCTAssertEqual(state.gameDay?.next.target, .start)
            XCTAssertEqual(GameDay(state, at: plan.end.date)?.next.target, .home)
            XCTAssertNil(GameDay(state, at: (plan.end + 5_000).date))
            let late = try XCTUnwrap(plan.follow(checked: now, now: plan.end, expires: plan.end + 5_000))
            XCTAssertEqual(late.stale, (plan.end + 5_000).date)
            XCTAssertEqual(GameDay.Target.start.label(practice: true), "Practice")
            plan.pack = plan.start - 5 * 3_600_000
            XCTAssertEqual(
                plan.activity(checked: now)?.countdown, try XCTUnwrap(plan.pack).date.addingTimeInterval(-900))
            plan.pack = plan.start - 12 * 3_600_000
            XCTAssertEqual(plan.activity(checked: now)?.countdown, plan.start.date.addingTimeInterval(-7 * 3600))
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
            XCTAssertEqual(state.countdown, plan.start.date.addingTimeInterval(-3 * 3600))
            XCTAssertEqual(state.gameDay?.next.time, plan.pack?.date)
            XCTAssertEqual(state.stale, plan.end.date)
            XCTAssertEqual(
                plan.follow(checked: now, now: plan.start, expires: schedule.expires)?.stale, plan.end.date)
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
