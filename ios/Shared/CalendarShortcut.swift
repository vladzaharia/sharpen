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
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: OpenCalendar(),
            phrases: ["Show my \(.applicationName) calendar", "Open calendar in \(.applicationName)"],
            shortTitle: "Open calendar",
            systemImageName: "calendar"
        )
    }
}
