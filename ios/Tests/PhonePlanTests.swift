import EventKit
import UIKit
import UserNotifications
import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

enum PhoneFixture {
    static let now: Int64 = 1_799_366_400_000
    static let guild = "100000000000000002"
    static let scope = String(repeating: "a", count: 32)
    static let reply = String(repeating: "b", count: 32)
    static let game = "29051ad6-7308-4e54-92af-d4e91e6fe88c"

    static var path: String {
        let root = Product.current.root
        #if STRIDE
            return "\(root)/games/\(game)?guild=\(guild)"
        #else
            return "\(root)/\(game)?guild=\(guild)"
        #endif
    }

    static func plan(path: String = path) -> PhonePlan {
        let start = now + 8 * 3_600_000
        return PhonePlan(
            id: game, kind: .game, title: "Owls at Bears", place: "West rink", start: start,
            end: start + 3_600_000, zone: "America/Los_Angeles", path: path, confirmed: true,
            include: true, cancelled: false, leave: start - 65 * 60_000,
            arrive: start - 35 * 60_000, dress: start - 10 * 60_000, pack: start - 90 * 60_000,
            jersey: "Light", duties: ["Bring pucks"])
    }

    static func schedule(scope: String = scope) -> PhoneSchedule {
        PhoneSchedule(
            scope: scope, at: now, expires: now + 36 * 3_600_000, from: now - 3_600_000,
            to: now + 56 * 86_400_000, plans: [plan()])
    }
}

final class PhonePlanTests: XCTestCase {
    private let now = PhoneFixture.now

    @MainActor
    func testBridgeAdmitsOnlyAnInstalledProductMainFrame() {
        let product = Product.current
        let home = product.home
        func accepts(
            main: Bool = true, host: String? = nil, port: Int = 0, document: URL? = nil,
            current: URL? = nil
        ) -> Bool {
            DeviceBridge.accepts(
                mainFrame: main, scheme: "https", host: host ?? product.host, port: port,
                document: document ?? home, current: current ?? home)
        }
        XCTAssertTrue(accepts())
        XCTAssertTrue(accepts(port: 443))
        XCTAssertFalse(accepts(main: false))
        XCTAssertFalse(accepts(host: product.auth))
        XCTAssertFalse(accepts(host: product.launcher))
        XCTAssertFalse(accepts(port: 8443))
        XCTAssertFalse(accepts(document: product.publicURL("/api/logout")))
        XCTAssertFalse(accepts(current: product.publicURL("/auth/discord")))
    }

    func testBoundedProtocolNoUntrustedDestinationsOrDuplicates() throws {
        var schedule = PhoneFixture.schedule()
        let payload = String(decoding: try JSONEncoder().encode(schedule), as: UTF8.self)
        let request = try DeviceRequest.decode(
            "{\"v\":1,\"id\":\"r1\",\"action\":\"sync\",\"snapshot\":\(payload)}")
        XCTAssertEqual(request.snapshot?.plans.first?.id, PhoneFixture.game)
        XCTAssertThrowsError(try DeviceRequest.decode(#"{"v":2,"id":"r1","action":"clear"}"#))
        XCTAssertThrowsError(try DeviceRequest.decode(#"{"v":1,"id":"bad id","action":"clear"}"#))
        XCTAssertThrowsError(try DeviceRequest.decode(String(repeating: "x", count: 1_048_577)))
        for path in [
            "//other.invalid/", "/auth/logout", PhoneFixture.path + "&answer=in",
            PhoneFixture.path + "&check=old", PhoneFixture.path + "&guild=" + PhoneFixture.guild,
            PhoneFixture.path + "&sig=" + String(repeating: "A", count: 22),
        ] {
            XCTAssertNil(PhoneFixture.plan(path: path).destination, path)
        }
        schedule.plans.append(PhoneFixture.plan())
        XCTAssertThrowsError(try schedule.validate())
        schedule.plans.removeLast()
        schedule.expires += 1
        XCTAssertThrowsError(try schedule.validate())
        XCTAssertFalse(ConflictWindow(id: "tooLong", start: now, end: now + 3 * 86_400_000).valid(for: schedule))
    }

    func testPartialCalendarFailureReportsAcceptedCardAndOtherActiveSettings() throws {
        let schedule = PhoneFixture.schedule()
        let request = DeviceRequest(v: 1, id: "sync", action: "sync", snapshot: schedule)
        var result = DeviceReply(id: request.id)
        result.record(DeviceFailure.unavailable)
        XCTAssertNil(result.accepted)
        var settings = PhoneSettings(alerts: true)
        settings.calendar = CalendarDestination(calendarID: "reset", writer: UUID(), detailed: true, active: false)
        result.report(settings, for: request)
        let fields = try XCTUnwrap(
            JSONSerialization.jsonObject(with: Data(try result.encoded().utf8)) as? [String: Any])
        XCTAssertEqual(fields["ok"] as? Bool, false)
        XCTAssertEqual(fields["error"] as? String, "unavailable")
        XCTAssertEqual(fields["accepted"] as? Bool, true)
        XCTAssertEqual(fields["calendar"] as? Bool, false)
        XCTAssertEqual(fields["alerts"] as? Bool, true)
        var action = DeviceReply(id: "calendar")
        action.report(settings, for: DeviceRequest(v: 1, id: action.id, action: "calendar", scope: schedule.scope))
        XCTAssertNil(action.accepted)
    }

    func testOnlyAnExplicitEmptyDisableForgetsConflictCalendars() throws {
        func clears(_ fields: String) throws -> Bool {
            try DeviceRequest.decode(
                "{\"v\":1,\"id\":\"r1\",\"action\":\"conflicts\",\(fields)}"
            ).clearsConflicts
        }
        XCTAssertTrue(try clears(#""enabled":false,"ranges":[]"#))
        XCTAssertFalse(try clears(#""enabled":true,"ranges":[]"#))
        XCTAssertFalse(try clears(#""enabled":false"#))
        XCTAssertFalse(try clears(#""ranges":[]"#))
        XCTAssertFalse(try clears(#""enabled":false,"ranges":[{"id":"g1","start":1,"end":2}]"#))
        XCTAssertThrowsError(try DeviceRequest.decode(#"{"v":1,"id":"r1","action":"sync"}"#))
    }

    func testCardSurvivesRelaunchExpiresAndCannotOverwriteNewerRead() throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = PhoneStore(folder: folder)
        let schedule = PhoneFixture.schedule()
        let deviceTime = now + 5 * 60_000
        try store.save(schedule, at: deviceTime)
        let relaunched = PhoneStore(folder: folder)
        let saved = try XCTUnwrap(relaunched.card(at: deviceTime + 120_000))
        XCTAssertEqual(saved.time(at: deviceTime + 120_000), now + 120_000)
        XCTAssertEqual(saved.schedule.plans.first?.place, "West rink")
        var earlier = schedule
        earlier.at -= 1
        XCTAssertThrowsError(try relaunched.save(earlier, at: deviceTime + 120_000))
        try relaunched.save(schedule, at: deviceTime + 120_000)
        XCTAssertNil(relaunched.card(at: schedule.expires))
        XCTAssertNil(relaunched.card(at: deviceTime + 36 * 3_600_000))
        var settings = PhoneSettings()
        settings.alerts = true
        try store.save(settings, for: schedule)
        let other = PhoneFixture.schedule(scope: String(repeating: "c", count: 32))
        XCTAssertFalse(store.settings(other).alerts)
        try store.save(other, at: deviceTime)
        XCTAssertEqual(relaunched.card(at: deviceTime)?.schedule.scope, other.scope)
        store.clear()
        XCTAssertNil(relaunched.card(at: deviceTime))
    }

    func testOfflinePlanHonoursGuildGameAndExpiry() throws {
        let schedule = PhoneFixture.schedule()
        let plan = schedule.plans[0]
        let saved = PhoneStore.Card(schedule: schedule, received: now)
        let product = Product.current
        let url = try XCTUnwrap(plan.destination)
        let another = product.home.appending(queryItems: [.init(name: "guild", value: "100000000000000003")])
        XCTAssertEqual(OfflinePlan(card: saved, for: url, now: now)?.plan.id, plan.id)
        XCTAssertEqual(OfflinePlan(card: saved, for: product.home, now: now)?.plan.id, plan.id)
        XCTAssertNil(OfflinePlan(card: saved, for: another, now: now))
        XCTAssertNil(OfflinePlan(card: saved, for: url, now: plan.end))
        XCTAssertNil(OfflinePlan(card: saved, for: url, now: schedule.expires))
        XCTAssertNil(OfflinePlan(card: saved, for: product.publicURL("/auth"), now: now))
    }

    func testOfflineGameWinsOverAnEarlierSlotWithoutFallingBackAcrossClubs() throws {
        var schedule = PhoneFixture.schedule()
        schedule.guild = PhoneFixture.guild
        let product = Product.current
        let early = PhonePlan(
            id: "slot", kind: .sharpening, title: "Sharpening", place: "",
            start: now + 60_000, end: now + 120_000,
            zone: "America/Los_Angeles", path: product.calendar + "?guild=" + PhoneFixture.guild,
            confirmed: true, include: true, cancelled: false)
        schedule.plans.insert(early, at: 0)
        let saved = PhoneStore.Card(schedule: schedule, received: now)
        let home = OfflinePlan(card: saved, for: product.home, now: now)
        XCTAssertEqual(home?.plan.id, PhoneFixture.game)
        let wrongClub = product.publicURL(product.calendar).appending(queryItems: [
            .init(name: "guild", value: "99999999999999999999")
        ])
        XCTAssertNil(OfflinePlan(card: saved, for: wrongClub, now: now))
        let wrongTeam = product.publicURL(product.calendar).appending(queryItems: [
            .init(name: "team", value: "different")
        ])
        XCTAssertNil(OfflinePlan(card: saved, for: wrongTeam, now: now))
        #if STRIDE
            let sharpening = product.publicURL(product.root + "/sharpening")
            XCTAssertEqual(OfflinePlan(card: saved, for: sharpening, now: now)?.plan.id, "slot")
        #endif
    }

    func testChangesUseStableKeysAndOneDepartureOwner() throws {
        let before = PhoneFixture.schedule()
        var after = before
        after.plans[0].start += 1_800_000
        after.plans[0].place = "East rink"
        let plan = after.plans[0]
        let a = after.notices(previous: before, settings: PhoneSettings(), departures: [plan.id], now: now)
        let change = try XCTUnwrap(a.first(where: { $0.kind == .change }))
        XCTAssertTrue(change.body.contains("West rink"))
        XCTAssertTrue(change.body.contains("East rink"))
        XCTAssertFalse(a.contains(where: { $0.kind == .leave }))
        let b = after.notices(previous: after, settings: PhoneSettings(), departures: [], now: now)
        XCTAssertFalse(b.contains(where: { $0.kind == .change }))
        XCTAssertEqual(b.filter { $0.kind == .leave }.map(\.time), [plan.leave])
        after.plans[0].cancelled = true
        let cancelled = after.notices(previous: before, settings: PhoneSettings(), departures: [], now: now)
        XCTAssertEqual(cancelled.map(\.id), [change.id])
        XCTAssertFalse(cancelled[0].directions)
        after.plans = []
        XCTAssertTrue(after.notices(previous: before, settings: PhoneSettings(), departures: [], now: now).isEmpty)
    }

    func testPermissionedActionsAndResponseRevision() throws {
        for category in PlanNotice.categories() {
            XCTAssertTrue(category.actions.allSatisfy { $0.options.contains(.authenticationRequired) })
        }
        var schedule = PhoneFixture.schedule()
        schedule.plans[0].confirmed = false
        schedule.plans[0].reply = PhoneFixture.reply
        let plan = schedule.plans[0]
        let notices = schedule.notices(previous: nil, settings: PhoneSettings(), departures: [], now: now)
        let tap = NotificationAction(
            key: schedule.key(plan.id), action: "in", check: PhoneFixture.reply, duty: nil)
        func destination(for schedule: PhoneSchedule) -> URL? {
            guard let plan = schedule.plans.first(where: { schedule.key($0.id) == tap.key }) else { return nil }
            return NoticeRoute(plan, schedule: schedule, settings: PhoneSettings()).destination(for: tap, now: now)
        }
        #if STRIDE
            XCTAssertEqual(notices.map(\.kind), [.answer])
            XCTAssertTrue(destination(for: schedule)?.query?.contains("answer=in") == true)
            schedule.plans[0].reply = String(repeating: "e", count: 32)
        #else
            XCTAssertTrue(notices.isEmpty)
        #endif
        XCTAssertEqual(destination(for: schedule), plan.destination)
        let other = PhoneFixture.schedule(scope: String(repeating: "c", count: 32))
        XCTAssertNil(destination(for: other))
    }

    #if STRIDE
        func testDutyCheckOffSnoozeAndHandoff() throws {
            var schedule = PhoneFixture.schedule()
            let plan = schedule.plans[0]
            let id = schedule.key(plan.id)
            let fingerprint = try XCTUnwrap(schedule.dutyKey(plan))
            var settings = PhoneSettings()
            func due() -> Int64? {
                schedule.notices(previous: nil, settings: settings, departures: [], now: now)
                    .first(where: { $0.kind == .pack })?.time
            }
            XCTAssertEqual(due(), plan.pack)
            settings.duties[id] = PhoneSettings.Duty(fingerprint: fingerprint, snooze: now + 600_000)
            XCTAssertEqual(due(), now + 600_000)
            settings.duties[id] = PhoneSettings.Duty(fingerprint: fingerprint, snooze: nil)
            XCTAssertNil(due())
            schedule.plans[0].duties = ["Bring jerseys"]
            XCTAssertEqual(due(), plan.pack)
            schedule.plans[0].duties = []
            XCTAssertNil(due())
        }
    #endif
}
