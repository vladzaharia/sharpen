import UIKit

struct OfflinePlan {
    let plan: PhonePlan
    private let scope: String
    let checked: Int64
    let remaining: Int64

    init?(card: PhoneStore.Card?, for requestedURL: URL, now: Int64) {
        guard let card, card.valid(at: now), Product.current.accepts(requestedURL) else { return nil }
        let schedule = card.schedule
        let current = card.time(at: now)
        guard let selected = schedule.next(at: current, for: requestedURL) else { return nil }
        plan = selected
        scope = schedule.scope
        checked = schedule.at
        remaining = min(schedule.expires, selected.end) - current
    }

    @MainActor
    func details(retry: UIButton) -> UIStackView {
        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 8
        func line(_ text: String?, style: UIFont.TextStyle = .body, secondary: Bool = false) {
            guard let text, !text.isEmpty else { return }
            let label = UILabel()
            label.text = text
            label.textColor = secondary ? .secondaryLabel : .white
            label.font = .preferredFont(forTextStyle: style)
            label.adjustsFontForContentSizeCategory = true
            label.numberOfLines = 0
            stack.addArrangedSubview(label)
        }
        line(plan.title, style: .title1)
        stack.arrangedSubviews.first?.accessibilityTraits = .header
        line(plan.time(plan.start, day: true), style: .headline)
        line(plan.place)
        if let leave = plan.leave { line("Leave \(plan.time(leave))") }
        if let dress = plan.dress { line("Dressed by \(plan.time(dress))") }
        line(plan.room)
        #if STRIDE
            line(plan.jersey)
            line(plan.spot)
            for duty in plan.duties ?? [] { line(duty) }
        #else
            if let published = plan.published, let bench = plan.bench, !bench.isEmpty {
                line("Lines · \(plan.time(published, day: true))", style: .headline)
                for row in bench { line(row) }
            }
        #endif
        line("Last checked \(plan.time(checked, day: true))", style: .footnote, secondary: true)
        let actions = UIStackView()
        actions.axis =
            retry.traitCollection.preferredContentSizeCategory.isAccessibilityCategory ? .vertical : .horizontal
        actions.spacing = 12
        actions.distribution = .fillEqually
        if plan.directionsURL != nil {
            let directions = UIButton(configuration: .tinted())
            directions.configuration?.title = "Directions"
            directions.addAction(
                UIAction { _ in
                    Task { _ = await RinkSelections.shared.open(plan, scope: scope) }
                }, for: .touchUpInside)
            actions.addArrangedSubview(directions)
            directions.heightAnchor.constraint(greaterThanOrEqualToConstant: 48).isActive = true
        }
        actions.addArrangedSubview(retry)
        stack.addArrangedSubview(actions)
        return stack
    }
}
