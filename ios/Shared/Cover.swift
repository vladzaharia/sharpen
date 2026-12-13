import UIKit

/// Only the background extends through system controls. The mark, failure
/// heading and recovery actions scroll together at accessibility text sizes.
@MainActor
final class Cover: UIView {
    private let stack = UIStackView()
    private let indicator = UIActivityIndicatorView(style: .medium)
    private let title = UILabel()
    private let retry = UIButton(configuration: .filled())
    private let home = UIButton(configuration: .plain())

    init(reload: @escaping () -> Void, start: @escaping () -> Void) {
        super.init(frame: .zero)
        accessibilityViewIsModal = true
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
        let mark = UIImageView(image: UIImage(named: "Mark"))
        mark.contentMode = .scaleAspectFit
        mark.isAccessibilityElement = false
        title.font = .preferredFont(forTextStyle: .title2)
        title.adjustsFontForContentSizeCategory = true
        title.numberOfLines = 0
        title.textAlignment = .center
        title.accessibilityTraits = .header
        title.textColor = .white
        indicator.color = .white
        indicator.accessibilityLabel = "Loading"
        retry.configuration?.title = "Try again"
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
            mark.widthAnchor.constraint(equalToConstant: 88), mark.heightAnchor.constraint(equalToConstant: 88),
            retry.heightAnchor.constraint(greaterThanOrEqualToConstant: 48),
            home.heightAnchor.constraint(greaterThanOrEqualToConstant: 48),
        ])
        loading()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func loading() {
        isHidden = false
        indicator.startAnimating()
        title.isHidden = true
        retry.isHidden = true
        home.isHidden = true
    }

    func fail(_ message: String, showHome: Bool) {
        isHidden = false
        indicator.stopAnimating()
        title.text = message
        title.isHidden = false
        retry.isHidden = false
        home.isHidden = !showHome
        UIAccessibility.post(notification: .screenChanged, argument: title)
    }
}
