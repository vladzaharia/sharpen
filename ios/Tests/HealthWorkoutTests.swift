import HealthKit
import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

final class HealthWorkoutTests: XCTestCase {
    private let start: Int64 = 1_760_000_000_000
    private let id = "8960cfb1-abcd-48c9-a123-0123456789ab"

    private func wire(
        kind: String = "strength", action: String = "workout", extra: String = "",
        pauses: String = "[[1760000060000,1760000075000]]"
    ) -> String {
        """
        {"v":1,"action":"\(action)","id":"work","scope":"\(PhoneFixture.scope)"\(extra),
         "workout":{"kind":"\(kind)","id":"\(id)","start":\(start),"end":\(start + 180_000),"pauses":\(pauses)}}
        """
    }

    func testMappingsTimingAndStableIdentity() throws {
        let strength = try XCTUnwrap(DeviceRequest.decode(wire()).workout)
        let ice = try XCTUnwrap(DeviceRequest.decode(wire(kind: "hockey", pauses: "[]")).workout)
        XCTAssertEqual(strength.kind.activity, .functionalStrengthTraining)
        XCTAssertEqual(ice.kind.activity, .hockey)
        XCTAssertEqual(strength.identifier, "sharpen.workout.\(id)")
        XCTAssertTrue(ice.events.isEmpty)
        XCTAssertEqual(strength.events.map(\.type), [.pause, .resume])
        XCTAssertEqual(strength.events.map { $0.dateInterval.start.milliseconds }, [start + 60_000, start + 75_000])
        XCTAssertEqual(strength.events.map { $0.dateInterval.duration }, [0, 0])
        XCTAssertThrowsError(try strength.validate(now: start - 500_000))
    }

    func testRejectsOtherCommandsBadIDsAndOutOfBoundsPauses() {
        for bad in [
            wire(action: "alerts"), wire(kind: "therapy"), wire(extra: ",\"plan\":\"test\""),
            wire().replacingOccurrences(of: id, with: "participant"),
            wire().replacingOccurrences(of: "\"kind\"", with: "\"note\":\"personal\",\"kind\""),
            wire().replacingOccurrences(of: PhoneFixture.scope, with: "other"),
            wire().replacingOccurrences(of: String(start + 180_000), with: String(start + 86_401_000)),
            wire(pauses: "[[1,2]]"), wire(pauses: "[[]]"), wire(pauses: "[[1760000060000]]"),
            wire(pauses: "[[1760000060000,1760000060000]]"),
            wire(pauses: "[[1760000000001,1760000020000],[1760000015000,1760000075000]]"),
            wire(pauses: "[[1760000000001,1760000180000]]"),
        ] {
            XCTAssertThrowsError(try DeviceRequest.decode(bad))
        }
    }

    @MainActor
    private final class Sink: WorkoutStore {
        var allowed = true
        var asked = false
        var current = true
        var disconnect = false
        var saved = [String]()

        func authorize() async throws {
            asked = true
            if disconnect { current = false }
            guard allowed else { throw DeviceFailure.denied }
        }

        func write(_ workout: HealthWorkout, current: () -> Bool) async throws {
            XCTAssertTrue(current())
            saved.append(workout.identifier)
        }
    }

    @MainActor
    func testCancellationDenialAndChangedAccountCannotSave() async throws {
        let workout = try XCTUnwrap(DeviceRequest.decode(wire()).workout)
        let sink = Sink()
        let now = start + 200_000

        do {
            try await workout.export(at: now, to: sink, current: { sink.current }) { _ in
                throw DeviceFailure.cancelled
            }
            XCTFail("Unexpected save")
        } catch DeviceFailure.cancelled {}
        XCTAssertFalse(sink.asked)
        sink.allowed = false
        do {
            try await workout.export(at: now, to: sink, current: { sink.current }) { _ in }
            XCTFail("Unexpected save")
        } catch DeviceFailure.denied {}
        sink.allowed = true
        sink.disconnect = true
        do {
            try await workout.export(at: now, to: sink, current: { sink.current }) { _ in }
            XCTFail("Unexpected save")
        } catch DeviceFailure.stale {}
        XCTAssertTrue(sink.saved.isEmpty)
        sink.disconnect = false
        sink.current = true
        try await workout.export(at: now, to: sink, current: { sink.current }) { prompt in
            XCTAssertTrue(prompt.contains("Apple Health"))
            XCTAssertTrue(prompt.contains("Strength training"))
            XCTAssertFalse(prompt.contains(self.id))
        }
        XCTAssertEqual(sink.saved, [workout.identifier])
    }
}
