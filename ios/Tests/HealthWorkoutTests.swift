import HealthKit
import XCTest

@testable import Stride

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
        try await workout.export(at: now, to: sink, current: { sink.current }) { facts in
            XCTAssertEqual(facts.count, 2)
            XCTAssertEqual(facts[0].name, "Strength training")
            // The fifteen paused seconds do not count.
            XCTAssertEqual(facts[0].value, "2:45")
            XCTAssertFalse(facts.contains { ($0.name + $0.value).contains(self.id) })
        }
        XCTAssertEqual(sink.saved, [workout.identifier])
    }

    /// Set FACES (TEST_RUNNER_FACES for xcodebuild) to keep the pictures.
    @MainActor
    func testTheQuestionFitsAndAnswers() async throws {
        let facts = [
            HealthQuestion.Fact(name: "Ice hockey", value: "24:35"),
            HealthQuestion.Fact(name: "Tue, Dec 22", value: "8:16 PM"),
        ]
        for (name, size) in [
            ("normal", UIContentSizeCategory.large), ("large", .extraExtraExtraLarge),
            ("largest", .accessibilityExtraExtraExtraLarge),
        ] {
            for (page, heading, rows, action) in [
                ("save", "Save to Apple Health?", facts, "Save workout"),
                ("off", "Apple Health is off for Stride", [], "Open Settings"),
            ] {
                var answers = [Bool]()
                let question = HealthQuestion(heading, facts: rows, action: action) { answers.append($0) }
                let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
                window.traitOverrides.preferredContentSizeCategory = size
                window.rootViewController = question
                window.isHidden = false
                window.layoutIfNeeded()
                let buttons = descendants(of: question.view).compactMap { $0 as? UIButton }
                XCTAssertEqual(buttons.map { $0.configuration?.title }, ["Cancel", action])
                for button in buttons {
                    XCTAssertGreaterThanOrEqual(button.bounds.height, 48)
                    button.sendActions(for: .primaryActionTriggered)
                }
                XCTAssertEqual(answers, [false, true])
                for label in descendants(of: question.view).compactMap({ $0 as? UILabel }) {
                    let frame = label.convert(label.bounds, to: window)
                    XCTAssertGreaterThanOrEqual(frame.minX, 43)
                    XCTAssertLessThanOrEqual(frame.maxX, 350)
                }
                if let folder = ProcessInfo.processInfo.environment["FACES"] {
                    let image = UIGraphicsImageRenderer(bounds: window.bounds).image {
                        window.layer.render(in: $0.cgContext)
                    }
                    let file = URL(fileURLWithPath: folder).appendingPathComponent("health-\(page)-\(name).png")
                    try XCTUnwrap(image.pngData()).write(to: file)
                }
                window.isHidden = true
            }
        }
    }

    @MainActor
    private func descendants(of view: UIView) -> [UIView] {
        view.subviews.flatMap { [$0] + descendants(of: $0) }
    }
}
