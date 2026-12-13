import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

final class RailSpaceTests: XCTestCase {
    private let display = CGRect(x: 0, y: 0, width: 466, height: 678)
    private let safe = CGRect(x: 0, y: 0, width: 382, height: 644)
    private let status = CGRect(x: 382, y: 0, width: 84, height: 174)

    func testAsymmetricColumnStartsBelowStatusAndEndsBeforeHomeIndicator() throws {
        let camera = CGRect(x: 399.67, y: 29.33, width: 37, height: 37)
        let rail = try XCTUnwrap(
            RailSpace(bounds: display, safe: safe, reserved: [camera, status], keyboard: .zero))
        XCTAssertEqual(rail.side, "right")
        XCTAssertEqual(rail.left, 0)
        XCTAssertEqual(rail.right, 84)
        XCTAssertEqual(rail.top, 174)
        XCTAssertEqual(rail.bottom, 34)
    }

    func testOppositeSideStatusAndFloatingObstructions() throws {
        let safe = CGRect(x: 84, y: 0, width: 382, height: 644)
        let bottom = CGRect(x: 0, y: 482, width: 84, height: 196)
        let keyboard = CGRect(x: 0, y: 0, width: 185, height: 70)
        let rail = try XCTUnwrap(RailSpace(bounds: display, safe: safe, reserved: [bottom], keyboard: keyboard))
        XCTAssertEqual(rail.side, "left")
        XCTAssertEqual(rail.left, 84)
        XCTAssertEqual(rail.right, 0)
        XCTAssertEqual(rail.top, 70)
        XCTAssertEqual(rail.bottom, 196)
    }

    func testConservativeFallbackWhenSpaceIsFragmentedOrUnreported() {
        let keyboard = CGRect(x: 0, y: 396, width: 466, height: 282)
        let split = CGRect(x: 0, y: 355, width: 466, height: 10)
        XCTAssertNil(RailSpace(bounds: display, safe: safe, reserved: [], keyboard: .zero))
        XCTAssertNil(RailSpace(bounds: display, safe: safe, reserved: [status], keyboard: keyboard))
        XCTAssertNil(RailSpace(bounds: display, safe: safe, reserved: [status, split], keyboard: .zero))
        XCTAssertNil(
            RailSpace(bounds: display, safe: display.insetBy(dx: 8, dy: 8), reserved: [status], keyboard: .zero))
        XCTAssertNil(RailSpace(bounds: display, safe: display, reserved: [status], keyboard: .zero))
    }

    func testThresholdIsContiguousAndUsesTheViewportOrigin() throws {
        let safe = CGRect(x: 0, y: 18, width: 394, height: 626)
        let first = CGRect(x: 394, y: 18, width: 72, height: 286)
        let match = try XCTUnwrap(RailSpace(bounds: display, safe: safe, reserved: [first], keyboard: .zero))
        XCTAssertEqual(match.top, 286)
        XCTAssertEqual(match.bottom, 34)
        XCTAssertNil(
            RailSpace(bounds: display, safe: safe, reserved: [first.offsetBy(dx: 0, dy: 0.2)], keyboard: .zero))
        XCTAssertNil(
            RailSpace(bounds: display, safe: safe.offsetBy(dx: 1, dy: 0), reserved: [first], keyboard: .zero))
    }
}
