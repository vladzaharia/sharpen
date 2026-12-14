import UIKit

struct OfflinePlan {
    let plan: PhonePlan
    let checked: Int64
    let remaining: Int64

    init?(card: PhoneStore.Card?, for requestedURL: URL, now: Int64) {
        guard let card, card.valid(at: now), Product.current.accepts(requestedURL) else { return nil }
        let schedule = card.schedule
        let current = card.time(at: now)
        let query = URLComponents(url: requestedURL, resolvingAgainstBaseURL: false)?.queryItems
        let guild = query?.first(where: { $0.name == "guild" })?.value
        let product = Product.current
        #if STRIDE
            let game = requestedURL.path.hasPrefix(product.root + "/games/")
        #else
            let game =
                requestedURL.path.hasPrefix(product.root + "/")
                && !requestedURL.path.hasPrefix(product.root + "/team/")
                || UUID(uuidString: String(requestedURL.path.dropFirst())) != nil
        #endif
        let selected =
            game
            ? schedule.plans.first {
                $0.canOpen && $0.destination?.lastPathComponent == requestedURL.lastPathComponent
                    && $0.end > current
            } : schedule.next(at: current)
        guard let selected, let destination = selected.destination,
            guild == nil
                || URLComponents(url: destination, resolvingAgainstBaseURL: false)?.queryItems?
                    .contains(where: { $0.name == "guild" && $0.value == guild }) == true
        else { return nil }
        plan = selected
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
        if let url = plan.directionsURL {
            let directions = UIButton(configuration: .tinted())
            directions.configuration?.title = "Directions"
            directions.addAction(UIAction { _ in UIApplication.shared.open(url) }, for: .touchUpInside)
            actions.addArrangedSubview(directions)
            directions.heightAnchor.constraint(greaterThanOrEqualToConstant: 48).isActive = true
        }
        actions.addArrangedSubview(retry)
        stack.addArrangedSubview(actions)
        return stack
    }
}
