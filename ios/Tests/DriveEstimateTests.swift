import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

final class DriveEstimateTests: XCTestCase {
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

    func testOnlyApprovedDurationAndCheckTimeGoToThePage() throws {
        let summary = DeviceReply(id: "drive", driveMinutes: 40, estimatedAt: PhoneFixture.now)
        let fields = try XCTUnwrap(
            JSONSerialization.jsonObject(with: Data(try summary.encoded().utf8)) as? [String: Any])
        XCTAssertEqual(Set(fields.keys), ["v", "id", "ok", "driveMinutes", "estimatedAt"])
        XCTAssertEqual(fields["driveMinutes"] as? Int, 40)
        XCTAssertEqual(fields["estimatedAt"] as? Int64, PhoneFixture.now)
    }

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
