import XCTest

#if RALLY
    @testable import Rally
#else
    @testable import Stride
#endif

final class HapticsTests: XCTestCase {
    func testOnlyKnownFeelsOnTheirOwnAction() throws {
        for feel in Feel.allCases {
            let request = try DeviceRequest.decode(#"{"v":1,"id":"a","action":"feel","kind":"\#(feel.rawValue)"}"#)
            XCTAssertEqual(request.kind, feel)
        }
        for bad in [
            #"{"v":1,"id":"a","action":"feel"}"#,
            #"{"v":1,"id":"a","action":"feel","kind":"buzz"}"#,
            #"{"v":1,"id":"a","action":"clear","kind":"tick"}"#,
        ] {
            XCTAssertThrowsError(try DeviceRequest.decode(bad))
        }
    }

    @MainActor
    func testCallsCloserThanFiftyMillisecondsAreDropped() {
        let haptics = Haptics()
        XCTAssertTrue(haptics.admits(at: 10))
        XCTAssertFalse(haptics.admits(at: 10.049))
        XCTAssertTrue(haptics.admits(at: 10.051))
    }
}
