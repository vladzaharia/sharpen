import UIKit
import WebKit
import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

// Drive the same layout guide as UIKit without a system keyboard, hardware
// keyboard preference, or private simulator fold controls.
private final class FoldView: UIView {
    private let dock = UIKeyboardLayoutGuide()
    override var keyboardLayoutGuide: UIKeyboardLayoutGuide { dock }
}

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

    func testRailOnlyPaysForObstructionsInsideTheShortenedWebView() throws {
        let lower = CGRect(x: 382, y: 584, width: 84, height: 18)
        let keyboard = CGRect(x: 0, y: 602, width: 466, height: 76)
        let docked = try XCTUnwrap(
            RailSpace(bounds: display, safe: safe, reserved: [status, lower], keyboard: keyboard))
        XCTAssertEqual(docked.bottom, 18)
        let floating = try XCTUnwrap(
            RailSpace(bounds: display, safe: safe, reserved: [status, lower], keyboard: keyboard.insetBy(dx: 12, dy: 0)))
        XCTAssertEqual(floating.bottom, 94)
        let hidden = CGRect(x: 0, y: 644, width: 466, height: 34)
        let dismissed = try XCTUnwrap(
            RailSpace(bounds: display, safe: safe, reserved: [status], keyboard: hidden))
        XCTAssertEqual(dismissed.bottom, 34)
    }

    @MainActor
    func testNativeGuideIgnoresFloatingKeyboardsAndRespectsTheSafeBottom() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let host = UIViewController()
        window.rootViewController = host
        window.isHidden = false
        defer { window.isHidden = true }
        let view = try XCTUnwrap(host.view)
        let web = WKWebView(frame: .zero)
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor).isActive = true
        withExtendedLifetime(AdaptiveEdges(view: view, web: web)) {
            window.layoutIfNeeded()
            XCTAssertFalse(view.keyboardLayoutGuide.followsUndockedKeyboard)
            XCTAssertEqual(web.frame, view.safeAreaLayoutGuide.layoutFrame)
        }
    }

    @MainActor
    func testKeyboardFrameFollowsFoldsZoomAndDismissal() async throws {
        let view = FoldView(frame: display)
        let guide = view.keyboardLayoutGuide
        view.addLayoutGuide(guide)
        let height = guide.heightAnchor.constraint(equalToConstant: 372)
        let web = WKWebView(frame: .zero)
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        NSLayoutConstraint.activate([
            height,
            guide.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            guide.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            guide.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            web.topAnchor.constraint(equalTo: view.topAnchor),
        ])
        let edges = AdaptiveEdges(view: view, web: web)
        // The initial blank document exercises the isolated client script
        // without loading a page or depending on a network or server.
        func expectFrame(_ expected: Bool, zoom: String = "", line: UInt = #line) async throws {
            let values = try await web.evaluateJavaScript("""
                ({
                    frame: document.documentElement.hasAttribute('data-sharpen-keyboard-frame'),
                    zoomed: document.documentElement.hasAttribute('data-sharpen-keyboard-zoomed'),
                    scale: document.documentElement.style.getPropertyValue('--sharpen-keyboard-scale')
                })
                """) as? [String: Any]
            XCTAssertEqual(values?["frame"] as? Bool, expected, line: line)
            XCTAssertEqual(values?["zoomed"] as? Bool, !zoom.isEmpty, line: line)
            XCTAssertEqual(values?["scale"] as? String, zoom, line: line)
        }
        view.layoutIfNeeded()
        edges.document(eligible: false)
        edges.update(force: true)
        try await expectFrame(false)
        edges.document(eligible: true)
        edges.update(force: true)
        XCTAssertEqual(web.frame.maxY, 306)
        try await expectFrame(true)

        view.frame.size = CGSize(width: 951, height: 669)
        height.constant = 332
        view.layoutIfNeeded()
        edges.update()
        XCTAssertEqual(web.frame.maxY, 337)
        try await expectFrame(true)
        let scroll = web.scrollView
        scroll.minimumZoomScale = 1
        scroll.maximumZoomScale = 3
        func pinch(_ scale: CGFloat) {
            scroll.zoomScale = scale
            scroll.delegate?.scrollViewDidEndZooming?(scroll, with: nil, atScale: scale)
        }
        pinch(2)
        try await expectFrame(true, zoom: "2")
        pinch(1)
        try await expectFrame(true)

        view.frame = display
        height.constant = 372
        view.layoutIfNeeded()
        edges.update()
        XCTAssertEqual(web.frame.maxY, 306)
        try await expectFrame(true)
        pinch(1.25)
        try await expectFrame(true, zoom: "1.25")
        height.constant = 0
        view.setNeedsLayout()
        view.layoutIfNeeded()
        edges.update()
        XCTAssertEqual(web.frame.maxY, display.maxY)
        try await expectFrame(false)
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
