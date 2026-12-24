import UIKit

extension PhonePlan {
    /// Match lockerRoomName in the shared copy. Keep named rooms and
    /// instructions exactly as entered, including an existing "Room 3".
    var lockerRoomName: String? {
        guard let name = room?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { return nil }
        if let match = name.wholeMatch(of: /(?i)(?:lr|locker\s*room)\s*[-#:.]?\s*([0-9]{1,2}|[a-z])/) {
            return "Locker room \(match.1.uppercased())"
        }
        if name.wholeMatch(of: /[0-9]{1,2}/) != nil { return "Locker room \(name)" }
        return name
    }

    func tripTime(_ instant: Int64) -> String {
        var clock = Calendar(identifier: .gregorian)
        clock.timeZone = timeZone
        return time(instant, day: !clock.isDate(instant.date, inSameDayAs: start.date))
    }
}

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
        func line(_ text: String?, style: UIFont.TextStyle = .body, secondary: Bool = false, spoken: String? = nil)
        {
            guard let text, !text.isEmpty else { return }
            let label = UILabel()
            label.text = text
            if let spoken { label.accessibilityLabel = spoken }
            label.textColor = secondary ? .secondaryLabel : .white
            // "Can't load" sets the heading at 24; the rest keeps the sizes of its text style.
            let (size, weight): (CGFloat, Int) =
                switch style {
                case .title1: (24, 800)
                case .headline: (17, 700)
                case .footnote: (13, 500)
                default: (17, 500)
                }
            label.font = BrandType.font(size, weight: weight, style: style)
            label.adjustsFontForContentSizeCategory = true
            label.numberOfLines = 0
            stack.addArrangedSubview(label)
        }
        line(plan.title, style: .title1)
        stack.arrangedSubviews.first?.accessibilityTraits = .header
        line(plan.time(plan.start, day: true), style: .headline)
        line(plan.place)
        #if STRIDE
            if let pack = plan.pack { line("Pack \(plan.tripTime(pack))") }
            if let leave = plan.leave { line("Leave \(plan.tripTime(leave))") }
            if let arrive = plan.arrive { line("Arrive \(plan.tripTime(arrive))") }
        #endif
        if let dress = plan.dress { line("Dressed by \(plan.tripTime(dress))") }
        line(plan.lockerRoomName)
        line(HockeyJersey(plan.jersey)?.label)
        #if STRIDE
            line(plan.spot)
            let duties = (plan.duties ?? []).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            if !duties.isEmpty {
                let title = duties.count == 1 ? "Duty" : "Duties"
                let names = duties.joined(separator: ", ")
                line("\(title) · \(names)", spoken: "\(title), \(names)")
            }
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
        actions.registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) {
            (view: UIStackView, _: UITraitCollection) in
            view.axis =
                view.traitCollection.preferredContentSizeCategory.isAccessibilityCategory ? .vertical : .horizontal
        }
        actions.spacing = 12
        actions.distribution = .fillEqually
        if plan.directionsURL != nil {
            let directions = UIButton(configuration: .tinted())
            directions.configuration?.title = "Directions"
            BrandType.shape(directions)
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
