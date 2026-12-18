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
    init() {}
    init(key: String) { self.key = key }

    @MainActor
    func perform() async throws -> some IntentResult {
        #if !WIDGETS
            let now = Date().milliseconds
            guard let card = PhoneStore.current.card(at: now),
                let live = GameGlances.liveTrip(key: key),
                let plan = card.schedule.plans.first(where: { card.schedule.key($0.id) == key }),
                let day = card.schedule.currentTrip(key: key, now: card.time(at: now), live: live)?.gameDay
            else { throw GameLookupError.empty }
            if day.shortcut == .directions,
                await RinkSelections.shared.open(plan, scope: card.schedule.scope)
            {
                return .result()
            }

            // The account, venue or time may have changed while Maps was opening.
            let device = Date().milliseconds
            guard let latest = PhoneStore.current.card(at: device),
                let active = GameGlances.liveTrip(key: key),
                let url = latest.schedule.tripRoute(
                    key: key, shortcut: day.shortcut,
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

    /// Resolve the venue after unlock from the latest valid local card. No
    /// address or coordinates need to be embedded in a widget or Live Activity.
    struct RinkDirections: LiveActivityIntent {
        static var title: LocalizedStringResource { "Directions to the rink" }
        static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }
        static var isDiscoverable: Bool { false }
        static var openAppWhenRun: Bool { true }
        @available(iOS 26.0, *)
        static var supportedModes: IntentModes { .foreground(.immediate) }
        @Parameter(title: "Game") var key: String
        init() {}
        init(key: String) { self.key = key }

        @MainActor
        func perform() async throws -> some IntentResult {
            #if !WIDGETS
                let device = Date().milliseconds
                guard let card = PhoneStore.current.card(at: device),
                    let plan = HockeyGame.choices(card.schedule, now: card.time(at: device)).first(where: {
                        card.schedule.key($0.id) == key
                    }),
                    await RinkSelections.shared.open(plan, scope: card.schedule.scope)
                else { throw GameLookupError.empty }
            #endif
            return .result()
        }
    }

    @available(iOS 18.0, *)
    enum HockeyTask: String, AppEnum {
        case subs, bag, rink
        static var typeDisplayRepresentation: TypeDisplayRepresentation { "Hockey" }
        static var caseDisplayRepresentations: [Self: DisplayRepresentation] {
            [.subs: "Sub availability", .bag: "Pack my bag", .rink: "At the rink"]
        }
    }

    /// OpenIntent is in both targets. Selecting a control opens the same
    /// authenticated, interactive choice as Shortcuts, with no side effects.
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
                case .subs: _ = try await OfferToSub().perform()
                case .bag: _ = try await PackBag().perform()
                case .rink: _ = try await AtRink().perform()
                }
            #endif
            return .result()
        }
    }
#endif
