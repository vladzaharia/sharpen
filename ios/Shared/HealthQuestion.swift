import UIKit

/// What stands before Health's own permission page: the workout to save, or that saving is off.
@MainActor
final class HealthQuestion: UIViewController {
    struct Fact {
        let name: String
        let value: String
    }

    private let heading: String
    private let facts: [Fact]
    private let action: String
    private let answer: (Bool) -> Void
    private let buttons = UIStackView()
    private var rows = [UIStackView]()

    init(_ heading: String, facts: [Fact] = [], action: String, answer: @escaping (Bool) -> Void) {
        self.heading = heading
        self.facts = facts
        self.action = action
        self.answer = answer
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .overFullScreen
        // A fade alone, so it is the same with reduced motion.
        modalTransitionStyle = .crossDissolve
        overrideUserInterfaceStyle = .dark
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor.black.withAlphaComponent(0.55)
        view.accessibilityViewIsModal = true
        let card = UIView()
        card.backgroundColor = UIColor(red: 42 / 255, green: 48 / 255, blue: 54 / 255, alpha: 1)
        card.layer.cornerRadius = 34
        card.layer.cornerCurve = .continuous
        card.clipsToBounds = true
        let scroll = UIScrollView()
        scroll.alwaysBounceVertical = false
        let title = label(
            heading,
            UIFontMetrics(forTextStyle: .headline).scaledFont(for: .systemFont(ofSize: 18, weight: .semibold)))
        title.accessibilityTraits = .header
        rows = facts.enumerated().map { row($1, first: $0 == 0) }
        let words = UIStackView(arrangedSubviews: [title] + rows)
        words.axis = .vertical
        words.isLayoutMarginsRelativeArrangement = true
        words.directionalLayoutMargins = .init(top: 0, leading: 8, bottom: 0, trailing: 8)
        words.setCustomSpacing(14, after: title)
        buttons.addArrangedSubview(button("Cancel", main: false))
        buttons.addArrangedSubview(button(action, main: true))
        buttons.spacing = 8
        buttons.distribution = .fillEqually
        let stack = UIStackView(arrangedSubviews: [words, buttons])
        stack.axis = .vertical
        stack.spacing = 18
        for (child, parent) in [(card, view!), (scroll, card), (stack, scroll)] {
            child.translatesAutoresizingMaskIntoConstraints = false
            parent.addSubview(child)
        }
        let content = scroll.contentLayoutGuide
        let height = scroll.heightAnchor.constraint(equalTo: content.heightAnchor)
        height.priority = .defaultHigh
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            card.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            card.centerYAnchor.constraint(equalTo: safe.centerYAnchor),
            card.widthAnchor.constraint(equalToConstant: 306),
            card.heightAnchor.constraint(lessThanOrEqualTo: safe.heightAnchor, constant: -24),
            scroll.topAnchor.constraint(equalTo: card.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: card.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: card.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: card.trailingAnchor),
            stack.topAnchor.constraint(equalTo: content.topAnchor, constant: 22),
            stack.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -16),
            stack.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -16),
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -32),
            height,
        ])
        arrange()
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (page: HealthQuestion, _) in
            page.arrange()
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        UIAccessibility.post(notification: .screenChanged, argument: nil)
    }

    override func accessibilityPerformEscape() -> Bool {
        answer(false)
        return true
    }

    /// Two words no longer fit beside each other in the largest text sizes.
    private func arrange() {
        let size = traitCollection.preferredContentSizeCategory
        buttons.axis = size >= .extraExtraExtraLarge ? .vertical : .horizontal
        for row in rows {
            row.axis = size.isAccessibilityCategory ? .vertical : .horizontal
            row.alignment = size.isAccessibilityCategory ? .leading : .firstBaseline
            row.spacing = size.isAccessibilityCategory ? 0 : 12
        }
        for case let button as UIButton in buttons.arrangedSubviews { button.setNeedsUpdateConfiguration() }
    }

    private func label(_ text: String, _ font: UIFont) -> UILabel {
        let label = UILabel()
        label.text = text
        label.font = font
        label.textColor = .white
        label.numberOfLines = 0
        label.adjustsFontForContentSizeCategory = true
        return label
    }

    private func row(_ fact: Fact, first: Bool) -> UIStackView {
        let name = label(
            fact.name, UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: 16)))
        let value = label(fact.value, BrandType.font(21, weight: 850, style: .body, width: 76))
        value.numberOfLines = 1
        value.setContentHuggingPriority(.required, for: .horizontal)
        value.setContentCompressionResistancePriority(.required, for: .horizontal)
        let row = UIStackView(arrangedSubviews: [name, value])
        row.isLayoutMarginsRelativeArrangement = true
        row.directionalLayoutMargins = .init(top: 9, leading: 0, bottom: 9, trailing: 0)
        row.isAccessibilityElement = true
        row.accessibilityLabel = "\(fact.name), \(fact.value)"
        if !first {
            let line = UIView()
            line.backgroundColor = UIColor.white.withAlphaComponent(0.12)
            line.translatesAutoresizingMaskIntoConstraints = false
            row.addSubview(line)
            NSLayoutConstraint.activate([
                line.topAnchor.constraint(equalTo: row.topAnchor),
                line.leadingAnchor.constraint(equalTo: row.leadingAnchor),
                line.trailingAnchor.constraint(equalTo: row.trailingAnchor),
                line.heightAnchor.constraint(equalToConstant: 1),
            ])
        }
        return row
    }

    private func button(_ title: String, main: Bool) -> UIButton {
        var look = UIButton.Configuration.filled()
        look.title = title
        look.cornerStyle = .capsule
        look.contentInsets = .init(top: 6, leading: 8, bottom: 6, trailing: 8)
        look.baseBackgroundColor =
            main
            ? UIColor(named: "AccentColor") : UIColor(red: 69 / 255, green: 76 / 255, blue: 83 / 255, alpha: 1)
        look.baseForegroundColor = main ? .black : .white
        look.titleTextAttributesTransformer = .init { [weak self] words in
            var words = words
            words.font = UIFontMetrics(forTextStyle: .body).scaledFont(
                for: .systemFont(ofSize: 16, weight: .semibold), compatibleWith: self?.traitCollection)
            return words
        }
        let button = UIButton(configuration: look, primaryAction: UIAction { [answer] _ in answer(main) })
        button.titleLabel?.textAlignment = .center
        button.heightAnchor.constraint(greaterThanOrEqualToConstant: 48).isActive = true
        return button
    }
}
