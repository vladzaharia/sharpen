import CryptoKit
import Foundation

extension Product {
    var training: String {
        #if STRIDE
            root + "/hone"
        #else
            root + "/team/hone"
        #endif
    }
}

struct PhoneTraining: Codable, Sendable {
    let id: String
    let teamId: String
    let team: String
    let tier: TrainingBoard.Tier
    var ice: TrainingBoard.Ice?
    var favorite: TrainingBoard.Favorite?
    #if STRIDE
        var away: TrainingBoard.Workout?
    #endif

    func valid(guild: String?) -> Bool {
        // Match deviceKey(guild, id). Both strings are restricted to ASCII tokens.
        guard let guild, id.isToken(), let data = try? JSONEncoder().encode([guild, id]),
            SHA256.hash(data: data).prefix(16).map({ String(format: "%02x", $0) }).joined() == teamId
        else { return false }
        func label(_ text: String, limit: Int = 80) -> Bool {
            text.isPlainText(limit) && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
        guard label(team, limit: 64) else { return false }
        if let ice {
            guard (5...120).contains(ice.minutes), (1...3).contains(ice.people),
                (1...24).contains(ice.drills.count), ice.drills.allSatisfy({ label($0) })
            else { return false }
            if let durations = ice.durations {
                guard durations.count == ice.drills.count,
                    durations.allSatisfy({ (1...120).contains($0) })
                else { return false }
            }
            if let pace = ice.pace, !ice.goalie || !["No shots", "Low shots", "Slow feeds"].contains(pace) {
                return false
            }
        }
        if let favorite {
            guard (0...999).contains(favorite.drill), (1...120).contains(favorite.minutes), label(favorite.title)
            else { return false }
        }
        #if STRIDE
            if let away {
                guard tier == .plus, (1...256).contains(away.total), (0..<away.total).contains(away.done),
                    (1...away.total).contains(away.sets), (1...away.sets).contains(away.set),
                    away.set <= away.done + 1, away.sets - away.set < away.total - away.done,
                    [away.title, away.move, away.reps, away.equipment, away.next]
                        .compactMap({ $0 }).allSatisfy({ label($0) })
                else { return false }
            }
        #endif
        return true
    }

    func board(in schedule: PhoneSchedule) -> TrainingBoard {
        var board = TrainingBoard(
            key: schedule.key("training:" + id), team: team, tier: tier, checked: schedule.at.date,
            ice: ice, favorite: favorite)
        #if STRIDE
            board.away = tier == .plus ? away : nil
        #endif
        return board
    }
}

extension PhoneSchedule {
    /// Only the app has the real team ID. Resolve the current selection, grant and
    /// role again on every tap. The destination itself performs a live access read.
    private func trainingLink(_ target: WidgetTarget, key: String) -> URL? {
        guard let guild, let item = training?.first(where: { self.key("training:" + $0.id) == key }),
            item.valid(guild: guild)
        else { return nil }
        let product = Product.current
        var query: [URLQueryItem] = [.init(name: "guild", value: guild), .init(name: "team", value: item.id)]
        let section: String
        switch target == .training ? item.board(in: self).target(for: .automatic) : target {
        case .plan: section = item.ice == nil ? "onice" : "plan"
        case .favorite: section = item.favorite.map { String($0.drill) } ?? "onice"
        #if STRIDE
            case .resume, .workouts:
                section = item.tier == .plus ? "away" : "onice"
                if section == "away", target != .workouts, item.away != nil {
                    query.append(.init(name: "detail", value: "active"))
                }
        #endif
        case .onIce: section = "onice"
        default: return nil
        }
        query.append(.init(name: "section", value: section))
        return product.publicURL(product.training).appending(queryItems: query)
    }

    func widgetDestination(key: String, target: WidgetTarget, now: Int64) -> URL? {
        guard now < expires else { return nil }
        switch target {
        #if STRIDE
            case .workouts, .resume:
                return trainingLink(target, key: key)
        #endif
        case .training, .plan, .favorite, .onIce:
            return trainingLink(target, key: key)
        default: break
        }
        guard let plan = HockeyGame.choices(self, now: now).first(where: { self.key($0.id) == key }),
            plan.final != true, let game = plan.destination
        else { return nil }
        if target == .game { return game }
        #if STRIDE
            guard target == .bag || target == .rink, let guild else { return nil }
            let product = Product.current
            return product.publicURL(product.calendar).appending(queryItems: [
                .init(name: "guild", value: guild), .init(name: "kit", value: target.rawValue),
                .init(name: "trip", value: plan.id),
            ])
        #else
            guard target == .team || target == .roll, let trip = plan.activity(checked: at),
                let day = TeamDay(trip, at: now.date)
            else { return nil }
            // A delayed tap can move forward to the lineup after roll call closes.
            return trip.teamDestination(for: target == .roll ? day.phase.shortcut : .team)
        #endif
    }
}

enum WidgetLink {
    static func destination(for url: URL, card: @autoclosure () -> PhoneStore.Card?, at time: Int64) -> URL? {
        let product = Product.current
        guard product.accepts(url), let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return nil
        }
        let query = parts.queryItems ?? []
        if parts.percentEncodedPath == product.root, query.count == 1, query[0].name == "open",
            let page = query[0].value.flatMap(WidgetTarget.init(rawValue:)), page == .calendar || page == .onIce
        {
            // The server of a card that has run out may no longer be this member's.
            guard let card = card(), card.valid(at: time), let guild = card.schedule.guild else { return product.home }
            return product.publicURL(page == .calendar ? product.calendar : product.training)
                .appending(queryItems: [.init(name: "guild", value: guild)])
        }
        guard query.contains(where: { $0.name == "widget" }) else {
            return CalendarMarker.destination(for: url, card: card(), at: time)
        }
        guard parts.percentEncodedPath == product.root, query.count == 2,
            let key = query.first(where: { $0.name == "widget" })?.value, key.opaqueID,
            let name = query.first(where: { $0.name == "open" })?.value, let target = WidgetTarget(rawValue: name),
            let card = card(), card.valid(at: time)
        else { return product.home }
        return card.schedule.widgetDestination(key: key, target: target, now: card.time(at: time)) ?? product.home
    }
}

extension HockeyWidgetKind {
    func controlDestination(in card: PhoneStore.Card?, at device: Int64) -> URL {
        let product = Product.current
        guard let card, card.valid(at: device) else { return product.home }
        let now = card.time(at: device)
        let entry = NextGameEntry(at: now.date, accessory: true, kind: self, card: card.schedule.glance(at: now))
        guard let url = entry.destination else {
            return product.publicURL(self == .training ? product.training : product.calendar)
        }
        return WidgetLink.destination(for: url, card: card, at: device) ?? product.home
    }
}
