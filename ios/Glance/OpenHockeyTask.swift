#if STRIDE
    import AppIntents
    import Foundation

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
                    let url = plan.directionsURL,
                    await UIApplication.shared.open(url)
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
