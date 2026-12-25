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
            RailSpace(
                bounds: display, safe: safe, reserved: [status, lower], keyboard: keyboard.insetBy(dx: 12, dy: 0)))
        XCTAssertEqual(floating.bottom, 94)
        let hidden = CGRect(x: 0, y: 644, width: 466, height: 34)
        let dismissed = try XCTUnwrap(
            RailSpace(bounds: display, safe: safe, reserved: [status], keyboard: hidden))
        XCTAssertEqual(dismissed.bottom, 34)
    }

    /// The web view starts at the window's top, so the rail is measured from there
    /// and still starts below the clock.
    func testRailTopCountsTheStripAboveTheSafeArea() throws {
        let safe = CGRect(x: 0, y: 18, width: 382, height: 626)
        let rail = try XCTUnwrap(RailSpace(bounds: display, safe: safe, reserved: [status], keyboard: .zero))
        XCTAssertEqual(rail.top, 174)
        XCTAssertEqual(rail.bottom, 34)
    }

    @MainActor
    func testNativeGuideIgnoresFloatingKeyboardsAndReachesTheBottomEdge() throws {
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
        web.topAnchor.constraint(equalTo: view.topAnchor).isActive = true
        withExtendedLifetime(AdaptiveEdges(view: view, web: web)) {
            window.layoutIfNeeded()
            XCTAssertFalse(view.keyboardLayoutGuide.followsUndockedKeyboard)
            XCTAssertEqual(web.frame.minY, view.bounds.minY)
            XCTAssertEqual(web.frame.maxY, view.bounds.maxY)
            XCTAssertEqual(web.frame.minX, view.bounds.minX)
            XCTAssertEqual(web.frame.width, view.bounds.width)
        }
    }

    @MainActor
    func testThePageReachesTheTopOfTheWindowUnderTheClock() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let owner = AppController(start: try XCTUnwrap(URL(string: "about:blank")))
        window.rootViewController = owner
        window.isHidden = false
        defer { window.isHidden = true }
        window.layoutIfNeeded()
        let web = try XCTUnwrap(owner.view.subviews.compactMap { $0 as? WKWebView }.first)
        XCTAssertGreaterThan(owner.view.safeAreaInsets.top, 0)
        XCTAssertEqual(web.frame.minY, owner.view.bounds.minY)
        XCTAssertEqual(web.frame.maxY, owner.view.bounds.maxY)
    }

    @MainActor
    private func editingView(frame: CGRect, keyboard: CGFloat) -> (
        FoldView, NSLayoutConstraint, WKWebView, AdaptiveEdges
    ) {
        let view = FoldView(frame: frame)
        let guide = view.keyboardLayoutGuide
        view.addLayoutGuide(guide)
        let height = guide.heightAnchor.constraint(equalToConstant: keyboard)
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
        return (view, height, web, edges)
    }

    @MainActor
    func testKeyboardCanCoverMoreThanItsGuideAfterRotation() {
        let frame = CGRect(x: 0, y: 0, width: 375, height: 812)
        let (view, height, web, edges) = editingView(frame: frame, keyboard: 371)
        let keyboard = CGRect(x: 0, y: 407, width: 375, height: 405)
        view.layoutIfNeeded()
        edges.document(eligible: true)
        // The fixture has no window to run the next layout pass.
        func layout() {
            view.setNeedsLayout()
            view.layoutIfNeeded()
        }
        func report(_ end: CGRect) -> CGFloat {
            edges.keyboardChanged(to: end)
            layout()
            return web.frame.maxY
        }

        XCTAssertEqual(web.frame.maxY, 441)
        XCTAssertEqual(report(keyboard), 407)
        XCTAssertEqual(report(.zero), 441)
        // A floating keyboard, a different orientation and a lower edge
        // cannot override the current window's keyboard guide.
        XCTAssertEqual(report(keyboard.insetBy(dx: 8, dy: 0)), 441)
        XCTAssertEqual(report(CGRect(x: 0, y: 76, width: 812, height: 299)), 441)
        XCTAssertEqual(report(CGRect(x: 0, y: 492, width: 375, height: 320)), 441)
        XCTAssertEqual(report(keyboard), 407)
        for newHeight: CGFloat in [405, 420, 0] {
            height.constant = newHeight
            layout()
            XCTAssertEqual(view.keyboardLayoutGuide.layoutFrame.height, newHeight)
            edges.update()
            layout()
            XCTAssertEqual(web.frame.maxY, frame.height - newHeight)
        }
    }

    @MainActor
    func testRotationCannotMoveTapTargetsAwayFromAFixedEditor() {
        // A compact phone after rotating back with its keyboard still up.
        let frame = CGRect(x: 0, y: 0, width: 375, height: 647)
        let (view, height, web, edges) = editingView(frame: frame, keyboard: 328)
        view.layoutIfNeeded()
        let scroll = web.scrollView
        XCTAssertEqual(scroll.bounds.height, 319)
        func reveal(_ y: CGFloat, extraHeight: CGFloat = 0) -> CGPoint {
            scroll.contentSize = CGSize(width: 400, height: scroll.bounds.height + extraHeight)
            scroll.setContentOffset(CGPoint(x: 4, y: y), animated: false)
            return scroll.contentOffset
        }

        edges.document(eligible: false)
        edges.update(force: true)
        XCTAssertEqual(reveal(164).y, 164)
        edges.document(eligible: true)
        edges.update(force: true)
        XCTAssertEqual(reveal(172), CGPoint(x: 4, y: 0))
        XCTAssertEqual(reveal(164).y, 0)
        XCTAssertEqual(reveal(-8).y, -8)
        XCTAssertEqual(reveal(172, extraHeight: 521).y, 172)
        scroll.contentInset.bottom = 20
        XCTAssertEqual(reveal(12).y, 12)
        scroll.contentInset = .zero
        scroll.delegate?.scrollViewDidEndZooming?(scroll, with: nil, atScale: 1.25)
        XCTAssertEqual(reveal(28).y, 28)
        scroll.delegate?.scrollViewDidEndZooming?(scroll, with: nil, atScale: 1)
        height.constant = 0
        view.setNeedsLayout()
        view.layoutIfNeeded()
        edges.update()
        XCTAssertEqual(reveal(24).y, 24)
    }

    @MainActor
    func testKeyboardFrameFollowsFoldsZoomAndDismissal() throws {
        let (view, height, web, edges) = editingView(frame: display, keyboard: 372)
        // The initial blank document exercises the isolated client script
        // without loading a page or depending on a network or server.
        func expectFrame(_ expected: Bool, zoom: String = "", line: UInt = #line) throws {
            var answer: Result<Any, any Error>?
            web.evaluateJavaScript(
                """
                ({
                    frame: document.documentElement.hasAttribute('data-sharpen-keyboard-frame'),
                    zoomed: document.documentElement.hasAttribute('data-sharpen-keyboard-zoomed'),
                    scale: document.documentElement.style.getPropertyValue('--sharpen-keyboard-scale')
                })
                """, in: nil, in: .page
            ) { answer = $0 }
            try until("The page never answered") { answer != nil }
            let values = try answer?.get() as? [String: Any]
            XCTAssertEqual(values?["frame"] as? Bool, expected, line: line)
            XCTAssertEqual(values?["zoomed"] as? Bool, !zoom.isEmpty, line: line)
            XCTAssertEqual(values?["scale"] as? String, zoom, line: line)
        }
        view.layoutIfNeeded()
        edges.document(eligible: false)
        edges.update(force: true)
        try expectFrame(false)
        edges.document(eligible: true)
        edges.update(force: true)
        XCTAssertEqual(web.frame.maxY, 306)
        try expectFrame(true)

        view.frame.size = CGSize(width: 951, height: 669)
        height.constant = 332
        view.layoutIfNeeded()
        edges.update()
        XCTAssertEqual(web.frame.maxY, 337)
        try expectFrame(true)
        let scroll = web.scrollView
        scroll.minimumZoomScale = 1
        scroll.maximumZoomScale = 3
        func pinch(_ scale: CGFloat) {
            scroll.zoomScale = scale
            scroll.delegate?.scrollViewDidEndZooming?(scroll, with: nil, atScale: scale)
        }
        pinch(2)
        try expectFrame(true, zoom: "2")
        pinch(1)
        try expectFrame(true)

        view.frame = display
        height.constant = 372
        view.layoutIfNeeded()
        edges.update()
        XCTAssertEqual(web.frame.maxY, 306)
        try expectFrame(true)
        pinch(1.25)
        try expectFrame(true, zoom: "1.25")
        height.constant = 0
        view.setNeedsLayout()
        view.layoutIfNeeded()
        edges.update()
        XCTAssertEqual(web.frame.maxY, display.maxY)
        try expectFrame(false)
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
        XCTAssertEqual(match.top, 304)
        XCTAssertEqual(match.bottom, 34)
        XCTAssertNil(
            RailSpace(bounds: display, safe: safe, reserved: [first.offsetBy(dx: 0, dy: 0.2)], keyboard: .zero))
        XCTAssertNil(
            RailSpace(bounds: display, safe: safe.offsetBy(dx: 1, dy: 0), reserved: [first], keyboard: .zero))
    }
}
