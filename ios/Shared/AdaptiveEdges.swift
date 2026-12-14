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
        top = Int(ceil(longest.lowerBound - column.minY))
        // A docked keyboard already ends the WebView. Count only obstacles
        // inside that shorter frame when placing the rail.
        let end = docked(keyboard, in: bounds, safe: safe) ? keyboard.minY : bounds.maxY
        bottom = Int(ceil(end - longest.upperBound))
        guard Int(floor(end - column.minY)) - top - bottom >= 340 else { return nil }
        left = Int(ceil(leading))
        right = Int(ceil(trailing))
        side = leading > trailing ? "left" : "right"
    }
}

/// Every product and every OS starts with safe-area constraints. Expand only
/// when both UIKit and the current document have room for the app navigation.
@MainActor
final class AdaptiveEdges: NSObject, UIScrollViewDelegate {
    private let view: UIView
    private let web: WKWebView
    private let safe: [NSLayoutConstraint]
    private let full: [NSLayoutConstraint]
    private var eligible = false
    private var pending: RailSpace?
    private var keyboardScale: CGFloat?
    private var expanded = false
    private var revision = 0

    init(view: UIView, web: WKWebView) {
        self.view = view
        self.web = web
        safe = [
            web.leftAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leftAnchor),
            web.rightAnchor.constraint(equalTo: view.safeAreaLayoutGuide.rightAnchor),
        ]
        full = [
            web.leftAnchor.constraint(equalTo: view.leftAnchor),
            web.rightAnchor.constraint(equalTo: view.rightAnchor),
        ]
        super.init()
        web.scrollView.delegate = self
        // The guide stays in this window's coordinates through a fold.
        let keyboard = view.keyboardLayoutGuide
        keyboard.followsUndockedKeyboard = false
        keyboard.usesBottomSafeArea = true
        web.bottomAnchor.constraint(equalTo: keyboard.topAnchor).isActive = true
        NSLayoutConstraint.activate(safe)
    }

    func scrollViewDidEndZooming(_ scrollView: UIScrollView, with view: UIView?, atScale scale: CGFloat) {
        update(endedZoom: scale)
    }

    func document(eligible: Bool) {
        self.eligible = eligible
        revision += 1
        pending = nil
        keyboardScale = nil
        extend(false)
    }

    private func extend(_ requested: Bool) {
        guard expanded != requested else { return }
        expanded = requested
        view.keyboardLayoutGuide.usesBottomSafeArea = !requested
        NSLayoutConstraint.deactivate(requested ? safe : full)
        NSLayoutConstraint.activate(requested ? full : safe)
    }

    private var space: RailSpace? {
        guard eligible else { return nil }
        #if compiler(>=6.4)
            if #available(iOS 27.1, *) {
                let occlusions = view.reservedRegions(kind: .occlusion)
                let divisions = view.reservedRegions(kind: .division)
                let rects = (occlusions + divisions).filter(\.isActive).map(\.frame)
                return RailSpace(
                    bounds: view.bounds, safe: view.safeAreaLayoutGuide.layoutFrame,
                    reserved: rects, keyboard: view.keyboardLayoutGuide.layoutFrame
                )
            }
        #endif
        return nil
    }

    func update(force: Bool = false, endedZoom: CGFloat? = nil) {
        guard eligible else { return }
        let space = space
        // After a fold WebKit can report a second keyboard inset, even a
        // zero visual viewport. Fit layers to the docked frame at UIKit's
        // settled zoom without sending updates on every pinch movement.
        let framed = docked(
            view.keyboardLayoutGuide.layoutFrame, in: view.bounds, safe: view.safeAreaLayoutGuide.layoutFrame)
        let previous = web.scrollView.isZooming ? keyboardScale : nil
        let scale = framed ? max(1, endedZoom ?? previous ?? web.scrollView.zoomScale) : nil
        guard force || pending != space || keyboardScale != scale else { return }
        pending = space
        keyboardScale = scale
        revision += 1
        let version = revision
        if space == nil { extend(false) }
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
            in: nil, in: .defaultClient
        ) { [weak self] result in
            guard let self, revision == version else { return }
            extend(space != nil && (try? result.get() as? Bool) == true)
        }
    }

    private static let layout = """
        globalThis.sharpenCancelLayout?.()
        const mounted = () => document.querySelector('.app[data-app="player"],.app[data-app="gameday"]')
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
