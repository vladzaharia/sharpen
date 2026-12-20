import MapKit
import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

final class DriveEstimateTests: XCTestCase {
    #if STRIDE
        func testRoundingAllowsAWholeSixHoursButNeverShortensALongerDrive() throws {
            for (seconds, minutes) in [(1.0, 1), (60, 1), (60.1, 2), (1510, 26), (6 * 3600, 360)] {
                let estimate = try DriveEstimate(travel: seconds, checked: PhoneFixture.now)
                XCTAssertEqual(estimate.minutes, minutes)
                XCTAssertEqual(estimate.checked, PhoneFixture.now)
            }
            for invalid in [0, -1, .nan, .infinity, 21_601.0] {
                XCTAssertThrowsError(try DriveEstimate(travel: invalid, checked: PhoneFixture.now))
            }
        }

        @MainActor
        func testSelectedRinkIsEphemeralAndCannotCrossAMoveTeamOrAccount() throws {
            let selection = RinkSelections()
            var original = PhoneFixture.schedule()
            original.plans[0].teamId = String(repeating: "1", count: 32)
            let plan = original.plans[0]
            let destination: MKMapItem
            if #available(iOS 26.0, *) {
                destination = MKMapItem(location: CLLocation(latitude: 0, longitude: 0), address: nil)
            } else {
                destination = MKMapItem(
                    placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: 0, longitude: 0)))
            }
            selection.remember(.forCurrentLocation(), for: plan, scope: original.scope)
            XCTAssertNil(selection.rink(for: plan, scope: original.scope))
            selection.remember(destination, for: plan, scope: original.scope)
            selection.reconcile(original, now: original.at)
            XCTAssertTrue(selection.rink(for: plan, scope: original.scope) === destination)
            let other = PhoneFixture.schedule(scope: String(repeating: "d", count: 32))
            XCTAssertNil(selection.rink(for: plan, scope: other.scope))
            var time = original
            time.plans[0].start += 60_000
            var place = original
            place.plans[0].place = "East rink"
            var team = original
            team.plans[0].teamId = String(repeating: "2", count: 32)
            var cancelled = original
            cancelled.plans[0].cancelled = true
            for changed in [time, place, team, other, cancelled] {
                selection.remember(destination, for: plan, scope: original.scope)
                selection.reconcile(changed, now: original.at)
                selection.reconcile(original, now: original.at)
                XCTAssertNil(selection.rink(for: plan, scope: original.scope))
            }
            selection.remember(destination, for: plan, scope: original.scope)
            selection.reconcile(original, now: original.expires)
            XCTAssertNil(selection.rink(for: plan, scope: original.scope))
            selection.remember(destination, for: plan, scope: original.scope)
            selection.clear()
            XCTAssertNil(selection.rink(for: plan, scope: original.scope))
        }

        func testOnlyApprovedDurationAndCheckTimeGoToThePage() throws {
            let summary = DeviceReply(id: "drive", driveMinutes: 40, estimatedAt: PhoneFixture.now)
            let fields = try XCTUnwrap(
                JSONSerialization.jsonObject(with: Data(try summary.encoded().utf8)) as? [String: Any])
            XCTAssertEqual(Set(fields.keys), ["v", "id", "ok", "driveMinutes", "estimatedAt"])
            XCTAssertEqual(fields["driveMinutes"] as? Int, 40)
            XCTAssertEqual(fields["estimatedAt"] as? Int64, PhoneFixture.now)
        }
    #else
        func testTeamDirectionsNeedNoPersonalDrive() throws {
            let plan = PhoneFixture.plan()
            let map = try XCTUnwrap(plan.directionsURL)
            let query = try XCTUnwrap(URLComponents(url: map, resolvingAgainstBaseURL: false)?.queryItems)
            XCTAssertTrue(query.contains(URLQueryItem(name: "daddr", value: plan.place)))
            XCTAssertFalse(query.contains { $0.name == "saddr" })
            for action in ["drive", "wake"] {
                XCTAssertThrowsError(try DeviceRequest.decode("""
                    {"v":1,"id":"old","action":"\(action)","scope":"\(PhoneFixture.scope)","plan":"\(plan.id)"}
                    """)) { error in
                    XCTAssertEqual(error as? DeviceFailure, .unsupported)
                }
            }
        }
    #endif

    func testTwentyDigitGuildRoundTripsWithoutNumberConversion() throws {
        let sample = "99999999999999999999"
        var schedule = PhoneFixture.schedule()
        schedule.guild = sample
        schedule.plans[0] = PhoneFixture.plan(
            path: PhoneFixture.path.replacingOccurrences(of: PhoneFixture.guild, with: sample))
        try schedule.validate()
        XCTAssertTrue(try XCTUnwrap(schedule.plans[0].destination).absoluteString.hasSuffix("guild=\(sample)"))
    }
}
