import AppIntents

/// Open the player's or captain's calendar from Siri, Spotlight and Shortcuts.
/// There is no club, account or game data in the system's shortcut index.
struct OpenCalendar: AppIntent {
    static var title: LocalizedStringResource { "Open calendar" }
    static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }
    static var openAppWhenRun: Bool { true }
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground(.immediate) }

    @MainActor
    func perform() async throws -> some IntentResult {
        SceneDelegate.openCalendar()
        return .result()
    }
}

struct HockeyShortcuts: AppShortcutsProvider {
    #if STRIDE
        static let shortcutTileColor = ShortcutTileColor.lightBlue
    #else
        static let shortcutTileColor = ShortcutTileColor.red
    #endif

    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: OpenCalendar(),
            phrases: ["Show my \(.applicationName) calendar", "Open calendar in \(.applicationName)"],
            shortTitle: "Open calendar",
            systemImageName: "calendar"
        )
        #if STRIDE
            AppShortcut(
                intent: GameDeparture(),
                phrases: [
                    "When do I leave for my \(.applicationName) game", "Get my departure time in \(.applicationName)",
                ],
                shortTitle: "Departure time", systemImageName: "car"
            )
            AppShortcut(
                intent: GameJersey(), phrases: ["Which jersey do I wear in \(.applicationName)"],
                shortTitle: "Jersey", systemImageName: "tshirt"
            )
            AppShortcut(
                intent: PackBag(), phrases: ["Pack my bag with \(.applicationName)"],
                shortTitle: "Pack my bag", systemImageName: "bag"
            )
            AppShortcut(
                intent: AtRink(), phrases: ["Show my rink details in \(.applicationName)"],
                shortTitle: "At the rink", systemImageName: "mappin"
            )
            AppShortcut(
                intent: LogSkate(), phrases: ["Log a skate in \(.applicationName)"],
                shortTitle: "Log a skate", systemImageName: "figure.hockey"
            )
            AppShortcut(
                intent: OfferToSub(), phrases: ["Set my sub availability in \(.applicationName)"],
                shortTitle: "Set sub availability", systemImageName: "person.badge.plus"
            )
        #else
            AppShortcut(
                intent: GoalieCount(), phrases: ["How many goalies do we have in \(.applicationName)"],
                shortTitle: "Goalie count", systemImageName: "figure.hockey"
            )
        #endif
    }
}
