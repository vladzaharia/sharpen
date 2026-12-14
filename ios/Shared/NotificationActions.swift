import UIKit
import UserNotifications

extension AppDelegate: UNUserNotificationCenterDelegate {
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
    ) async {
        await NotificationAction(response)?.perform()
    }
}

struct NotificationAction: Sendable {
    let key: String
    let action: String
    let check: String?
    let duty: String?
    var token: String?
    @MainActor private static var lastResponse: String?

    func destination(in schedule: PhoneSchedule) -> URL? {
        guard let plan = schedule.plans.first(where: { schedule.key($0.id) == key }) else { return nil }
        if plan.canOpen { return plan.answer(action, checking: check) }
        return plan.destination
    }

    @MainActor
    func perform() async {
        // A cold launch may deliver the response through both the scene and the delegate.
        if let token {
            guard Self.lastResponse != token else { return }
            Self.lastResponse = token
        }
        let store = PhoneStore.current
        let time = Date().milliseconds
        guard let card = store.card(at: time) else { return }
        let now = card.time(at: time)
        let schedule = card.schedule
        #if STRIDE
            if let pair = schedule.duePairs[key], action == UNNotificationDefaultActionIdentifier {
                SceneDelegate.open(Product.current.skateLog(guild: schedule.guild, pair: pair.id))
                return
            }
        #endif
        guard let plan = schedule.plans.first(where: { schedule.key($0.id) == key }) else { return }
        switch action {
        case PlanNotice.directions:
            guard plan.canOpen, let url = plan.directionsURL else { return }
            await UIApplication.shared.open(url)
        case PlanNotice.done, PlanNotice.snooze:
            // A check-off is private. Never mutate the team's assignment.
            var settings = store.settings(schedule)
            #if STRIDE
                let tasks = schedule.localDuties(plan, settings: settings)
            #else
                let tasks = plan.duties ?? []
            #endif
            guard settings.alerts, plan.canOpen, plan.confirmed, let duty,
                duty == schedule.dutyKey(plan, titles: tasks), !tasks.isEmpty, plan.start > now
            else { return }
            let snooze = action == PlanNotice.snooze ? now + 600_000 : nil
            settings.duties[key] = PhoneSettings.Duty(fingerprint: duty, snooze: snooze)
            try? store.save(settings, for: schedule)
            let notice = PlanNotice(
                key: key, kind: .pack, title: "Team duties", body: tasks.joined(separator: ", "),
                time: snooze, duty: duty)
            let center = UNUserNotificationCenter.current()
            center.removePendingNotificationRequests(withIdentifiers: [notice.id])
            center.removeDeliveredNotifications(withIdentifiers: [notice.id])
            if let snooze, snooze < plan.start { try? await center.add(notice.request) }
        case UNNotificationDismissActionIdentifier:
            break
        default:
            // Stride always validates the account, response and deadline in the opened game.
            if let url = destination(in: schedule) { SceneDelegate.open(url) }
        }
    }
}

extension NotificationAction {
    init?(_ response: UNNotificationResponse) {
        let request = response.notification.request
        guard request.identifier.hasPrefix(PlanNotice.prefix) || request.identifier.hasPrefix("wake."),
            let key = request.content.userInfo["plan"] as? String
        else { return nil }
        self.init(
            key: key, action: response.actionIdentifier, check: request.content.userInfo["check"] as? String,
            duty: request.content.userInfo["duty"] as? String,
            token: "\(request.identifier)-\(response.notification.date.milliseconds)-\(response.actionIdentifier)")
    }
}
