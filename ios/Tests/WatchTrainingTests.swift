import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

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

    private func handoff(_ selected: WatchOffer) throws -> (PhoneTraining, WristSession) {
        var phone = PhoneTraining(scope: PhoneFixture.scope)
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
        var restored = try JSONDecoder().decode(PhoneTraining.self, from: JSONEncoder().encode(phone))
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
        let logout = PhoneTraining(scope: "")
        watch.apply(logout.delivery, now: time + 105)
        XCTAssertTrue(watch.pending.isEmpty)
        XCTAssertNil(watch.plan)
    }

    func testExpiredDuplicateAndUnrecognizedResultsCannotSupplyCredit() throws {
        var (phone, watch) = try handoff(offer())
        let stale = phone.delivery
        let plan = try XCTUnwrap(watch.run?.plan)
        XCTAssertFalse(WristReceipt(id: plan.id, started: time, at: time + 1, pauses: [], done: 3).matches(plan, now: time + 2))
        XCTAssertFalse(WristReceipt(id: plan.id, started: time, at: time + 1, pauses: [[time, time+1]], done: 1).matches(plan, now: time + 2))
        watch.expire(time + 3600)
        XCTAssertNil(watch.run)
        watch.apply(stale, now: time + 3601)
        XCTAssertThrowsError(try watch.start(time + 3601))
        XCTAssertTrue(watch.pending.isEmpty)
        XCTAssertTrue(phone.receive(watch.report, now: time+3601))
        XCTAssertTrue(phone.entries.isEmpty)
    }
}
