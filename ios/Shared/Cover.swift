import UIKit

/// Only the background extends through system controls. The mark, failure
/// heading and recovery actions scroll together at accessibility text sizes.
@MainActor
final class Cover: UIView {
    private let stack = UIStackView()
    private let mark = UIImageView(image: UIImage(named: "Mark"))
    private weak var card: UIView?
    private var expiry: Task<Void, Never>?
    private let indicator = UIActivityIndicatorView(style: .medium)
    private let title = UILabel()
    private let retry = UIButton(configuration: .filled())
    private let home = UIButton(configuration: .plain())

    init(reload: @escaping () -> Void, start: @escaping () -> Void) {
        super.init(frame: .zero)
        accessibilityViewIsModal = true
        overrideUserInterfaceStyle = .dark
        backgroundColor = UIColor(named: "Ink")
        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.contentInsetAdjustmentBehavior = .never
        addSubview(scroll)
        let contents = UIView()
        contents.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(contents)
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 12
        contents.addSubview(stack)
        mark.contentMode = .scaleAspectFit
        mark.isAccessibilityElement = false
        title.font = BrandType.font(24, weight: 800, style: .title2)
        title.adjustsFontForContentSizeCategory = true
        title.numberOfLines = 0
        title.textAlignment = .center
        title.accessibilityTraits = .header
        title.textColor = .white
        indicator.color = .white
        indicator.accessibilityLabel = "Loading"
        retry.configuration?.title = "Try again"
        for button in [retry, home] {
            BrandType.shape(button)
        }
        retry.configuration?.baseForegroundColor = UIColor(named: "Ink")
        retry.configuration?.baseBackgroundColor = UIColor(named: "AccentColor")
        retry.addAction(UIAction { _ in reload() }, for: .touchUpInside)
        home.configuration?.title = "Home"
        home.configuration?.baseForegroundColor = .white
        home.addAction(UIAction { _ in start() }, for: .touchUpInside)
        for element in [mark, indicator, title, retry, home] {
            stack.addArrangedSubview(element)
        }

        let frame = scroll.frameLayoutGuide
        let content = scroll.contentLayoutGuide
        let center = contents.heightAnchor.constraint(equalTo: frame.heightAnchor)
        center.priority = .defaultLow
        let markHeight = mark.heightAnchor.constraint(equalToConstant: 88)
        let retryHeight = retry.heightAnchor.constraint(greaterThanOrEqualToConstant: 48)
        let homeHeight = home.heightAnchor.constraint(greaterThanOrEqualToConstant: 48)
        for height in [markHeight, retryHeight, homeHeight] { height.priority = .defaultHigh }
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: safeAreaLayoutGuide.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: safeAreaLayoutGuide.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: safeAreaLayoutGuide.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: safeAreaLayoutGuide.trailingAnchor),
            contents.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            contents.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            contents.topAnchor.constraint(equalTo: content.topAnchor),
            contents.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            contents.widthAnchor.constraint(equalTo: frame.widthAnchor),
            contents.heightAnchor.constraint(greaterThanOrEqualTo: frame.heightAnchor), center,
            stack.centerYAnchor.constraint(equalTo: contents.centerYAnchor),
            stack.topAnchor.constraint(greaterThanOrEqualTo: contents.topAnchor, constant: 16),
            stack.leadingAnchor.constraint(equalTo: contents.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: contents.trailingAnchor, constant: -20),
            mark.widthAnchor.constraint(equalToConstant: 88), markHeight, retryHeight, homeHeight,
        ])
        loading()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func removeCard() {
        expiry?.cancel()
        expiry = nil
        if let card {
            retry.removeFromSuperview()
            card.removeFromSuperview()
            stack.insertArrangedSubview(retry, at: 3)
            title.isHidden = false
            mark.isHidden = false
        }
    }

    func loading() {
        removeCard()
        isHidden = false
        indicator.startAnimating()
        title.isHidden = true
        retry.isHidden = true
        home.isHidden = true
    }

    func fail(_ message: String, showHome: Bool, offline: OfflinePlan? = nil) {
        removeCard()
        if let offline {
            mark.isHidden = true
            retry.removeFromSuperview()
            let details = offline.details(retry: retry)
            stack.insertArrangedSubview(details, at: 3)
            let width = details.widthAnchor.constraint(equalToConstant: 430)
            width.priority = .defaultHigh
            width.isActive = true
            card = details
            expiry = Task { @MainActor [weak self] in
                try? await Task.sleep(for: .milliseconds(offline.remaining))
                if !Task.isCancelled { self?.removeCard() }
            }
        }
        isHidden = false
        indicator.stopAnimating()
        title.text = message
        title.isHidden = offline != nil
        retry.isHidden = false
        home.isHidden = !showHome
        UIAccessibility.post(notification: .screenChanged, argument: card ?? title)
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
        _ = registered
        // The axes are named by their OpenType tags: "wght" and "wdth".
        let descriptor = UIFontDescriptor(fontAttributes: [
            .name: "Archivo-SemiBold",
            UIFontDescriptor.AttributeName(rawValue: kCTFontVariationAttribute as String):
                [0x7767_6874: weight, 0x7764_7468: width],
        ])
        return UIFontMetrics(forTextStyle: style).scaledFont(for: UIFont(descriptor: descriptor, size: size))
    }
}
