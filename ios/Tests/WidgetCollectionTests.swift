import Foundation
import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

final class WidgetCollectionTests: XCTestCase {
    private let now = PhoneFixture.now
    private let team = "north-team"
    private let teamKey = "6de4656a5060451a2fde034b6d39028a"

    private func schedule() -> PhoneSchedule {
        var schedule = PhoneFixture.schedule()
        schedule.guild = PhoneFixture.guild
        schedule.plans[0].teamId = teamKey
        schedule.plans[0].team = "North"
        schedule.plans[0].opponent = "Bears"
        schedule.plans[0].duties = ["Pucks", "Bring a private note"]
        schedule.training = [
            PhoneTraining(
                id: team, teamId: teamKey, team: "North", tier: .plus,
                ice: .init(
                    minutes: 24, people: 2, goalie: true, drills: ["Save and recover", "Post to angle"],
                    durations: [8, 6], pace: "Low shots"),
                favorite: .init(drill: 0, title: "Staggered entry", minutes: 8))
        ]
        #if STRIDE
            schedule.training?[0].away = .init(
                title: "My workout", move: "Step-up", reps: "5 each side", set: 2, sets: 2,
                done: 3, total: 8, equipment: "Low step", next: "Split squat")
        #endif
        return schedule
    }

    func testPickerNeverReadsTheMemberForAnyKindOrSize() throws {
        func read() -> GlanceCard? {
            XCTFail("A picker should not consult the member's card")
            return nil
        }
        XCTAssertEqual(HockeyWidgetKind.allCases.count, 4)
        for kind in HockeyWidgetKind.allCases {
            for locked in [true, false] {
                let entry = NextGameEntry(at: now.date, accessory: locked, preview: true, kind: kind, card: read())
                XCTAssertNil(entry.destination)
                XCTAssertNil(entry.url(.training))
                XCTAssertTrue(entry.isExample)
                if kind == .training {
                    XCTAssertNil(entry.game)
                    XCTAssertEqual(entry.training?.team, locked ? nil : "Sample plan")
                    XCTAssertFalse(entry.training?.hasWorkout ?? false)
                } else if !locked {
                    XCTAssertEqual(entry.game?.team, "Sample game")
                }
                let empty = NextGameEntry(at: now.date, accessory: locked, kind: kind, card: nil)
                XCTAssertFalse(empty.isExample)
                XCTAssertNil(empty.training)
                XCTAssertNil(empty.game)
                XCTAssertNil(empty.destination)
                XCTAssertTrue(empty.schedule.isEmpty)
            }
        }
    }

    func testAgendaKeepsRepeatedGamesAfterExpiryWithoutExtendingAccess() throws {
        var schedule = schedule()
        let first = schedule.plans[0]
        for index in 1...12 {
            var other = PhoneFixture.plan(id: "future-\(index)")
            other.teamId = first.teamId
            other.team = first.team
            other.start += Int64(index) * 2 * 86_400_000
            other.end += Int64(index) * 2 * 86_400_000
            if index == 1 { other.cancelled = true }
            if index == 2 { other.confirmed = false }
            if index == 3 { other.final = true }
            if index == 4 { other.teamId = String(repeating: "d", count: 32) }
            schedule.plans.insert(other, at: 0)
        }
        let card = schedule.glance(at: now)
        let all = NextGameEntry(at: now.date, kind: .schedule, card: card)
        XCTAssertEqual(all.schedule.count, 8)
        XCTAssertEqual(all.game?.opponent, "Bears")
        // "Today" and the day's drill change at midnight, so each is drawn again then.
        func midnights(_ zone: TimeZone) -> [Date] {
            var calendar = Calendar.current
            calendar.timeZone = zone
            return (1...3).compactMap {
                calendar.date(byAdding: .day, value: $0, to: calendar.startOfDay(for: now.date))
            }.filter { $0 < card.expires }
        }
        let zone = all.schedule[0].state.timeZone
        XCTAssertFalse(midnights(zone).isEmpty)
        XCTAssertEqual(
            card.timeline(team: nil, now: now.date, kind: .schedule),
            Set([now.date, first.end.date, card.expires] + midnights(zone)).sorted())
        XCTAssertEqual(
            card.timeline(team: nil, now: now.date, kind: .training),
            Set([now.date, card.expires] + midnights(.current)).sorted())
        XCTAssertEqual(all.schedule.map(\.state.start), all.schedule.map(\.state.start).sorted())
        XCTAssertEqual(all.schedule[1].key, schedule.key("future-4"))
        let filtered = NextGameEntry(at: first.end.date, team: teamKey, kind: .schedule, card: card)
        XCTAssertEqual(filtered.game?.key, schedule.key("future-5"))
        XCTAssertTrue(filtered.schedule.allSatisfy { $0.teamID == teamKey })
        XCTAssertTrue(NextGameEntry(at: card.expires, kind: .schedule, card: card).schedule.isEmpty)
        let lock = NextGameEntry(at: now.date, accessory: true, kind: .schedule, card: card)
        XCTAssertEqual(lock.schedule.count, 3)
        XCTAssertTrue(lock.schedule.allSatisfy { $0.team == nil && $0.dutyNames == nil && $0.jersey == nil && $0.opponent == nil })
        XCTAssertNil(all.training)
    }

    func testTrainingWorksWithoutAGameAndNeverCopiesAWorkoutToTheLockScreen() throws {
        var schedule = schedule()
        schedule.plans = []
        let encoded = try JSONEncoder().encode(schedule)
        let decoded = try JSONDecoder().decode(PhoneSchedule.self, from: encoded)
        try decoded.validate()
        let card = decoded.glance(at: now)
        let data = try PropertyListEncoder().encode(card)
        let stored = try PropertyListDecoder().decode(GlanceCard.self, from: data)
        let raw = try JSONEncoder().encode(stored)
        XCTAssertFalse(String(decoding: raw, as: UTF8.self).contains(team))
        let entry = NextGameEntry(at: now.date, kind: .training, card: stored)
        let display = try XCTUnwrap(entry.training)
        XCTAssertEqual(display.ice?.skaters, 1)
        XCTAssertEqual(display.ice?.pace, "Low shots")
        #if STRIDE
            XCTAssertEqual(display.away?.progress, "Set 2 of 2")
            XCTAssertEqual(display.away?.completed, "3 of 8 sets done")
            XCTAssertEqual(display.target(for: .automatic), .resume)
        #else
            XCTAssertEqual(display.target(for: .automatic), .plan)
            XCTAssertFalse(display.hasWorkout)
        #endif
        XCTAssertEqual(display.target(for: .ice), .plan)
        XCTAssertEqual(display.target(for: .favorite), .favorite)
        let lock = NextGameEntry(at: now.date, team: display.key, accessory: true, kind: .training, card: stored)
        XCTAssertNil(lock.training)
        XCTAssertTrue(lock.schedule.isEmpty)
        let marker = try XCTUnwrap(lock.destination)
        XCTAssertFalse(marker.absoluteString.contains(team))
        XCTAssertFalse(marker.absoluteString.contains(PhoneFixture.guild))
        XCTAssertFalse(marker.absoluteString.contains("resume"))
        XCTAssertNil(NextGameEntry(at: now.date, team: "former", kind: .training, card: stored).training)
        XCTAssertNil(NextGameEntry(at: stored.expires, kind: .training, card: stored).training)
    }

    func testControlsOpenOnlyTheCurrentAccountAfterUnlock() throws {
        var current = schedule()
        #if RALLY
            current.plans[0].captain = true
        #endif
        var card = PhoneStore.Card(schedule: current, received: now)
        for kind in HockeyWidgetKind.allCases {
            XCTAssertEqual(kind.controlDestination(in: nil, at: now), Product.current.home)
            XCTAssertEqual(kind.controlDestination(in: card, at: current.expires), Product.current.home)
        }
        let plan = current.plans[0]
        XCTAssertEqual(HockeyWidgetKind.next.controlDestination(in: card, at: now), plan.destination)
        let openTraining = HockeyWidgetKind.training.controlDestination(in: card, at: now)
        #if STRIDE
            XCTAssertTrue(openTraining.absoluteString.contains("detail=active"))
            XCTAssertTrue(openTraining.absoluteString.contains("section=away"))
        #else
            XCTAssertTrue(openTraining.absoluteString.contains("section=plan"))
            let open = HockeyWidgetKind.roll.controlDestination(in: card, at: plan.start - 30 * 60_000)
            XCTAssertTrue(open.absoluteString.contains("tab=roll"))
            let bench = HockeyWidgetKind.roll.controlDestination(in: card, at: plan.start)
            XCTAssertTrue(bench.absoluteString.contains("tab=lineup"))
        #endif
        let icePlan = try XCTUnwrap(current.training?.first?.ice)
        current.training = [PhoneTraining(id: team, teamId: teamKey, team: "North", tier: .training, ice: icePlan)]
        card = PhoneStore.Card(schedule: current, received: now)
        let ice = HockeyWidgetKind.training.controlDestination(in: card, at: now)
        XCTAssertTrue(ice.absoluteString.contains("section=plan"))
        XCTAssertFalse(ice.absoluteString.contains("away"))
        current.training = []
        current.plans = []
        card = PhoneStore.Card(schedule: current, received: now)
        let product = Product.current
        XCTAssertEqual(HockeyWidgetKind.training.controlDestination(in: card, at: now), product.publicURL(product.training))
        XCTAssertEqual(HockeyWidgetKind.next.controlDestination(in: card, at: now), product.publicURL(product.calendar))
    }

    func testFocusedTrainingPrefersContentAcrossTeamsButNeverMovesAPin() throws {
        var card = schedule().glance(at: now)
        let full = try XCTUnwrap(card.training?.first)
        func club(_ name: String, _ tier: TrainingBoard.Tier, ice: Bool = false, favorite: Bool = false) -> TrainingBoard {
            TrainingBoard(
                key: name, team: name, tier: tier, checked: now.date, ice: ice ? full.ice : nil,
                favorite: favorite ? full.favorite : nil)
        }
        let blank = club("Blue", .training)
        let favorite = club("Gold", .training, favorite: true)
        let plan = club("Red", .hone, ice: true)
        let workouts = club("White", .plus)
        card.training = [blank, favorite, plan, workouts]
        func selected(_ focus: TrainingBoard.Focus, _ key: String? = nil) -> TrainingBoard? {
            NextGameEntry(at: now.date, team: key, kind: .training, focus: focus, card: card).training
        }
        XCTAssertEqual(selected(.automatic), plan)
        #if STRIDE
            XCTAssertEqual(selected(.workout), workouts)
        #endif
        XCTAssertEqual(selected(.ice), plan)
        XCTAssertEqual(selected(.favorite), favorite)
        card.training?.append(full)
        #if STRIDE
            XCTAssertEqual(selected(.automatic), full)
            XCTAssertEqual(selected(.workout), full)
            XCTAssertEqual(selected(.favorite), favorite)
            XCTAssertEqual(selected(.workout, blank.key)?.target(for: .workout), .onIce)
        #else
            XCTAssertEqual(selected(.automatic), plan)
            XCTAssertEqual(selected(.favorite), favorite)
        #endif
        XCTAssertEqual(selected(.automatic, favorite.key), favorite)
        XCTAssertNil(selected(.automatic, "former"))
    }

    func testLockShortcutsResolveTheirOwnFocusAfterUnlock() throws {
        let schedule = schedule()
        let card = schedule.glance(at: now)
        let stored = PhoneStore.Card(schedule: schedule, received: now)
        var destinations: [(TrainingBoard.Focus, String)] = [(.ice, "plan"), (.favorite, "0")]
        #if STRIDE
            destinations += [(.automatic, "away"), (.workout, "away")]
        #else
            destinations.append((.automatic, "plan"))
        #endif
        for (focus, section) in destinations {
            let lock = NextGameEntry(at: now.date, accessory: true, kind: .training, focus: focus, card: card)
            XCTAssertNil(lock.training)
            let link = try XCTUnwrap(lock.destination)
            let address = try XCTUnwrap(WidgetLink.destination(for: link, card: stored, at: now))
            XCTAssertTrue(address.absoluteString.contains("section=" + section))
            XCTAssertEqual(WidgetLink.destination(for: link, card: stored, at: schedule.expires), Product.current.home)
        }
    }

    #if STRIDE
        func testWorkoutPreservesRepQualifiersAndWholeInstructions() throws {
            func workout(_ reps: String) -> TrainingBoard.Workout {
                .init(title: "Circuit", move: "Side plank", reps: reps, set: 1, sets: 2, done: 0, total: 2)
            }
            XCTAssertEqual(workout("5 each side").dose?.qualifier, "each side")
            XCTAssertEqual(workout("30 seconds on each side").dose?.value, "30")
            XCTAssertEqual(workout("30 seconds on each side").dose?.qualifier, "seconds on each side")
            XCTAssertNil(workout("Alternate legs for 20 seconds").dose)
            XCTAssertNil(workout("5 slow squats with a pause at the bottom").dose)
            XCTAssertNil(workout("10").dose)
        }
    #else
        func testRallyIgnoresLegacyWorkoutsInPhoneAndWidgetCaches() throws {
            let legacy: [String: Any] = [
                "title": "Private workout", "move": "Step-up", "reps": "5 each side",
                "set": 2, "sets": 2, "done": 3, "total": 8, "next": "Split squat",
            ]
            func withWorkout(_ raw: Any) throws -> [String: Any] {
                var snapshot = try XCTUnwrap(raw as? [String: Any])
                var teams = try XCTUnwrap(snapshot["training"] as? [[String: Any]])
                teams[0]["away"] = legacy
                snapshot["training"] = teams
                return snapshot
            }
            let prior = schedule()
            let raw = try withWorkout(JSONSerialization.jsonObject(with: JSONEncoder().encode(prior)))
            let data = try JSONSerialization.data(withJSONObject: raw)
            let decoded = try JSONDecoder().decode(PhoneSchedule.self, from: data)
            try decoded.validate()
            XCTAssertFalse(String(decoding: try JSONEncoder().encode(decoded), as: UTF8.self).contains("away"))

            let plist = try PropertyListEncoder().encode(prior.glance(at: now))
            let oldCard = try withWorkout(PropertyListSerialization.propertyList(from: plist, format: nil))
            let stored = try PropertyListDecoder().decode(
                GlanceCard.self, from: PropertyListSerialization.data(fromPropertyList: oldCard, format: .binary, options: 0))
            XCTAssertFalse(String(decoding: try JSONEncoder().encode(stored), as: UTF8.self).contains("away"))
            let plan = try XCTUnwrap(stored.training?.first)
            XCTAssertEqual(plan.target(for: .automatic), .plan)
            XCTAssertEqual(plan.target(for: .favorite), .favorite)
            XCTAssertNil(TrainingBoard.Focus(rawValue: "workout"))
            XCTAssertEqual(HockeyWidgetKind.training.rawValue, "Training")
            let card = PhoneStore.Card(schedule: decoded, received: now)
            let product = Product.current
            for name in ["resume", "workouts"] {
                let link = product.publicURL(product.root).appending(queryItems: [
                    .init(name: "widget", value: plan.key), .init(name: "open", value: name),
                ])
                XCTAssertEqual(WidgetLink.destination(for: link, card: card, at: now), product.home)
            }
            for section in ["away", "log"] {
                XCTAssertNil(product.destination(product.training + "?section=" + section))
            }
            for action in ["training", "workout"] {
                let wire = """
                    {"v":1,"id":"old","action":"\(action)","scope":"\(PhoneFixture.scope)","\(action)":{}}
                    """
                XCTAssertThrowsError(try DeviceRequest.decode(wire)) { error in
                    XCTAssertEqual(error as? DeviceFailure, .unsupported)
                }
            }
        }

        func testPracticeSupportsSoloIceAndCoachFavorites() throws {
            var current = schedule()
            current.training?[0].ice = .init(minutes: 8, people: 1, goalie: false, drills: ["Staggered entry"])
            try current.validate()
            let entry = NextGameEntry(at: now.date, kind: .training, card: current.glance(at: now))
            XCTAssertEqual(entry.training?.ice?.skaters, 1)
            XCTAssertEqual(entry.training?.target(for: .automatic), .plan)
            current.training?[0].ice = nil
            let card = PhoneStore.Card(schedule: current, received: now)
            let favorite = HockeyWidgetKind.training.controlDestination(in: card, at: now)
            XCTAssertTrue(favorite.absoluteString.contains("section=0"))
        }
    #endif

    func testTrainingTargetsCheckTheActiveClubRoleAndLatestPlan() throws {
        var schedule = schedule()
        let entry = NextGameEntry(at: now.date, kind: .training, card: schedule.glance(at: now))
        let product = Product.current
        #if STRIDE
            XCTAssertEqual(product.training, product.root + "/hone")
        #else
            XCTAssertEqual(product.training, product.root + "/team/hone")
        #endif
        func open(_ url: URL, at time: Int64 = PhoneFixture.now) -> URL? {
            let card = PhoneStore.Card(schedule: schedule, received: now)
            return WidgetLink.destination(for: url, card: card, at: time)
        }
        var links: [(WidgetTarget, String)] = [(.favorite, "0"), (.plan, "plan"), (.onIce, "onice")]
        #if STRIDE
            links += [(.resume, "away"), (.training, "away"), (.workouts, "away")]
        #else
            links.append((.training, "plan"))
        #endif
        for (target, section) in links {
            let url = try XCTUnwrap(open(try XCTUnwrap(entry.url(target))))
            let params = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
            XCTAssertTrue(product.accepts(url))
            XCTAssertEqual(url.path, product.training)
            XCTAssertTrue(params.contains(.init(name: "team", value: team)))
            XCTAssertTrue(params.contains(.init(name: "section", value: section)))
            XCTAssertEqual(
                params.contains(.init(name: "detail", value: "active")),
                section == "away" && target.rawValue != "workouts")
            XCTAssertFalse(params.contains { $0.name == "widget" })
            XCTAssertNotNil(product.destination(String(url.absoluteString.dropFirst(product.home.absoluteString.count - 1))))
        }
        let resume = try XCTUnwrap(entry.destination)
        XCTAssertEqual(open(resume, at: schedule.expires), product.home)
        XCTAssertEqual(open(resume.appending(queryItems: [.init(name: "team", value: "elsewhere")])), product.home)
        XCTAssertEqual(WidgetLink.destination(for: resume, card: nil, at: now), product.home)
        #if STRIDE
            schedule.training?[0].away = nil
        #endif
        let fallback = NextGameEntry(at: now.date, kind: .training, card: schedule.glance(at: now))
        XCTAssertEqual(fallback.training?.target(for: .automatic), .plan)
        XCTAssertFalse(try XCTUnwrap(open(resume)).absoluteString.contains("active"))
        schedule.training = [PhoneTraining(id: team, teamId: teamKey, team: "North", tier: .training)]
        XCTAssertTrue(try XCTUnwrap(open(resume)).absoluteString.contains("section=onice"))
        schedule.training = []
        XCTAssertEqual(open(resume), product.home)
        schedule = self.schedule()
        var other = PhoneFixture.schedule(scope: String(repeating: "f", count: 32))
        other.training = schedule.training
        other.guild = schedule.guild
        schedule = other
        XCTAssertEqual(open(resume), product.home)
    }

    func testTrainingBridgeRejectsMismatchedAndOverbroadPayloads() throws {
        let schedule = schedule()
        try schedule.validate()
        let item = try XCTUnwrap(schedule.training?.first)
        let changed = try JSONSerialization.jsonObject(with: JSONEncoder().encode(item))
        let original = try XCTUnwrap(changed as? [String: Any])
        for (key, value) in [
            ("team", "A\nB"), ("teamId", String(repeating: "c", count: 32)),
            ("id", "other"), ("id", "not&allowed"),
        ] {
            var fields = original
            fields[key] = value
            var invalid = schedule
            invalid.training = [try JSONDecoder().decode(PhoneTraining.self, from: JSONSerialization.data(withJSONObject: fields))]
            XCTAssertThrowsError(try invalid.validate(), key)
        }
        var invalid = schedule
        invalid.training = [item, item]
        XCTAssertThrowsError(try invalid.validate())
        invalid.training = [item]
        invalid.training?[0].ice?.durations = [1]
        XCTAssertThrowsError(try invalid.validate())
        invalid.training?[0].ice = nil
        #if STRIDE
            let mismatch = try JSONSerialization.data(withJSONObject: original.merging(["tier": "hone"]) { _, new in new })
            invalid.training = [try JSONDecoder().decode(PhoneTraining.self, from: mismatch)]
            XCTAssertThrowsError(try invalid.validate())
            invalid.training?[0] = item
            invalid.training?[0].ice = nil
            invalid.training?[0].away = .init(title: "Workout", move: "Jump", reps: "6", set: 2, sets: 2, done: 0, total: 3)
            XCTAssertThrowsError(try invalid.validate())
            invalid.training?[0].away = nil
        #endif
        XCTAssertEqual(invalid.glance(at: now).training?.first?.target(for: .automatic), .favorite)
        invalid.training?[0].favorite = nil
        XCTAssertEqual(invalid.glance(at: now).training?.first?.target(for: .automatic), .onIce)
    }

    func testRoleTapCannotCrossToAnotherGame() throws {
        var schedule = schedule()
        #if STRIDE
            let kind = HockeyWidgetKind.kit
        #else
            let kind = HockeyWidgetKind.roll
            schedule.plans[0].captain = true
        #endif
        let card = schedule.glance(at: now)
        let entry = NextGameEntry(at: now.date, kind: kind, card: card)
        let key = try XCTUnwrap(entry.game?.key)
        let plan = schedule.plans[0]
        let url = try XCTUnwrap(entry.destination)
        XCTAssertFalse(url.absoluteString.contains(plan.id))
        XCTAssertFalse(url.absoluteString.contains(PhoneFixture.guild))
        #if STRIDE
            XCTAssertEqual(entry.game?.dutyNames, ["Pucks"])
            XCTAssertEqual(entry.kitTarget, .bag)
            let travel = NextGameEntry(at: (plan.start - 120 * 60_000).date, kind: .next, card: card)
            XCTAssertEqual(travel.extraSteps.map(\.target), [.arrive, .dress, .end])
            let arrival = NextGameEntry(at: try XCTUnwrap(plan.arrive).date, kind: .kit, card: card)
            XCTAssertEqual(arrival.kitTarget, .rink)
            let steps = GameDay.remaining(try XCTUnwrap(entry.game).state, at: now.date)
            XCTAssertEqual(steps.map(\.target), [.pack, .leave, .arrive, .dress, .start, .end])
            for action in [WidgetTarget.bag, .rink] {
                let target = try XCTUnwrap(schedule.widgetDestination(key: key, target: action, now: now))
                XCTAssertEqual(target.path, Product.current.calendar)
                XCTAssertTrue(target.absoluteString.contains("kit=" + action.rawValue))
                XCTAssertTrue(target.absoluteString.contains("trip=" + plan.id))
            }
            XCTAssertNil(schedule.widgetDestination(key: key, target: .roll, now: now))
        #else
            let roll = try XCTUnwrap(schedule.widgetDestination(key: key, target: .roll, now: plan.start - 60_000))
            XCTAssertTrue(roll.absoluteString.contains("tab=roll"))
            let team = try XCTUnwrap(schedule.widgetDestination(key: key, target: .roll, now: plan.start))
            XCTAssertTrue(team.absoluteString.contains("tab=lineup"))
            XCTAssertNil(schedule.widgetDestination(key: key, target: .rink, now: now))
        #endif
        schedule.plans[0].cancelled = true
        XCTAssertNil(schedule.widgetDestination(key: key, target: .game, now: now))
        XCTAssertEqual(WidgetLink.destination(for: url, card: .init(schedule: schedule, received: now), at: now), Product.current.home)
    }
}
