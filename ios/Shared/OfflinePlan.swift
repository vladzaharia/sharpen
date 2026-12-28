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

    /// When one leaves and dresses, in the order of the evening.
    var times: [(name: String, clock: String)] {
        var times: [(name: String, clock: String)] = []
        #if STRIDE
            if let pack = plan.pack { times.append(("Pack", plan.tripTime(pack))) }
            if let leave = plan.leave { times.append(("Leave", plan.tripTime(leave))) }
            if let arrive = plan.arrive { times.append(("Arrive", plan.tripTime(arrive))) }
        #endif
        if let dress = plan.dress { times.append(("Dressed by", plan.tripTime(dress))) }
        times.append((plan.kind == .game ? "Puck drop" : "Starts", plan.time(plan.start)))
        return times
    }

    private var day: String {
        let form = DateFormatter()
        form.timeZone = plan.timeZone
        form.dateFormat = "EEE MMM d"
        return form.string(from: plan.start.date)
    }

    private var saved: String {
        var clock = Calendar(identifier: .gregorian)
        clock.timeZone = plan.timeZone
        return plan.time(checked, day: !clock.isDateInToday(checked.date))
    }

    /// Two times beside each other, or one under the other when the text is large.
    @MainActor
    private func board() -> UIStackView {
        let board = UIStackView()
        board.axis = .vertical
        board.spacing = 10
        let cells = times.enumerated().map { index, time in
            let name = UILabel()
            name.text = time.name
            name.font = BrandType.font(14, weight: 500, style: .footnote)
            name.textColor = .secondaryLabel
            let clock = UILabel()
            clock.text = time.clock
            clock.font = BrandType.font(27, weight: 800, style: .title1, width: 82)
            clock.textColor = index == 0 ? UIColor(named: "AccentColor") : .white
            let cell = UIStackView(arrangedSubviews: [name, clock])
            cell.axis = .vertical
            for label in [name, clock] {
                label.adjustsFontForContentSizeCategory = true
                label.adjustsFontSizeToFitWidth = true
                label.minimumScaleFactor = 0.5
            }
            cell.isAccessibilityElement = true
            cell.accessibilityLabel = "\(time.name) \(time.clock)"
            return cell
        }
        for start in stride(from: 0, to: cells.count, by: 2) {
            let row = UIStackView(arrangedSubviews: Array(cells[start..<min(start + 2, cells.count)]))
            if row.arrangedSubviews.count == 1 { row.addArrangedSubview(UIView()) }
            row.spacing = 12
            row.distribution = .fillEqually
            Self.turn(row)
            board.addArrangedSubview(row)
        }
        return board
    }

    @MainActor
    private static func turn(_ row: UIStackView) {
        func large(_ traits: UITraitCollection) -> Bool { traits.preferredContentSizeCategory.isAccessibilityCategory }
        func turn(_ row: UIStackView) {
            row.axis = large(row.traitCollection) ? .vertical : .horizontal
            row.distribution = row.axis == .vertical ? .fill : .fillEqually
        }
        turn(row)
        row.registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) {
            (view: UIStackView, _: UITraitCollection) in turn(view)
        }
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
            let (size, weight): (CGFloat, Int) =
                switch style {
                case .title1: (24, 800)
                case .headline: (17, 700)
                case .footnote: (14, 500)
                default: (16, 500)
                }
            label.font = BrandType.font(size, weight: weight, style: style)
            label.adjustsFontForContentSizeCategory = true
            label.numberOfLines = 0
            stack.addArrangedSubview(label)
        }
        line(plan.title, style: .title1)
        stack.arrangedSubviews.first?.accessibilityTraits = .header
        line(day)
        line(plan.place)
        stack.addArrangedSubview(board())
        line(plan.lockerRoomName)
        line(HockeyJersey(plan.jersey)?.label)
        #if STRIDE
            line(plan.spot)
            let duties = (plan.duties ?? []).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            if !duties.isEmpty {
                let title = duties.count == 1 ? "Duty" : "Duties"
                let names = duties.joined(separator: ", ")
                line("\(title): \(names)", spoken: "\(title), \(names)")
            }
        #else
            if let published = plan.published, let bench = plan.bench, !bench.isEmpty {
                line("Lines, \(plan.time(published, day: true))", style: .headline)
                for row in bench { line(row.replacingOccurrences(of: " · ", with: ", ")) }
            }
        #endif
        line("Saved \(saved)", style: .footnote, secondary: true)
        let actions = UIStackView()
        Self.turn(actions)
        actions.spacing = 12
        if plan.directionsURL != nil {
            let directions = UIButton(configuration: .filled())
            directions.configuration?.title = "Directions"
            // The quiet button of the web pages on a dark ground.
            directions.configuration?.baseBackgroundColor = UIColor(red: 0.125, green: 0.157, blue: 0.176, alpha: 1)
            directions.configuration?.baseForegroundColor = .white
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
