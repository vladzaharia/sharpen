import AppIntents
import Foundation

struct OpenTripShortcut: LiveActivityIntent {
    static var title: LocalizedStringResource { "Game day" }
    static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }
    static var isDiscoverable: Bool { false }
    static var openAppWhenRun: Bool { true }
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground(.immediate) }
    @Parameter(title: "Game") var key: String
    /// A round button's place on the card, counted from the right. Without one
    /// this is the moment's own action.
    @Parameter(title: "Place") var place: Int?
    init() {}
    init(key: String, place: Int? = nil) {
        self.key = key
        self.place = place
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        #if !WIDGETS
            let now = Date().milliseconds
            guard let card = PhoneStore.current.card(at: now),
                let live = GameGlances.liveTrip(key: key),
                let plan = card.schedule.plans.first(where: { card.schedule.key($0.id) == key }),
                let trip = card.schedule.currentTrip(key: key, now: card.time(at: now), live: live),
                var action = trip.shortcut
            else { throw GameLookupError.empty }
            // An empty place opens the game, as the card around it does.
            if let place, let day = trip.gameDay {
                let signs = Array(day.signs.reversed())
                action = signs.indices.contains(place) ? signs[place] : .game
            }
            if action == .directions,
                await RinkSelections.shared.open(plan, scope: card.schedule.scope)
            {
                return .result()
            }

            // The account, venue or time may have changed while Maps was opening.
            let device = Date().milliseconds
            guard let latest = PhoneStore.current.card(at: device),
                let active = GameGlances.liveTrip(key: key),
                let url = latest.schedule.tripRoute(
                    key: key, shortcut: action,
                    now: latest.time(at: device), live: active)
            else { throw GameLookupError.empty }
            SceneDelegate.open(url)
        #endif
        return .result()
    }
}

#if STRIDE
    #if !WIDGETS
        import UIKit
    #endif

    /// The widget may be older than the schedule. Resolve its game and
    /// destination from the current account after unlock, even without a pin.
    struct RinkDirections: LiveActivityIntent {
        static var title: LocalizedStringResource { "Open rink" }
        static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }
        static var isDiscoverable: Bool { false }
        static var openAppWhenRun: Bool { true }
        @available(iOS 26.0, *)
        static var supportedModes: IntentModes { .foreground(.immediate) }
        @Parameter(title: "Game") var key: String
        @Parameter(title: "Rink details") var details: Bool?
        init() {}
        init(key: String, details: Bool) {
            self.key = key
            self.details = details
        }

        @MainActor
        func perform() async throws -> some IntentResult {
            #if !WIDGETS
                let device = Date().milliseconds
                guard let card = PhoneStore.current.card(at: device),
                    let target = card.schedule.widgetRink(
                        key: key, details: details == true, now: card.time(at: device),
                        live: GameGlances.liveTrip(key: key))
                else { throw GameLookupError.empty }
                switch target {
                case .open(let url):
                    SceneDelegate.open(url)
                case .directions(let plan):
                    guard await RinkSelections.shared.open(plan, scope: card.schedule.scope)
                    else { throw GameLookupError.empty }
                }
            #endif
            return .result()
        }
    }
#endif

@available(iOS 18.0, *)
enum HockeyTask: String, AppEnum {
    case next, training
    #if STRIDE
        case subs, bag, rink
    #else
        case roll
    #endif
    static var typeDisplayRepresentation: TypeDisplayRepresentation { "Hockey" }
    static var caseDisplayRepresentations: [Self: DisplayRepresentation] {
        #if STRIDE
            [.next: "Next game", .training: "Training", .subs: "Sub availability", .bag: "Pack my bag", .rink: "At the rink"]
        #else
            [.next: "Next game", .training: "Practice", .roll: "Roll call"]
        #endif
    }
}

/// The control stores only the requested action. Resolve it from the current
/// account in the app after unlock, even when the control is used offline.
@available(iOS 18.0, *)
struct OpenHockeyTask: OpenIntent {
    static var title: LocalizedStringResource { "Open hockey task" }
    static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }
    @Parameter(title: "Task") var target: HockeyTask

    init() {}
    init(_ target: HockeyTask) { self.target = target }

    @MainActor
    func perform() async throws -> some IntentResult {
        #if !WIDGETS
            switch target {
            case .next: open(.next)
            case .training: open(.training)
            #if STRIDE
                case .subs: _ = try await OfferToSub().perform()
                case .bag: _ = try await PackBag().perform()
                case .rink: _ = try await AtRink().perform()
            #else
                case .roll: open(.roll)
            #endif
            }
        #endif
        return .result()
    }

    #if !WIDGETS
        @MainActor private func open(_ kind: HockeyWidgetKind) {
            let now = Date().milliseconds
            SceneDelegate.open(kind.controlDestination(in: PhoneStore.current.card(at: now), at: now))
        }
    #endif
}
