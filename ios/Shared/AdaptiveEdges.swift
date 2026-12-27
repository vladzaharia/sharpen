import UIKit
import WebKit

// A hidden guide can still cover the home indicator. Only a docked
// keyboard above the safe edge has shortened the document.
private func docked(_ keyboard: CGRect, in bounds: CGRect, safe: CGRect) -> Bool {
    !keyboard.isEmpty && keyboard.minX <= bounds.minX && keyboard.maxX >= bounds.maxX
        && keyboard.maxY >= bounds.maxY && keyboard.minY < safe.maxY
}

/// A column outside the safe area, minus the *actual* system controls.
/// Coordinates are physical points relative to WebKit's top and bottom.
struct RailSpace: Equatable {
    let side: String
    let left: Int
    let right: Int
    let top: Int
    let bottom: Int

    init?(bounds: CGRect, safe: CGRect, reserved: [CGRect], keyboard: CGRect) {
        guard !safe.isEmpty, !bounds.isEmpty, bounds.contains(safe) else { return nil }
        let leading = safe.minX - bounds.minX
        let trailing = bounds.maxX - safe.maxX
        guard leading != trailing, max(leading, trailing) >= 72 else { return nil }
        let column = CGRect(
            x: leading > trailing ? bounds.minX : safe.maxX,
            y: safe.minY, width: max(leading, trailing), height: safe.height
        )
        let obstacles = reserved.filter { !$0.isEmpty && column.intersects($0) }
        // Without a reported obstruction the safe inset may be needed in full.
        guard !obstacles.isEmpty else { return nil }
        let occupied = (obstacles + [keyboard])
            .map { column.intersection($0) }
            .filter { !$0.isEmpty }
            .sorted { $0.minY < $1.minY }
        var cursor = column.minY
        var longest = column.minY..<column.minY
        for rect in occupied {
            if rect.minY - cursor > longest.upperBound - longest.lowerBound {
                longest = cursor..<rect.minY
            }
            cursor = max(cursor, rect.maxY)
        }
        if column.maxY - cursor > longest.upperBound - longest.lowerBound {
            longest = cursor..<column.maxY
        }
        top = Int(ceil(longest.lowerBound - bounds.minY))
        // A docked keyboard already ends the WebView. Count only obstacles
        // inside that shorter frame when placing the rail.
        let end = docked(keyboard, in: bounds, safe: safe) ? keyboard.minY : bounds.maxY
        bottom = Int(ceil(end - longest.upperBound))
        guard Int(floor(end - bounds.minY)) - top - bottom >= 340 else { return nil }
        left = Int(ceil(leading))
        right = Int(ceil(trailing))
        side = leading > trailing ? "left" : "right"
    }
}

/// The page reaches every edge of the window and keeps its own room from the camera, the round
/// corners and the home indicator. Where both UIKit and the current document have room for the
/// app navigation in a column beside them, the page is told where.
@MainActor
final class AdaptiveEdges: NSObject, UIScrollViewDelegate {
    private let view: UIView
    private let web: WKWebView
    private let bottom: NSLayoutConstraint
    private var keyboardEnd = CGRect.zero
    private var eligible = false
    private var pending: RailSpace?
    private var keyboardScale: CGFloat?
    /// A finger begins to drag the page from its top.
    var dragBegan: () -> Void = {}

    init(view: UIView, web: WKWebView) {
        self.view = view
        self.web = web
        let keyboard = view.keyboardLayoutGuide
        bottom = web.bottomAnchor.constraint(equalTo: keyboard.topAnchor)
        super.init()
        web.scrollView.delegate = self
        // The guide stays in this window's coordinates through a fold.
        keyboard.followsUndockedKeyboard = false
        // The page reaches the bottom edge and keeps its own room above the home
        // indicator. A docked keyboard still ends the web view.
        keyboard.usesBottomSafeArea = false
        bottom.isActive = true
        NSLayoutConstraint.activate([
            web.leftAnchor.constraint(equalTo: view.leftAnchor),
            web.rightAnchor.constraint(equalTo: view.rightAnchor),
        ])
        // UIKit lays the safe area's guide out only once it has been asked for, and
        // `update` reads its frame.
        _ = view.safeAreaLayoutGuide
    }

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        if scrollView.contentOffset.y <= 0 { dragBegan() }
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        // WebKit can animate a second caret reveal after rotation. On an
        // unscrollable document it moves hit testing, but the fixed dialog
        // stays put. Stop only that excess, leaving nested scrolling alone.
        guard keyboardScale == 1, scrollView.contentOffset.y > 0,
            scrollView.zoomScale == 1, !scrollView.isZooming, !scrollView.isZoomBouncing,
            !scrollView.isTracking, !scrollView.isDragging, !scrollView.isDecelerating,
            scrollView.adjustedContentInset == .zero, scrollView.bounds.height > 0,
            scrollView.contentSize.height == scrollView.bounds.height
        else { return }
        scrollView.setContentOffset(CGPoint(x: scrollView.contentOffset.x, y: 0), animated: false)
    }

    func scrollViewDidEndZooming(_ scrollView: UIScrollView, with view: UIView?, atScale scale: CGFloat) {
        update(endedZoom: scale)
    }

    func document(eligible: Bool) {
        self.eligible = eligible
        pending = nil
        keyboardScale = nil
    }

    func keyboardChanged(to frame: CGRect) {
        keyboardEnd = frame
        update()
    }

    private func space(keyboard: CGRect) -> RailSpace? {
        #if compiler(>=6.4)
            if #available(iOS 27.1, *) {
                let occlusions = view.reservedRegions(kind: .occlusion)
                let divisions = view.reservedRegions(kind: .division)
                let rects = (occlusions + divisions).filter(\.isActive).map(\.frame)
                return RailSpace(
                    bounds: view.bounds, safe: view.safeAreaLayoutGuide.layoutFrame,
                    reserved: rects, keyboard: keyboard
                )
            }
        #endif
        return nil
    }

    func update(force: Bool = false, endedZoom: CGFloat? = nil) {
        let guide = view.keyboardLayoutGuide.layoutFrame
        let bounds = view.bounds
        let framed = docked(guide, in: bounds, safe: view.safeAreaLayoutGuide.layoutFrame)
        // After rotating with the keyboard's first-use tip open, the guide can
        // miss the home-indicator height. Only accept a stricter screen edge
        // for the same docked keyboard in this window's current orientation.
        let extendsAboveGuide =
            framed && keyboardEnd.minX == guide.minX && keyboardEnd.maxX == guide.maxX
            && keyboardEnd.maxY == bounds.maxY && keyboardEnd.minY > view.safeAreaLayoutGuide.layoutFrame.minY
            && guide.minY - keyboardEnd.minY >= 1
        let keyboard = extendsAboveGuide ? keyboardEnd : guide
        let correction = keyboard.minY - guide.minY
        if bottom.constant != correction { bottom.constant = correction }
        guard eligible else { return }
        let space = space(keyboard: keyboard)
        // After a fold WebKit can report a second keyboard inset, even a
        // zero visual viewport. Fit layers to the docked frame at UIKit's
        // settled zoom without sending updates on every pinch movement.
        let previous = web.scrollView.isZooming ? keyboardScale : nil
        let scale = framed ? max(1, endedZoom ?? previous ?? web.scrollView.zoomScale) : nil
        guard force || pending != space || keyboardScale != scale else { return }
        pending = space
        keyboardScale = scale
        // The isolated client world receives fixed layout values only. No
        // message handler, URL, account data, or page script is exposed.
        web.callAsyncJavaScript(
            Self.layout,
            arguments: [
                "side": space?.side ?? "",
                "left": space?.left ?? 0,
                "right": space?.right ?? 0,
                "top": space?.top ?? 0,
                "bottom": space?.bottom ?? 0,
                "keyboardScale": scale ?? 0,
            ],
            in: nil, in: .defaultClient, completionHandler: nil
        )
    }

    private static let layout = """
        globalThis.sharpenCancelLayout?.()
        const mounted = () => document.querySelector('.shell-shell[data-app="player"],.shell-shell[data-app="gameday"]')
        if (side && !mounted()) {
            const ready = await new Promise(resolve => {
                const finish = result => {
                    observer.disconnect()
                    delete globalThis.sharpenCancelLayout
                    resolve(result)
                }
                const observer = new MutationObserver(() => { if (mounted()) finish(true) })
                observer.observe(document, {childList: true, subtree: true, attributes: true, attributeFilter: ['data-app']})
                globalThis.sharpenCancelLayout = () => finish(false)
            })
            if (!ready) return false
        }
        if (document.readyState === 'loading') {
            await new Promise(done => document.addEventListener('DOMContentLoaded', done, {once: true}))
        }
        const root = document.documentElement
        root.toggleAttribute('data-sharpen-keyboard-frame', keyboardScale > 0)
        root.toggleAttribute('data-sharpen-keyboard-zoomed', keyboardScale > 1)
        if (keyboardScale > 1) root.style.setProperty('--sharpen-keyboard-scale', String(keyboardScale))
        else root.style.removeProperty('--sharpen-keyboard-scale')
        const enabled = side !== '' &&
            getComputedStyle(root).getPropertyValue('--sharpen-adaptive-edges').trim() === '1'
        for (const [key, value] of [
            ['--sharpen-inset-left', left], ['--sharpen-inset-right', right],
            ['--sharpen-rail-top', top], ['--sharpen-rail-bottom', bottom]
        ]) {
            if (enabled) root.style.setProperty(key, value + 'px')
            else root.style.removeProperty(key)
        }
        if (enabled) root.setAttribute('data-sharpen-rail', side)
        else root.removeAttribute('data-sharpen-rail')
        return enabled
        """
}
