import XCTest

@testable import Stride

final class WatchTrainingTests: XCTestCase {
    let member = String(repeating: "a", count: 32)
    private let time = 1_760_000_000

    private func offer(_ goalie: Bool = false) -> WatchOffer {
        let card = WatchOffer.Card(
            title: "Seal the post", setup: "1 goalie · No shots", cue: "Set your blade",
            steps: ["Find the post."],
            map: .init(crop: [0, 0, 100, 60], routes: [.init(points: [[12, 41]], label: "0", role: .goalie)]))
        return WatchOffer(
            title: "Post play", cards: [card, card],
            intervals: (0...1).map { .init(card: $0, target: "Balance", seconds: 60, rest: 0) },
            recipe: .init(kind: .hockey, counts: [1, 2], drills: goalie ? [41, 44] : [6, 6], goalie: goalie))
    }

    private func strength() -> WatchOffer {
        WatchOffer(
            title: "Squats",
            cards: [.init(title: "Squat", setup: "No equipment", cue: "Stand tall", steps: ["Bend your knees."])],
            intervals: (0...1).map { .init(card: 0, target: "Set \($0 + 1)", seconds: 0, rest: $0 == 0 ? 30 : 0) },
            recipe: .init(kind: .strength, lines: [
                .init(id: "squat", sets: [.init(value: 8), .init(value: 6)], rest: 30)
            ]))
    }

    private func handoff(_ selected: WatchOffer) throws -> (WatchInbox, WristSession) {
        var phone = WatchInbox(scope: PhoneFixture.scope)
        _ = try phone.reconcile(.init(member: member, plus: true, offer: selected), now: time, expires: time + 3600)
        var watch = WristSession()
        watch.apply(phone.delivery, now: time)
        try watch.start(time)
        return (phone, watch)
    }

    func testBridgeScopeAndTypedOffers() throws {
        var selected = offer(true)
        let request = TrainingRequest(member: member, plus: true, offer: selected)
        let json = String(decoding: try JSONEncoder().encode(request), as: UTF8.self)
        let wire = """
            {"v":1,"id":"watch","action":"training","scope":"\(PhoneFixture.scope)","training":\(json)}
            """
        XCTAssertEqual(try DeviceRequest.decode(wire).training?.offer, selected)
        XCTAssertThrowsError(try DeviceRequest.decode(wire.replacingOccurrences(of: "action\":\"training", with: "action\":\"clock")))
        XCTAssertThrowsError(try DeviceRequest.decode(wire.replacingOccurrences(of: PhoneFixture.scope, with: "invalid")))
        selected.intervals[0].card = -1
        XCTAssertThrowsError(try selected.validate())
        selected = offer()
        selected.cards[0].map?.crop = [0, 1]
        XCTAssertThrowsError(try selected.validate())
        XCTAssertThrowsError(try TrainingRequest(member: member, plus: false, offer: strength()).validate())
        XCTAssertThrowsError(try TrainingRequest(member: "x", plus: true, offer: offer()).validate())
        let (phone, _) = try handoff(offer(true))
        let transfer = String(decoding: try JSONEncoder().encode(phone.delivery), as: UTF8.self)
        for forbidden in [member, PhoneFixture.scope, "recipe", "roster", "note", "scope", "csrf"] {
            XCTAssertFalse(transfer.contains(forbidden))
        }
    }

    func testRinkMomentsUseTheAuthoredReadAndOnlyOffsetTheJersey() throws {
        var choice = offer()
        var map = try XCTUnwrap(choice.cards[0].map)
        map.crop = [0,0,144,86.4]
        map.beats = ["Begin", "Look", "Finish"]
        map.routes = [
            .init(points: [[20,42],[96,42]], read: [60,42], label: "19", role: .lead),
            .init(points: [[20,45],[105,42]], read: [60,45], label: "p", role: .puck),
            .init(points: [[110,70]], read: [115,70], exit: 2, label: "B", role: .partner)
        ]
        map.cones = [[20,36]]
        choice.cards[0].map = map
        try choice.validate()
        let size = CGSize(width:144, height:86.4)
        let frames = RinkMoment.allCases.map { RinkPlacement(map, at:$0, size:size) }
        XCTAssertEqual(frames.map { $0.players.first?.skate.x }, [20,60,96])
        XCTAssertEqual(frames.map { $0.players.count }, [2,2,1])
        XCTAssertEqual(frames[1].pucks.first, CGPoint(x:60, y:45))
        XCTAssertEqual(frames[0].cones.first, CGPoint(x:20, y:36))
        let leader = try XCTUnwrap(frames[1].players.first)
        XCTAssertNotEqual(leader.skate, leader.sweater)
        choice.cards[0].map?.routes[0].read = [5]
        XCTAssertThrowsError(try choice.validate())
        choice.cards[0].map = map
        choice.cards[0].map?.beats = ["Incomplete"]
        XCTAssertThrowsError(try choice.validate())
    }

    func testCountdownNeverAdvancesWithoutCompletionAndPauseSurvivesRestart() throws {
        let (_, ready) = try handoff(offer(true))
        var watch = ready
        XCTAssertEqual(watch.run?.clock(time + 70), 0)
        XCTAssertEqual(watch.run?.done, 0)
        XCTAssertTrue(watch.pending.isEmpty)
        try watch.pause(time + 75)
        XCTAssertNil(watch.run?.deadline)
        XCTAssertThrowsError(try watch.advance(time + 80))
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = TrainingFile("watch-state", in: folder)
        try file.save(watch)
        var restored = try XCTUnwrap(file.load(WristSession.self))
        try restored.pause(time + 105)
        try restored.advance(time + 120)
        XCTAssertEqual(restored.run?.interval.card, 1)
        XCTAssertEqual(restored.run?.clock(time + 121), 59)
        try restored.pause(time + 125)
        try restored.finish(time + 200)
        let receipt = try XCTUnwrap(restored.pending.first)
        XCTAssertEqual(receipt.done, 1)
        XCTAssertEqual(receipt.pauses, [[time + 75, time + 105]])
        XCTAssertEqual(receipt.at, time + 125)
        XCTAssertNil(restored.run)
    }

    private func changing(_ report: WristReport, edits: [[Int]]) -> WristReport {
        var pending = report.pending
        pending[0].edits = edits
        return WristReport(epoch: report.epoch, pending: pending, revision: report.revision, retained: report.retained)
    }

    func testActualSetsKeepOrderAndLoadAcrossAnOfflineSuperset() throws {
        var chosen = strength()
        chosen.unit = .lb
        chosen.cards.append(.init(title: "Side hold", setup: "Mat", cue: "Stack hips",
                                  steps: ["Lift"], eachSide: true))
        chosen.intervals[0].rest = 0
        chosen.intervals.insert(.init(card: 1, target: "20 sec each side", seconds: 40, rest: 10), at: 1)
        chosen.recipe.lines?[0].pair = true
        chosen.recipe.lines?[0].sets[0].grams = 10_000
        chosen.recipe.lines?[0].sets[1].kind = "Drop"
        chosen.recipe.lines?.append(.init(id: "side", sets: [.init(value: 20)], rest: 10))
        var (phone, watch) = try handoff(chosen)
        let first = try XCTUnwrap(watch.run?.set)
        XCTAssertEqual(first.weight, 22.05, accuracy: 0.001)
        XCTAssertEqual(first.load(first.weight), 10_000)
        XCTAssertEqual(first.load(15), 6804)
        XCTAssertThrowsError(try watch.advance(time + 10, actual: (0, 5000)))
        XCTAssertThrowsError(try watch.advance(time + 10, actual: (1000, 0)))
        XCTAssertThrowsError(try watch.advance(time + 10, actual: (6, 1_000_001)))
        try watch.advance(time + 10, actual: (6, first.load(first.weight)))
        XCTAssertTrue(try XCTUnwrap(watch.run?.set).timed)
        try watch.advance(time + 41, actual: (15, 0))
        XCTAssertThrowsError(try watch.advance(time + 43, actual: (1, 0)))
        try watch.advance(time + 51)
        watch = try JSONDecoder().decode(WristSession.self, from: JSONEncoder().encode(watch))
        try watch.advance(time + 62, actual: (4, first.load(15)))
        XCTAssertFalse(phone.receive(changing(watch.report, edits: [[0, 1, 0], [0, 2, 0]]), now: time + 82))
        XCTAssertFalse(phone.receive(changing(watch.report, edits: [[3, 2, 0]]), now: time + 82))
        XCTAssertFalse(phone.receive(changing(watch.report, edits: [[0, 2, -1]]), now: time + 82))
        XCTAssertTrue(phone.receive(watch.report, now: time + 82))
        XCTAssertFalse(phone.receive(watch.report, now: time + 84))
        let result = try phone.reconcile(.init(member: member, plus: true), now: time + 85, expires: time + 500)
        XCTAssertEqual(result?.done, 3)
        let lines = try XCTUnwrap(result?.recipe.lines)
        XCTAssertEqual(lines[0].sets, [.init(value: 6, grams: 10_000), .init(value: 4, grams: 6804, kind: "Drop")])
        XCTAssertEqual(lines[1].sets, [.init(value: 15)])
        XCTAssertEqual(chosen.recipe.lines?[0].sets[0].value, 8)
    }

    func testRecordedEditsCannotExtendAnEarlyFinishOrChangeADrill() throws {
        var chosen = strength()
        chosen.unit = .kg
        var (phone, watch) = try handoff(chosen)
        try watch.advance(time + 8, actual: (7, 12_500))
        try watch.finish(time + 9)
        XCTAssertFalse(phone.receive(changing(watch.report, edits: [[1, 10, 0]]), now: time + 10))
        XCTAssertTrue(phone.receive(watch.report, now: time + 12))
        let finished = try XCTUnwrap(phone.entries.first?.result)
        XCTAssertEqual(finished.done, 1)
        XCTAssertEqual(finished.recipe.lines?.first?.sets.first, .init(value: 7, grams: 12_500))
        var (rink, goalie) = try handoff(offer(true))
        XCTAssertThrowsError(try goalie.advance(time + 5, actual: (2, 5)))
        try goalie.advance(time + 30)
        try goalie.finish(time + 35)
        XCTAssertFalse(rink.receive(changing(goalie.report, edits: [[0, 8, 0]]), now: time + 40))
        XCTAssertTrue(rink.receive(goalie.report, now: time + 40))
    }

    func testStepsStandUnderTheirHeadsAndAnOlderPlanKeepsThemInOne() throws {
        var card = offer().cards[0]
        card.steps = ["Set the cones.", "Look first.", "Pass.", "On 4 of 5, stop."]
        XCTAssertEqual(card.parts, [card.steps])
        card.starts = [1, 3]
        XCTAssertTrue(card.valid)
        XCTAssertEqual(card.parts, [["Set the cones."], ["Look first.", "Pass."], ["On 4 of 5, stop."]])
        for wrong in [[0, 1], [2, 1], [1, 1], [1, 4], [1, 2, 3], [-1]] {
            card.starts = wrong
            XCTAssertFalse(card.valid, "\(wrong)")
        }
    }

    func testWhatWaitsIsNamedByItsKindAndThePhoneIsNotToldIt() throws {
        var (_, watch) = try handoff(offer())
        try watch.advance(time + 10)
        try watch.finish(time + 20)
        XCTAssertEqual(watch.waiting, [.hockey])
        let saved = try JSONEncoder().encode(watch)
        XCTAssertEqual(try JSONDecoder().decode(WristSession.self, from: saved).waiting, [.hockey])
        XCTAssertFalse(String(decoding: try JSONEncoder().encode(watch.report), as: UTF8.self).contains("hockey"))
        // A finish kept by an earlier version has no kind and still counts.
        var older = try XCTUnwrap(JSONSerialization.jsonObject(with: saved) as? [String: Any])
        older["kinds"] = nil
        let restored = try JSONDecoder().decode(WristSession.self, from: JSONSerialization.data(withJSONObject: older))
        XCTAssertEqual(restored.pending, watch.pending)
        XCTAssertEqual(restored.waiting, [.strength])
    }

    func testLargestOfflineBatchFitsOneReport() throws {
        let pauses = (0..<200).map { [time + $0 * 3, time + $0 * 3 + 1] }
        let edits = (0..<144).map { [$0, 3600, 1_000_000] }
        let pending = (0..<8).map { _ in
            WristReceipt(id: UUID().uuidString, started: time, at: time + 1000,
                         pauses: pauses, done: 144, edits: edits)
        }
        let report = WristReport(epoch: UUID().uuidString, pending: pending, revision: 77,
                                 retained: [UUID().uuidString, UUID().uuidString])
        XCTAssertLessThan(try JSONEncoder().encode(report).count, 65_000)
    }

    func testWatchFinishIsDurableUntilOriginAcknowledgesAndNotReplayed() throws {
        var (phone, watch) = try handoff(strength())
        try watch.advance(time + 20)
        XCTAssertEqual(watch.run?.clock(time + 25), 25)
        XCTAssertEqual(watch.run?.rest, 30)
        try watch.advance(time + 26)
        XCTAssertEqual(watch.run?.done, 1)
        try watch.advance(time + 60)
        let report = watch.report
        XCTAssertTrue(phone.receive(report, now: time + 65))
        XCTAssertFalse(phone.receive(report, now: time + 70))
        let wrong = TrainingRequest(member: String(repeating: "b", count: 32), plus: true, acknowledge: report.pending[0].id)
        XCTAssertNil(try phone.reconcile(wrong, now: time + 100, expires: time + 3600))
        let read = TrainingRequest(member: member, plus: true)
        let result = try XCTUnwrap(try phone.reconcile(read, now: time + 110, expires: time + 3600))
        XCTAssertEqual(result.done, 2)
        XCTAssertEqual(result.recipe, strength().recipe)
        var restored = try JSONDecoder().decode(WatchInbox.self, from: JSONEncoder().encode(phone))
        XCTAssertEqual(try restored.reconcile(read, now: time + 115, expires: time + 3600), result)
        let ack = TrainingRequest(member: member, plus: true, acknowledge: result.id)
        XCTAssertNil(try restored.reconcile(ack, now: time + 120, expires: time + 3600))
        watch.apply(restored.delivery, now: time + 120)
        XCTAssertTrue(watch.pending.isEmpty)
        XCTAssertNil(watch.plan)
        XCTAssertFalse(restored.receive(report, now: time + 125))
        XCTAssertThrowsError(try watch.start(time + 130))
    }

    func testOldestReceiptExpiresAtItsFinishEvenIfThePlanWasValidForLonger() throws {
        var chosen = strength()
        chosen.recipe.name = chosen.title
        var (phone, watch) = try handoff(chosen)
        let start = time + 2
        try watch.advance(start)
        try watch.finish(start + 1)
        XCTAssertTrue(phone.receive(watch.report, now: start + 1))
        let read = TrainingRequest(member: member, plus: true)
        let cutoff = start + 1 + 3 * 86400
        XCTAssertEqual(try phone.reconcile(read, now: cutoff, expires: cutoff + 300)?.recipe.name, chosen.title)
        XCTAssertNil(try phone.reconcile(read, now: cutoff + 1, expires: cutoff + 300))
        XCTAssertTrue(phone.entries.isEmpty)
        XCTAssertEqual(phone.delivery.acknowledged, [watch.pending[0].id])
        chosen.recipe.saved = UUID().uuidString
        XCTAssertThrowsError(try chosen.validate())
        chosen.recipe.name = nil
        XCTAssertNoThrow(try chosen.validate())
        chosen.recipe.saved = "private notes"
        XCTAssertThrowsError(try chosen.validate())
    }

    func testNewPlanQueuesWithoutInterruptingAndRevocationClearsOnlyThisMember() throws {
        var (phone, watch) = try handoff(offer())
        let first = try XCTUnwrap(watch.run?.plan.id)
        let previous = phone.delivery
        _ = try phone.reconcile(.init(member: member, plus: true, offer: strength()), now: time + 5, expires: time + 1000)
        watch.apply(phone.delivery, now: time + 10)
        watch.apply(previous, now: time + 15)
        XCTAssertEqual(watch.run?.plan.id, first)
        XCTAssertEqual(watch.plan?.kind, .strength)
        _ = try phone.reconcile(.init(member: member, plus: false), now: time + 20, expires: time + 3600)
        watch.apply(phone.delivery, now: time + 22)
        XCTAssertNil(watch.plan)
        XCTAssertEqual(watch.run?.plan.id, first)
        try watch.advance(time + 40)
        try watch.advance(time + 100)
        XCTAssertEqual(watch.pending.count, 1)
        let logout = WatchInbox(scope: "")
        watch.apply(logout.delivery, now: time + 105)
        XCTAssertTrue(watch.pending.isEmpty)
        XCTAssertNil(watch.plan)
    }

    func testExpiredDuplicateAndUnrecognizedResultsCannotSupplyCredit() throws {
        var (phone, watch) = try handoff(offer())
        let stale = phone.delivery
        let plan = try XCTUnwrap(watch.run?.plan)
        XCTAssertFalse(WristReceipt(id: plan.id, started: time, at: time + 1, pauses: [], done: 3).matches(plan, now: time + 2))
        XCTAssertFalse(WristReceipt(id: plan.id, started: time, at: time + 1, pauses: [[time, time + 1]], done: 1).matches(plan, now: time + 2))
        watch.expire(time + 3600)
        XCTAssertNil(watch.run)
        watch.apply(stale, now: time + 3601)
        XCTAssertThrowsError(try watch.start(time + 3601))
        XCTAssertTrue(watch.pending.isEmpty)
        XCTAssertTrue(phone.receive(watch.report, now: time + 3601))
        XCTAssertTrue(phone.entries.isEmpty)
    }
}
