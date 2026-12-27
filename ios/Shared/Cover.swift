import UIKit

/// The app's mark while a page loads. When none comes, the app's colour with a few
/// very large words, over the kept trip and the recovery actions, which scroll together.
@MainActor
final class Cover: UIView, UIScrollViewDelegate {
    private let stack = UIStackView()
    private let mark = UIImageView(image: UIImage(named: "Mark"))
    private weak var card: UIView?
    private var expiry: Task<Void, Never>?
    private let indicator = UIActivityIndicatorView(style: .medium)
    private let field = SignalField()
    private let scroll = UIScrollView()
    /// Another try runs while the words of the last one still stand.
    private var trying: ContinuousClock.Instant?
    private var rest: Task<Void, Never>?
    /// The clock stands on the app's colour until that is scrolled away.
    var dressClock: ((UIStatusBarStyle) -> Void)?
    private let retry = UIButton(configuration: .filled())
    private let home = UIButton(configuration: .plain())

    init(reload: @escaping () -> Void, start: @escaping () -> Void) {
        super.init(frame: .zero)
        accessibilityViewIsModal = true
        overrideUserInterfaceStyle = .dark
        backgroundColor = UIColor(named: "Ink")
        if #available(iOS 26.0, *) { scroll.topEdgeEffect.isHidden = true }
        scroll.delegate = self
        scroll.isHidden = true
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.contentInsetAdjustmentBehavior = .never
        addSubview(scroll)
        let contents = UIView()
        contents.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(contents)
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .vertical
        stack.alignment = .fill
        stack.spacing = 8
        field.translatesAutoresizingMaskIntoConstraints = false
        contents.addSubview(field)
        contents.addSubview(stack)
        for view in [mark, indicator] {
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
        }
        mark.contentMode = .scaleAspectFit
        mark.isAccessibilityElement = false
        indicator.color = .white
        indicator.accessibilityLabel = "Loading"
        retry.configuration?.title = "Try again"
        for button in [retry, home] {
            BrandType.shape(button)
        }
        retry.configuration?.baseForegroundColor = UIColor(named: "Ink")
        retry.configuration?.baseBackgroundColor = UIColor(named: "AccentColor")
        retry.addAction(
            UIAction { [weak self] _ in
                self?.showTrying(true)
                reload()
            }, for: .touchUpInside)
        home.configuration?.title = "Home"
        home.configuration?.baseForegroundColor = .white
        home.addAction(
            UIAction { [weak self] _ in
                self?.showTrying(true)
                start()
            }, for: .touchUpInside)
        for element in [retry, home] {
            stack.addArrangedSubview(element)
        }

        let frame = scroll.frameLayoutGuide
        let content = scroll.contentLayoutGuide
        let center = contents.heightAnchor.constraint(equalTo: frame.heightAnchor)
        center.priority = .defaultLow
        let retryHeight = retry.heightAnchor.constraint(greaterThanOrEqualToConstant: 48)
        let homeHeight = home.heightAnchor.constraint(greaterThanOrEqualToConstant: 48)
        for height in [retryHeight, homeHeight] { height.priority = .defaultHigh }
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: topAnchor),
            scroll.bottomAnchor.constraint(equalTo: safeAreaLayoutGuide.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: trailingAnchor),
            contents.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            contents.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            contents.topAnchor.constraint(equalTo: content.topAnchor),
            contents.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            contents.widthAnchor.constraint(equalTo: frame.widthAnchor),
            contents.heightAnchor.constraint(greaterThanOrEqualTo: frame.heightAnchor), center,
            field.topAnchor.constraint(equalTo: contents.topAnchor),
            field.leadingAnchor.constraint(equalTo: contents.leadingAnchor),
            field.trailingAnchor.constraint(equalTo: contents.trailingAnchor),
            stack.topAnchor.constraint(equalTo: field.bottomAnchor, constant: 12),
            stack.bottomAnchor.constraint(equalTo: contents.bottomAnchor, constant: -12),
            stack.leadingAnchor.constraint(equalTo: safeAreaLayoutGuide.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: safeAreaLayoutGuide.trailingAnchor, constant: -20),
            mark.centerXAnchor.constraint(equalTo: safeAreaLayoutGuide.centerXAnchor),
            mark.centerYAnchor.constraint(equalTo: safeAreaLayoutGuide.centerYAnchor),
            mark.widthAnchor.constraint(equalToConstant: 88), mark.heightAnchor.constraint(equalToConstant: 88),
            indicator.centerXAnchor.constraint(equalTo: mark.centerXAnchor),
            indicator.topAnchor.constraint(equalTo: mark.bottomAnchor, constant: 12),
            retryHeight, homeHeight,
        ])
        loading()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var isHidden: Bool {
        didSet { if isHidden { showTrying(false) } }
    }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        field.clear = safeAreaInsets
    }

    func scrollViewDidScroll(_ scroll: UIScrollView) {
        guard !scroll.isHidden, !isHidden else { return }
        dressClock?(scroll.contentOffset.y + safeAreaInsets.top < field.edge ? .darkContent : .lightContent)
    }

    /// The button keeps its words and rests while the blade runs along the edge.
    private func showTrying(_ on: Bool) {
        rest?.cancel()
        rest = nil
        trying = on ? .now : nil
        field.trying = on
        retry.isEnabled = !on
        retry.accessibilityValue = on ? "Loading" : nil
    }

    func removeCard() {
        expiry?.cancel()
        expiry = nil
        if let card {
            retry.removeFromSuperview()
            card.removeFromSuperview()
            stack.insertArrangedSubview(retry, at: 0)
            field.low = false
        }
    }

    func loading() {
        // Another try leaves what stands there until it has an answer.
        if trying != nil, !scroll.isHidden { return }
        removeCard()
        isHidden = false
        scroll.isHidden = true
        mark.isHidden = false
        indicator.startAnimating()
    }

    func fail(_ message: String, showHome: Bool, offline: OfflinePlan? = nil) {
        removeCard()
        // Without a signal a try fails at once. It still has to be seen.
        if let trying {
            let wait = Duration.milliseconds(700) - trying.duration(to: .now)
            self.trying = nil
            rest = Task { @MainActor [weak self] in
                try? await Task.sleep(for: max(.zero, wait))
                if !Task.isCancelled { self?.showTrying(false) }
            }
        }
        if let offline {
            field.low = true
            retry.removeFromSuperview()
            let details = offline.details(retry: retry)
            stack.insertArrangedSubview(details, at: 0)
            card = details
            expiry = Task { @MainActor [weak self] in
                try? await Task.sleep(for: .milliseconds(offline.remaining))
                if !Task.isCancelled { self?.removeCard() }
            }
        }
        isHidden = false
        indicator.stopAnimating()
        mark.isHidden = true
        field.words = message
        home.isHidden = !showHome
        scroll.isHidden = false
        scroll.contentOffset = .zero
        dressClock?(.darkContent)
        UIAccessibility.post(notification: .screenChanged, argument: field)
    }
}

/// The app's colour down to the ice's edge, with its mark and its words as large as they fit.
@MainActor
final class SignalField: UIView {
    /// The slant of every edge, and a line's height in parts of its letters.
    private static let slope: CGFloat = 0.0875
    private static let line: CGFloat = 0.86
    private static let side: CGFloat = 20
    private let blade = CAShapeLayer()
    private let mark = UIImage(named: "Mark")?.withTintColor(.black, renderingMode: .alwaysOriginal)
    private var measured: CGFloat = 0

    var words = "" { didSet { change() } }
    /// Lower while a game stands under it.
    var low = false { didSet { if low != oldValue { change() } } }
    var clear = UIEdgeInsets.zero { didSet { if clear != oldValue { change() } } }
    var trying = false { didSet { if trying != oldValue { run() } } }
    /// Where the colour ends at its shorter side.
    var edge: CGFloat { bounds.height - 24 - bounds.width * Self.slope }

    init() {
        super.init(frame: .zero)
        isOpaque = false
        backgroundColor = .clear
        contentMode = .redraw
        isAccessibilityElement = true
        accessibilityTraits = .header
        blade.fillColor = UIColor(named: "AccentColor")?.cgColor
        layer.addSublayer(blade)
        setContentHuggingPriority(.init(1), for: .vertical)
        setContentCompressionResistancePriority(.required, for: .vertical)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    private func change() {
        accessibilityLabel = words
        invalidateIntrinsicContentSize()
        setNeedsDisplay()
    }

    private var ink: CGFloat { low ? 44 : 96 }

    private func font(_ size: CGFloat) -> UIFont { BrandType.face(size, weight: 900, width: 66) }

    private func width(_ text: String) -> CGFloat {
        (text as NSString).size(withAttributes: [.font: font(100)]).width
    }

    /// Chooses the lines that let the letters stand largest.
    private func fit() -> (lines: [String], size: CGFloat) {
        let parts = words.split(separator: " ").map(String.init)
        let wide = min(bounds.width - clear.left - clear.right - 2 * Self.side, 560)
        guard !parts.isEmpty, wide > 0 else { return ([], 0) }
        let high = max(560, window?.bounds.height ?? 0) * (low ? 0.16 : 0.36)
        var best: (lines: [String], size: CGFloat) = ([], 0)
        for most in 1...4 {
            var limit = parts.map(width).max() ?? 1
            var lines: [String] = []
            repeat {
                lines = []
                for part in parts {
                    if let last = lines.last, width("\(last) \(part)") <= limit {
                        lines[lines.count - 1] = "\(last) \(part)"
                    } else {
                        lines.append(part)
                    }
                }
                limit *= 1.03
            } while lines.count > most
            let size = min(100 * wide / (lines.map(width).max() ?? 1), high / CGFloat(lines.count))
            if size > best.size { best = (lines, size) }
        }
        return best
    }

    override var intrinsicContentSize: CGSize {
        let words = fit()
        return CGSize(
            width: UIView.noIntrinsicMetric,
            height: clear.top + 16 + ink + 20 + CGFloat(words.lines.count) * words.size * Self.line
                + words.size * 0.2 + 36)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if measured != bounds.width {
            measured = bounds.width
            invalidateIntrinsicContentSize()
        }
        let length = bounds.width * 0.34
        let path = UIBezierPath()
        path.move(to: .zero)
        path.addLine(to: CGPoint(x: length, y: -length * Self.slope))
        path.addLine(to: CGPoint(x: length, y: -length * Self.slope + 9))
        path.addLine(to: CGPoint(x: 0, y: 9))
        path.close()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        blade.path = path.cgPath
        blade.position = spot(0.36)
        CATransaction.commit()
        run()
    }

    private func spot(_ part: CGFloat) -> CGPoint {
        CGPoint(x: bounds.width * part, y: bounds.height - 17 - bounds.width * part * Self.slope)
    }

    private func run() {
        blade.removeAnimation(forKey: "run")
        guard trying, !UIAccessibility.isReduceMotionEnabled else { return }
        let glide = CAKeyframeAnimation(keyPath: "position")
        glide.values = [0.36, 0.62, 0.36, 0.04, 0.36].map { NSValue(cgPoint: spot($0)) }
        glide.duration = 1.5
        glide.calculationMode = .cubic
        glide.repeatCount = .infinity
        blade.add(glide, forKey: "run")
    }

    override func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext() else { return }
        let foot = bounds.height - 24
        let shape = UIBezierPath()
        shape.move(to: .zero)
        shape.addLine(to: CGPoint(x: bounds.width, y: 0))
        shape.addLine(to: CGPoint(x: bounds.width, y: foot - bounds.width * Self.slope))
        shape.addLine(to: CGPoint(x: 0, y: foot))
        shape.close()
        UIColor(named: "AccentColor")?.setFill()
        shape.fill()
        let left = clear.left + Self.side
        if let mark {
            let scale = ink / max(mark.size.width, mark.size.height)
            mark.draw(
                in: CGRect(
                    x: left, y: clear.top + 16, width: mark.size.width * scale, height: mark.size.height * scale))
        }
        let (lines, size) = fit()
        let font = font(size)
        context.translateBy(x: 0, y: foot - 12 - size * 0.2)
        context.concatenate(CGAffineTransform(a: 1, b: -Self.slope, c: 0, d: 1, tx: 0, ty: 0))
        for (index, line) in lines.enumerated() {
            let base = -CGFloat(lines.count - 1 - index) * size * Self.line
            (line as NSString).draw(
                at: CGPoint(x: left, y: base - font.ascender), withAttributes: [.font: font, .foregroundColor: UIColor.black])
        }
    }
}

/// The web pages' heading typeface, so the app's own pages read like the page that follows.
@MainActor
enum BrandType {
    private static let registered: Void = {
        guard let url = Bundle.main.url(forResource: "archivo", withExtension: "ttf") else { return }
        CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
    }()

    /// The web pages' button: its typeface and corners. The caller holds it 48 high.
    static func shape(_ button: UIButton) {
        button.configuration?.cornerStyle = .fixed
        button.configuration?.background.cornerRadius = 8
        // The title's font is chosen when the button dresses, so a new text size dresses it again.
        button.registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (button: UIButton, _) in
            button.setNeedsUpdateConfiguration()
        }
        button.configuration?.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer {
            var attributes = $0
            attributes.font = font(16, weight: 700, style: .body)
            return attributes
        }
    }

    static func font(_ size: CGFloat, weight: Int, style: UIFont.TextStyle, width: Int = 88) -> UIFont {
        UIFontMetrics(forTextStyle: style).scaledFont(for: face(size, weight: weight, width: width))
    }

    static func face(_ size: CGFloat, weight: Int, width: Int) -> UIFont {
        _ = registered
        // The axes are named by their OpenType tags: "wght" and "wdth".
        let descriptor = UIFontDescriptor(fontAttributes: [
            .name: "Archivo-SemiBold",
            UIFontDescriptor.AttributeName(rawValue: kCTFontVariationAttribute as String):
                [0x7767_6874: weight, 0x7764_7468: width],
        ])
        return UIFont(descriptor: descriptor, size: size)
    }
}
