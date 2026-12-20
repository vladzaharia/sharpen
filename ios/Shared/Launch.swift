import UIKit
import UserNotifications

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        BackgroundPlans.register()
        GameGlances.register()
        let notifications = UNUserNotificationCenter.current()
        notifications.delegate = self
        notifications.setNotificationCategories(PlanNotice.categories())
        #if RALLY
            Task { await PlanNotifications.removePersonalNotices() }
        #endif
        application.shortcutItems = Product.current.shortcuts.map {
            UIApplicationShortcutItem(
                type: $0.id, localizedTitle: $0.name,
                localizedSubtitle: nil, icon: .init(systemImageName: $0.icon)
            )
        }
        return true
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private static weak var connected: SceneDelegate?
    private static var pendingCalendar = false
    private static var pendingURL: URL?
    private var privacyScreen: UIView?

    static func open(_ url: URL) {
        guard Product.current.accepts(url) else { return }
        if let app = connected?.app {
            app.open(url)
        } else {
            pendingURL = url
        }
    }

    func sceneWillResignActive(_ scene: UIScene) {
        guard let window, privacyScreen == nil else { return }
        let shield = UIView(frame: window.bounds)
        shield.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        shield.backgroundColor = UIColor(named: "Ink")
        window.addSubview(shield)
        privacyScreen = shield
    }

    #if STRIDE
        func sceneDidEnterBackground(_ scene: UIScene) { DeviceBridge.shared.stopDrive() }
    #endif

    func sceneDidBecomeActive(_ scene: UIScene) {
        Task { await GameGlances.advance() }
        privacyScreen?.removeFromSuperview()
        privacyScreen = nil
    }

    static func openCalendar() {
        pendingCalendar = connected?.app?.openShortcut("calendar") != true
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        app?.disconnect()
        if Self.connected === self { Self.connected = nil }
    }

    private var app: AppController? { window?.rootViewController as? AppController }

    func scene(
        _ scene: UIScene, willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        self.window = window
        #if targetEnvironment(simulator)
            let environment = ProcessInfo.processInfo.environment
            // The simulator can start a hosted test process before XCTest has
            // loaded its classes. Neither launch path should contact a live host.
            if NSClassFromString("XCTestCase") != nil || environment["XCInjectBundleInto"] != nil
                || environment["XCTestConfigurationFilePath"] != nil || environment["XCTestBundlePath"] != nil
            {
                window.rootViewController = UIViewController()
                window.makeKeyAndVisible()
                return
            }
        #endif
        let link = connectionOptions.userActivities.compactMap(destination).first
            ?? connectionOptions.urlContexts.compactMap { deviceLink($0.url) }.first
        let shortcut = connectionOptions.shortcutItem.flatMap { Product.current.shortcut($0.type) }
        let calendar = Self.pendingCalendar ? Product.current.shortcut("calendar") : nil
        Self.pendingCalendar = false
        window.rootViewController = AppController(start: link ?? shortcut ?? Self.pendingURL ?? calendar ?? Product.current.home)
        Self.pendingURL = nil
        Self.connected = self
        window.makeKeyAndVisible()
        if let response = connectionOptions.notificationResponse, let action = NotificationAction(response) {
            Task { await action.perform() }
        }
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        if let url = contexts.compactMap({ deviceLink($0.url) }).first { app?.open(url) }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        if let url = destination(userActivity) { app?.open(url) }
    }

    func windowScene(
        _ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem,
        completionHandler: @escaping (Bool) -> Void
    ) {
        completionHandler(app?.openShortcut(shortcutItem.type) ?? false)
    }

    private func destination(_ activity: NSUserActivity) -> URL? {
        if let result = HockeySearch.destination(activity) { return result }
        guard activity.activityType == NSUserActivityTypeBrowsingWeb, let url = activity.webpageURL else {
            return nil
        }
        return deviceLink(url)
    }

    private func deviceLink(_ url: URL) -> URL? {
        WidgetLink.destination(for: url, card: PhoneStore.current.card(), at: Date().milliseconds)
    }
}
