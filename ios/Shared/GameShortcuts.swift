import AppIntents
import Foundation

/// Entity IDs are scoped to one account and club. Resolve each one against the current,
/// unexpired card at execution time, including for shortcuts saved on another day.
struct HockeyGame: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation { "Game" }
    static var defaultQuery: HockeyGames { HockeyGames() }

    let id: String
    let label: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(label)") }

    static func choices(_ schedule: PhoneSchedule, now: Int64) -> [PhonePlan] {
        schedule.plans.filter {
            $0.canOpen && $0.end > now && $0.confirmed && ($0.kind == .game || $0.kind == .practice)
        }.sorted { $0.start < $1.start }
    }

    static func selection(_ game: HockeyGame?) throws -> (PhonePlan, String) {
        let device = Date().milliseconds
        guard let card = PhoneStore.current.shown(at: device) else { throw GameLookupError.empty }
        let schedule = card.schedule
        let plans = choices(schedule, now: card.time(at: device))
        let selected =
            game.map { entity in plans.first(where: { schedule.key($0.id) == entity.id }) } ?? plans.first
        guard let plan = selected else { throw GameLookupError.empty }
        return (plan, plan.time(schedule.at, day: true))
    }
}

struct HockeyGames: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [HockeyGame] {
        try await suggestedEntities().filter { identifiers.contains($0.id) }
    }

    func suggestedEntities() async throws -> [HockeyGame] {
        let device = Date().milliseconds
        guard let card = PhoneStore.current.shown(at: device) else { return [] }
        return HockeyGame.choices(card.schedule, now: card.time(at: device)).map { plan in
            HockeyGame(
                id: card.schedule.key(plan.id),
                label: "\(plan.kind.genericTitle) · \(plan.time(plan.start, day: true))")
        }
    }
}

enum GameLookupError: LocalizedError {
    case empty
    #if STRIDE
        case departure, jersey, pair
    #else
        case goalies
    #endif
    var errorDescription: String? {
        switch self {
        case .empty: "Open \(Product.current.name) to check your games."
        #if STRIDE
            case .departure: "No departure time for this game."
            case .jersey: "No jersey for this game."
            case .pair: "Choose a current pair."
        #else
            case .goalies: "No goalie count for this game."
        #endif
        }
    }
}

#if STRIDE
    struct GameDeparture: AppIntent {
        static var title: LocalizedStringResource { "Get departure time" }
        static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }
        @Parameter(title: "Game") var game: HockeyGame?

        func perform() async throws -> some IntentResult & ReturnsValue<Date> & ProvidesDialog {
            let (plan, checked) = try HockeyGame.selection(game)
            guard let leave = plan.leave else { throw GameLookupError.departure }
            return .result(
                value: leave.date, dialog: "Leave at \(plan.time(leave, day: true)). Last checked \(checked).")
        }
    }

    struct GameJersey: AppIntent {
        static var title: LocalizedStringResource { "Get jersey" }
        static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }
        @Parameter(title: "Game") var game: HockeyGame?

        func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
            let (plan, checked) = try HockeyGame.selection(game)
            guard let jersey = HockeyJersey(plan.jersey) else { throw GameLookupError.jersey }
            return .result(value: jersey.value, dialog: "\(jersey.label). Last checked \(checked).")
        }
    }

    struct SkatePair: AppEntity {
        static var typeDisplayRepresentation: TypeDisplayRepresentation { "Pair" }
        static var defaultQuery: SkatePairs { SkatePairs() }
        let id: String
        let name: String
        var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
    }

    struct SkatePairs: EntityQuery {
        func entities(for identifiers: [String]) async throws -> [SkatePair] {
            try await suggestedEntities().filter { identifiers.contains($0.id) }
        }

        func suggestedEntities() async throws -> [SkatePair] {
            guard let schedule = PhoneStore.current.shown()?.schedule else { return [] }
            return (schedule.skates ?? []).map { pair in
                SkatePair(id: schedule.key("pair:\(pair.id)"), name: pair.name)
            }
        }
    }

    struct LogSkate: AppIntent {
        static var title: LocalizedStringResource { "Log a skate" }
        static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }
        static var openAppWhenRun: Bool { true }
        @available(iOS 26.0, *)
        static var supportedModes: IntentModes { .foreground(.immediate) }
        @Parameter(title: "Pair") var pair: SkatePair?

        @MainActor
        func perform() async throws -> some IntentResult {
            let schedule = PhoneStore.current.shown()?.schedule
            var selected: String?
            if let pair {
                guard let schedule,
                    let match = schedule.skates?.first(where: { schedule.key("pair:\($0.id)") == pair.id })
                else { throw GameLookupError.pair }
                selected = match.id
            }
            SceneDelegate.open(Product.current.skateLog(guild: schedule?.guild, pair: selected))
            return .result()
        }
    }

    struct PackBag: AppIntent {
        static var title: LocalizedStringResource { "Pack my bag" }
        static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }
        static var openAppWhenRun: Bool { true }
        @available(iOS 26.0, *)
        static var supportedModes: IntentModes { .foreground(.immediate) }

        @MainActor
        func perform() async throws -> some IntentResult {
            let product = Product.current
            SceneDelegate.open(
                product.publicURL(product.calendar).appending(queryItems: [.init(name: "kit", value: "bag")]))
            return .result()
        }
    }

    struct AtRink: AppIntent {
        static var title: LocalizedStringResource { "At the rink" }
        static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }
        static var openAppWhenRun: Bool { true }
        @available(iOS 26.0, *)
        static var supportedModes: IntentModes { .foreground(.immediate) }

        @MainActor
        func perform() async throws -> some IntentResult {
            let product = Product.current
            SceneDelegate.open(
                product.publicURL(product.calendar).appending(queryItems: [.init(name: "kit", value: "rink")]))
            return .result()
        }
    }

    struct OfferToSub: AppIntent {
        static var title: LocalizedStringResource { "Set sub availability" }
        static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }
        static var openAppWhenRun: Bool { true }
        @available(iOS 26.0, *)
        static var supportedModes: IntentModes { .foreground(.immediate) }

        @MainActor
        func perform() async throws -> some IntentResult {
            let product = Product.current
            SceneDelegate.open(
                product.publicURL(product.root + "/settings").appending(queryItems: [
                    .init(name: "tab", value: "subs")
                ]))
            return .result()
        }
    }
#else
    struct GoalieCount: AppIntent {
        static var title: LocalizedStringResource { "Get goalie count" }
        static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }
        @Parameter(title: "Game") var game: HockeyGame?

        func perform() async throws -> some IntentResult & ReturnsValue<Int> & ProvidesDialog {
            let (plan, checked) = try HockeyGame.selection(game)
            guard let count = plan.roll?.goalies else { throw GameLookupError.goalies }
            let text = "\(count) \(count == 1 ? "goalie" : "goalies")"
            return .result(value: count, dialog: "\(text). Last checked \(checked).")
        }
    }
#endif
