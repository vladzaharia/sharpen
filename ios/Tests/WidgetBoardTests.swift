import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

final class WidgetBoardTests: XCTestCase {
    private let start = PhoneFixture.plan().start

    func testGalleryDoesNotReadTheClubOrMakeAnActionableGame() throws {
        let now = start.date
        func privateCard() -> GlanceCard? {
            XCTFail("A gallery preview must never open the stored schedule")
            return nil
        }
        let sample = NextGameEntry(at: now, team: "personal", preview: true, card: privateCard())
        let game = try XCTUnwrap(sample.game)
        XCTAssertTrue(sample.isExample)
        XCTAssertNil(sample.destination)
        XCTAssertNil(game.teamID)
        XCTAssertEqual(game.team, "Sample game")
        XCTAssertEqual(sample.date, now)
        XCTAssertEqual(sample.displayDate, game.state.checked)
        let board = WidgetBoard(game, at: sample.displayDate)
        #if STRIDE
            XCTAssertEqual(board.focus, .time(.init(target: .leave, time: try XCTUnwrap(game.state.leave))))
            XCTAssertEqual(board.kit?.jersey?.tone, .dark)
            XCTAssertEqual(board.action, .directions)
        #else
            XCTAssertEqual(board.focus, .tally(.arrivals(4, of: 12)))
            XCTAssertEqual(board.detail, "Goalie unmarked")
            XCTAssertEqual(board.action, .roll)
        #endif
        let locked = NextGameEntry(at: now, accessory: true, preview: true, card: privateCard())
        XCTAssertEqual(locked.game, game.lockScreen)
        XCTAssertNil(locked.destination)
    }

    func testGalleryShowsTheNextThursdayEvening() throws {
        let cases = [
            // A Wednesday under daylight time.
            ("2026-10-28T19:00:00Z", "2026-10-30T04:30:00Z"),
            // The clocks go back between now and the game.
            ("2026-10-31T19:00:00Z", "2026-11-06T05:30:00Z"),
            // Thursday, just after the game has started.
            ("2026-11-06T05:31:00Z", "2026-11-13T05:30:00Z"),
        ]
        let iso = ISO8601DateFormatter()
        for (now, start) in cases {
            let entry = NextGameEntry(at: try XCTUnwrap(iso.date(from: now)), preview: true, card: nil)
            XCTAssertEqual(entry.game?.state.start, iso.date(from: start), now)
            XCTAssertTrue(entry.schedule.allSatisfy { $0.state.start > entry.date }, now)
            XCTAssertTrue(entry.schedule.allSatisfy { [nil, "Northshore", "Fog Hawks"].contains($0.opponent) }, now)
        }
    }

    func testInstalledWidgetNeverUsesTheGalleryExample() throws {
        let schedule = PhoneFixture.schedule()
        let now = schedule.at.date
        let empty = NextGameEntry(at: now, card: nil)
        XCTAssertFalse(empty.isExample)
        XCTAssertNil(empty.game)
        XCTAssertNil(empty.destination)
        let card = schedule.glance(at: schedule.at)
        let item = try XCTUnwrap(card.games.first)
        let installed = NextGameEntry(at: now, team: item.teamID, card: card)
        XCTAssertEqual(installed.game, item)
        let url = try XCTUnwrap(installed.destination)
        XCTAssertFalse(url.absoluteString.contains(PhoneFixture.game))
        let saved = PhoneStore.Card(schedule: schedule, received: schedule.at)
        XCTAssertEqual(WidgetLink.destination(for: url, card: saved, at: schedule.at), item.state.game)
        XCTAssertEqual(installed.date, now)
        XCTAssertEqual(installed.displayDate, now)
        XCTAssertEqual(NextGameEntry(at: now, accessory: true, card: card).game, item.lockScreen)
        XCTAssertNil(NextGameEntry(at: now, team: "different", card: card).game)
        XCTAssertNil(NextGameEntry(at: card.expires, card: card).game)
    }

    #if STRIDE
        func testClockGivesDeparturePriorityThenFollowsTheTrip() throws {
            let schedule = PhoneFixture.schedule()
            let card = schedule.glance(at: schedule.at)
            let game = try XCTUnwrap(card.games.first)
            let state = game.state
            func board(_ minutes: Int64, locked: Bool = false) -> WidgetBoard {
                WidgetBoard(locked ? game.lockScreen : game, at: (start + minutes * 60_000).date, accessory: locked)
            }
            XCTAssertEqual(board(-181).focus, .time(.init(target: .start, time: state.start)))
            XCTAssertEqual(board(-181).caption, state.widgetDate(state.start))
            XCTAssertEqual(board(-180).focus, .time(.init(target: .leave, time: try XCTUnwrap(state.leave))))
            XCTAssertTrue(try XCTUnwrap(board(-180).caption).hasPrefix("Pack "))
            XCTAssertEqual(board(-91, locked: true).focus, .time(.init(target: .pack, time: try XCTUnwrap(state.pack))))
            XCTAssertEqual(board(-90).caption, "Pack now")
            XCTAssertEqual(board(-90).detail, "Light jersey, 1 duty")
            XCTAssertNil(board(-90, locked: true).detail)
            XCTAssertEqual(board(-65).focus, .time(.init(target: .arrive, time: try XCTUnwrap(state.arrive))))
            XCTAssertEqual(board(-35).focus, .time(.init(target: .dress, time: try XCTUnwrap(state.dress))))
            XCTAssertEqual(board(-10).focus, .time(.init(target: .start, time: state.start)))
            XCTAssertEqual(board(-10).caption, "Warm up")
            XCTAssertEqual(board(0).focus, .time(.init(target: .end, time: state.end)))
            XCTAssertNil(card.next(team: nil, at: state.end))
            let transitions = card.timeline(team: nil, now: schedule.at.date)
            for boundary in [state.countdown, state.pack, state.leave, state.arrive, state.dress, state.start, state.end] {
                XCTAssertTrue(transitions.contains(try XCTUnwrap(boundary)))
            }
        }

        func testRinkButtonRechecksTheGameAfterUnlockEvenWithoutFollowing() throws {
            var schedule = PhoneFixture.schedule()
            let plan = schedule.plans[0]
            let key = schedule.key(plan.id)
            let arrive = try XCTUnwrap(plan.arrive)
            guard case .directions(let current) = schedule.widgetRink(key: key, details: false, now: arrive - 1)
            else { return XCTFail("Directions disappeared before arrival") }
            XCTAssertEqual(current.id, plan.id)
            guard case .open(let url) = schedule.widgetRink(key: key, details: true, now: arrive)
            else { return XCTFail("Missing rink sheet") }
            XCTAssertEqual(url, schedule.tripRoute(key: key, shortcut: .rink, now: arrive))
            XCTAssertEqual(url.path, Product.current.calendar)
            guard case .open(let original) = schedule.widgetRink(key: key, details: false, now: arrive)
            else { return XCTFail("Stale Directions should open the game") }
            XCTAssertEqual(original, plan.destination)
            var update = try XCTUnwrap(plan.activity(checked: schedule.at))
            update.rinkChanged = true
            guard case .open(let changed) = schedule.widgetRink(key: key, details: false, now: arrive - 1, live: update)
            else { return XCTFail("Rink moved") }
            XCTAssertEqual(changed, plan.destination)
            XCTAssertNil(schedule.widgetRink(key: key, details: true, now: plan.end))
            XCTAssertNil(schedule.widgetRink(key: "other", details: true, now: arrive))
            schedule.plans[0].cancelled = true
            XCTAssertNil(schedule.widgetRink(key: key, details: false, now: arrive - 1))
        }

        func testJerseyAndDutyStayOnTheHomeScreenAndKeepCustomNames() throws {
            let schedule = PhoneFixture.schedule()
            var game = try XCTUnwrap(schedule.glance(at: schedule.at).games.first)
            let date = game.state.checked
            XCTAssertEqual(WidgetBoard(game, at: date).kit?.jersey?.tone, .light)
            game.jersey = " dARk "
            game.duties = 2
            let dark = WidgetBoard(game, at: date)
            XCTAssertEqual(dark.kit?.jersey?.tone, .dark)
            XCTAssertEqual(dark.detail, "Dark jersey, 2 duties")
            XCTAssertNil(WidgetBoard(game, at: date, accessory: true).kit)
            game.jersey = "Navy trim"
            game.duties = 0
            let custom = WidgetBoard(game, at: date)
            XCTAssertEqual(custom.detail, "Navy trim")
            XCTAssertNil(custom.kit?.jersey?.tone)
            game.jersey = " "
            XCTAssertNil(WidgetBoard(game, at: date).kit)
            XCTAssertNil(WidgetBoard(game, at: date).detail)
        }

        func testOvernightDepartureUsesRinkDatesAndNoMadeUpDrive() throws {
            var plan = PhoneFixture.plan()
            // Friday 00:30 in Los Angeles. Pack and leave on Thursday.
            let friday = try XCTUnwrap(ISO8601DateFormatter().date(from: "2027-01-08T08:30:00Z"))
            plan.start = friday.milliseconds
            plan.end = plan.start + 3_600_000
            plan.pack = plan.start - 75 * 60_000
            plan.leave = plan.start - 60 * 60_000
            plan.arrive = plan.start - 30 * 60_000
            plan.dress = plan.start - 10 * 60_000
            let now = plan.start - 120 * 60_000
            var schedule = PhoneFixture.schedule()
            schedule.at = now
            schedule.plans = [plan]
            let game = try XCTUnwrap(schedule.glance(at: now).games.first)
            XCTAssertNotEqual(game.state.widgetTime(try XCTUnwrap(game.state.leave), relativeTo: friday),
                game.state.time(try XCTUnwrap(game.state.leave)))
            let board = WidgetBoard(game, at: now.date)
            XCTAssertEqual(game.state.widgetDate(friday), "Fri Jan 8")
            XCTAssertTrue(board.schedule.contains(game.state.widgetDate(friday)))
            guard case .time(let step) = board.focus else { return XCTFail("Missing departure") }
            XCTAssertEqual(step.target, .leave)
            XCTAssertTrue(game.state.widgetTarget(step, at: now.date).hasPrefix("Leave, "))
            let pack = try XCTUnwrap(LockDeadline(game.lockScreen, at: now.date, kind: .next))
            XCTAssertTrue(pack.title.hasPrefix("Pack, "))
            XCTAssertTrue(pack.inline.contains(game.state.time(try XCTUnwrap(game.state.pack))))
            XCTAssertEqual(pack.detail, "Leave \(game.state.time(step.time))")
            let dress = try XCTUnwrap(LockDeadline(game.lockScreen, at: try XCTUnwrap(plan.arrive).date, kind: .next))
            XCTAssertEqual(dress.title, "Dressed")
            XCTAssertEqual(dress.detail, "Puck drop \(game.state.time(friday))")
            let arrivalClock = try XCTUnwrap(LockDeadline(game.lockScreen, at: step.time, kind: .next))
            XCTAssertTrue(arrivalClock.title.hasPrefix("Arrive, "))
            XCTAssertEqual(arrivalClock.detail, "Dressed \(game.state.time(try XCTUnwrap(game.state.dress)))")
            XCTAssertNotEqual(arrivalClock.compact, "Arrive")
            XCTAssertEqual(game.state.widgetTarget(.init(target: .start, time: friday), at: now.date), "Puck drop")
            schedule.plans[0].pack = nil
            schedule.plans[0].leave = nil
            schedule.plans[0].place = ""
            let noDrive = try XCTUnwrap(schedule.glance(at: now).games.first)
            let arrival = WidgetBoard(noDrive, at: now.date)
            XCTAssertEqual(arrival.focus, .time(.init(target: .arrive, time: try XCTUnwrap(noDrive.state.arrive))))
            XCTAssertNil(arrival.action)
        }
    #else
        private func team(_ minutes: Int64, goalies: Int = 1, missing: Int = 3,
            shortage: Int = 0, practice: Bool = false, task: TeamTask? = nil
        ) throws -> GlanceGame {
            var schedule = PhoneFixture.schedule()
            schedule.at = start + minutes * 60_000
            if practice { schedule.plans[0] = PhoneFixture.plan(kind: .practice) }
            schedule.plans[0].captain = true
            schedule.plans[0].teamTask = task
            schedule.plans[0].roll = .init(
                expected: 12, arrived: 4, goalies: goalies, missing: missing, active: minutes >= -180,
                short: shortage, goaliesHere: 0)
            return try XCTUnwrap(schedule.glance(at: schedule.at).games.first)
        }

        func testTheRollCallShowsTheNextGameDaysAhead() throws {
            var schedule = PhoneFixture.schedule()
            schedule.at = start - 4 * 24 * 60 * 60_000
            schedule.expires = schedule.at + 36 * 60 * 60_000
            schedule.plans[0].captain = true
            schedule.plans[0].roll = .init(
                expected: 12, arrived: 0, goalies: 1, missing: 3, active: false, short: 0, goaliesHere: 0)
            let read = schedule.at.date
            for (seen, focus) in [
                (read, WidgetBoard.Focus.tally(.replies(3))), (read.addingTimeInterval(3600), .task("Check replies")),
            ] {
                let entry = NextGameEntry(at: seen, kind: .roll, card: schedule.glance(at: schedule.at))
                let game = try XCTUnwrap(entry.game)
                XCTAssertEqual(game.state.start, start.date)
                XCTAssertEqual(WidgetBoard(game, at: seen).focus, focus)
                XCTAssertFalse(game.state.sameDay(game.state.start, seen))
                XCTAssertTrue(game.state.widgetDate(game.state.start).hasPrefix(game.state.widgetDay(game.state.start).prefix(3)))
            }
            schedule.plans[0].captain = nil
            schedule.plans[0].roll = nil
            XCTAssertNil(NextGameEntry(at: read, kind: .roll, card: schedule.glance(at: schedule.at)).game)
        }

        func testScoreFollowsRepliesAndActualArrivalsWithoutLeakingStaleData() throws {
            for (minutes, expected, fallback) in [
                (-400, TeamDay.Tally.replies(3), "Check replies"),
                (-120, .replies(3), "Check replies"),
                (-90, .arrivals(4, of: 12), "Check arrivals"),
            ] {
                let game = try team(Int64(minutes))
                let read = game.state.checked
                let board = WidgetBoard(game, at: read)
                XCTAssertEqual(board.focus, .tally(expected))
                XCTAssertEqual(board.stamp, "As of \(game.state.time(read))")
                XCTAssertEqual(board.detail, minutes == -90 ? "Goalie unmarked" : "12 expected, 1 goalie")
                XCTAssertEqual(board.action, minutes == -90 ? .roll : .team)
                XCTAssertEqual(board.caption, minutes == -90 ? "Goalie unmarked" : nil)
                let expired = WidgetBoard(game, at: read.addingTimeInterval(300))
                XCTAssertNil(expired.stamp)
                XCTAssertNil(expired.detail)
                XCTAssertNil(expired.caption)
                XCTAssertEqual(expired.focus, .task(fallback))
                XCTAssertEqual(WidgetBoard(game, at: read.addingTimeInterval(-1)).focus, .task("Check replies"))
            }
        }

        func testLockScreenSeparatesTeamDeadlinesFromTheRollCount() throws {
            func clock(_ minutes: Int64) throws -> LockDeadline {
                let game = try team(minutes).lockScreen
                return try XCTUnwrap(LockDeadline(game, at: game.state.checked, kind: .next))
            }
            XCTAssertEqual(try clock(-240).time, start.date)
            XCTAssertEqual(try clock(-120).time, (start - 90 * 60_000).date)
            XCTAssertEqual(try clock(-90).time, start.date)
            XCTAssertEqual(try clock(-18).detail, "Check goalie")
            XCTAssertEqual(try clock(0).time, PhoneFixture.plan().end.date)
            XCTAssertEqual(try clock(0).compact, "End")
            let arrivals = try team(-12).lockScreen
            let read = arrivals.state.checked
            XCTAssertNil(LockDeadline(arrivals, at: read, kind: .roll))
            XCTAssertEqual(WidgetBoard(arrivals, at: read, accessory: true).focus, .tally(.arrivals(4, of: 12)))
            let short = try team(-12, shortage: 1).lockScreen
            XCTAssertNil(LockDeadline(short, at: read, kind: .next))
            XCTAssertNil(LockDeadline(short, at: read, kind: .roll))
            let stale = read.addingTimeInterval(300)
            XCTAssertEqual(LockDeadline(short, at: stale, kind: .next)?.detail, "Check arrivals")
            XCTAssertEqual(WidgetBoard(short, at: stale, accessory: true).focus, .task("Check arrivals"))
        }

        func testShortageKeepsTheUrgentRollCallDetailUntilTheCountExpires() throws {
            for (goalies, warning) in [(0, "No goalie confirmed"), (1, "Goalie unmarked"), (2, "Goalies unmarked")] {
                let game = try team(-12, goalies: goalies, shortage: 1)
                let read = game.state.checked
                let home = WidgetBoard(game, at: read)
                XCTAssertEqual(home.focus, .tally(.shortage(1)))
                XCTAssertEqual(home.arrivalsWhenShort, "4 of 12 here")
                XCTAssertEqual(home.detail, warning)
                XCTAssertEqual(TeamDay(game.state, at: read)?.detail, "4 of 12 here, \(warning.prefix(1).lowercased() + warning.dropFirst())")
                XCTAssertEqual(home.caption, warning)
                XCTAssertEqual(home.action, .roll)
                let lock = WidgetBoard(game.lockScreen, at: read, accessory: true)
                XCTAssertEqual(lock.caption, warning)
                let expired = WidgetBoard(game, at: read.addingTimeInterval(300))
                XCTAssertEqual(expired.focus, .task("Check arrivals"))
                XCTAssertNil(expired.caption)
                XCTAssertNil(expired.arrivalsWhenShort)
                XCTAssertNil(expired.detail)
            }

            var state = try team(-12, shortage: 1).state
            state.roll?.goaliesHere = 1
            XCTAssertNil(TeamDay(state, at: state.checked)?.rollAlert)
            state.rinkChanged = true
            state.roll?.goaliesHere = 0
            XCTAssertEqual(TeamDay(state, at: state.checked)?.rollAlert, "Rink changed")
            XCTAssertNil(TeamDay(state, at: state.checked)?.arrivalsWhenShort)
        }

        func testCompletedOrDistantGameDoesNotLeaveAnUnrelatedCounterOnTheLockScreen() throws {
            let game = try team(-400)
            let far = WidgetBoard(game.lockScreen, at: game.state.checked, accessory: true)
            XCTAssertEqual(far.focus, .time(.init(target: .start, time: game.state.start)))
            XCTAssertNil(far.stamp)
            let done = try team(-12, task: .complete)
            let board = WidgetBoard(done, at: done.state.checked)
            XCTAssertNil(board.action)
            XCTAssertNil(board.stamp)
            XCTAssertEqual(board.focus, .time(.init(target: .start, time: done.state.start)))
        }

        func testUrgentDecisionsAndBenchTakePrecedence() throws {
            func focus(_ game: GlanceGame) -> WidgetBoard.Focus {
                WidgetBoard(game, at: game.state.checked).focus
            }
            XCTAssertEqual(try focus(team(-120, goalies: 0)), .task("No goalie confirmed"))
            XCTAssertEqual(try focus(team(-120, goalies: 0, practice: true)), .tally(.replies(3)))
            XCTAssertEqual(try focus(team(-120, missing: 0)), .tally(.expected(12)))
            XCTAssertEqual(try focus(team(-16, shortage: 2)), .tally(.arrivals(4, of: 12)))
            XCTAssertEqual(try focus(team(-15, shortage: 2)), .tally(.shortage(2)))
            XCTAssertEqual(try focus(team(-15, shortage: 2, practice: true)), .tally(.arrivals(4, of: 12)))
            XCTAssertEqual(try focus(team(-10, task: .bench)), .task("Roll call confirmed"))
            XCTAssertEqual(try focus(team(0)), .task("Check team"))
            let game = try team(-32)
            let target = game.state.teamDestination(for: .roll)
            XCTAssertEqual(target, game.state.game.appending(queryItems: [.init(name: "tab", value: "roll")]))
        }
    #endif
}
