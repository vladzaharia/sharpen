import UIKit
import WebKit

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
        bottom = Int(ceil(bounds.maxY - longest.upperBound))
        guard Int(floor(bounds.maxY - column.minY)) - top - bottom >= 340 else { return nil }
        left = Int(ceil(leading))
        right = Int(ceil(trailing))
        side = leading > trailing ? "left" : "right"
    }
}

/// Every product and every OS starts with safe-area constraints. Expand only
/// when both UIKit and the current document have room for the app navigation.
@MainActor
final class AdaptiveEdges {
    private let view: UIView
    private let web: WKWebView
    private let safe: [NSLayoutConstraint]
    private let full: [NSLayoutConstraint]
    private var eligible = false
    private var pending: RailSpace?
    private var expanded = false
    private var revision = 0

    init(view: UIView, web: WKWebView) {
        self.view = view
        self.web = web
        safe = [
            web.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            web.leftAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leftAnchor),
            web.rightAnchor.constraint(equalTo: view.safeAreaLayoutGuide.rightAnchor),
        ]
        full = [
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            web.leftAnchor.constraint(equalTo: view.leftAnchor),
            web.rightAnchor.constraint(equalTo: view.rightAnchor),
        ]
        NSLayoutConstraint.activate(safe)
        view.keyboardLayoutGuide.followsUndockedKeyboard = true
    }

    func document(eligible: Bool) {
        self.eligible = eligible
        revision += 1
        pending = nil
        extend(false)
    }

    private func extend(_ requested: Bool) {
        guard expanded != requested else { return }
        expanded = requested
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

    func update(force: Bool = false) {
        guard eligible else { return }
        let space = space
        guard force || pending != space else { return }
        pending = space
        revision += 1
        let version = revision
        if space == nil { extend(false) }
        // The isolated client world receives fixed numeric values only. No
        // message handler, URL, account data, or page script is exposed.
        web.callAsyncJavaScript(
            Self.layout,
            arguments: [
                "side": space?.side ?? "",
                "left": space?.left ?? 0,
                "right": space?.right ?? 0,
                "top": space?.top ?? 0,
                "bottom": space?.bottom ?? 0,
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
