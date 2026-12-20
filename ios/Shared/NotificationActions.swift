import UIKit
import UserNotifications

extension AppDelegate: UNUserNotificationCenterDelegate {
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        #if RALLY
            if PlanNotifications.personal(notification.request.identifier) { return [] }
        #endif
        return [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
    ) async {
        await NotificationAction(response)?.perform()
    }
}

/// A scheduled notification can arrive after its private offline card expires.
/// Keep only its bounded, revalidated navigation target and opaque action checks
/// in protected storage. No venue, names, equipment, lineup or permission to write.
struct NoticeRoute: Codable, Sendable {
    let path: String
    let kind: PlanKind
    let start: Int64
    let end: Int64
    let check: String?
    let duty: String?

    init(_ plan: PhonePlan, schedule: PhoneSchedule, settings: PhoneSettings) {
        path = plan.path
        kind = plan.kind
        start = plan.start
        end = plan.end
        #if STRIDE
            check = plan.canOpen && !plan.confirmed && (kind == .game || kind == .practice) ? plan.reply : nil
            duty = schedule.dutyKey(plan, settings: settings)
        #else
            check = nil
            duty = nil
        #endif
    }

    func destination(for action: NotificationAction, now: Int64) -> URL? {
        guard now < end, let target = PhonePlan.destination(for: path) else { return nil }
        #if STRIDE
            if now < start, let check, check.opaqueID, check == action.check,
                PlanNotice.answers.contains(action.action)
            {
                // Only a proposed answer. Stride rechecks the session, deadline and
                // revision in a live read and asks the player to confirm before saving.
                return target.appending(queryItems: [
                    URLQueryItem(name: "answer", value: action.action), URLQueryItem(name: "check", value: check),
                ])
            }
        #endif
        return target
    }
}

struct NotificationAction: Sendable {
    let key: String
    let action: String
    let check: String?
    let duty: String?
    var token: String?
    var wake = false
    @MainActor private static var lastResponse: String?

    func target(in store: PhoneStore, at time: Int64) -> (route: NoticeRoute, now: Int64, plan: PhonePlan?)? {
        guard let scope = store.activeScope else { return nil }
        let settings = store.settings(scope: scope, pruningAt: time)
        guard settings.alerts || wake else { return nil }
        if let card = store.card(at: time) {
            let schedule = card.schedule
            guard schedule.scope == scope else { return nil }
            let now = card.time(at: time)
            if let plan = schedule.plans.first(where: { schedule.key($0.id) == key }) {
                guard plan.end > now else { return nil }
                return (NoticeRoute(plan, schedule: schedule, settings: settings), now, plan)
            }
            guard let prior = settings.noticeRoutes?[key], schedule.incomplete?.contains(prior.kind) == true
            else { return nil }
        }
        guard let route = settings.noticeRoutes?[key], time >= settings.lastRead - 300_000, time < route.end
        else { return nil }
        return (route, time, nil)
    }

    @MainActor
    func perform() async {
        // A cold launch may deliver the response through both the scene and the delegate.
        if let token {
            guard Self.lastResponse != token else { return }
            Self.lastResponse = token
        }
        guard action != UNNotificationDismissActionIdentifier else { return }
        await DeviceBridge.shared.deliver(self)
    }

    @MainActor
    func deliver(in store: PhoneStore) async {
        let time = Date().milliseconds
        #if STRIDE
            if action == UNNotificationDefaultActionIdentifier, let schedule = store.card(at: time)?.schedule,
                let pair = schedule.duePairs[key], store.settings(schedule).alerts
            {
                SceneDelegate.open(Product.current.skateLog(guild: schedule.guild, pair: pair.id))
                return
            }
        #endif
        guard let target = target(in: store, at: time) else {
            if action != PlanNotice.done && action != PlanNotice.snooze { SceneDelegate.openCalendar() }
            return
        }
        if action == PlanNotice.directions, let plan = target.plan, let scope = store.activeScope,
            await RinkSelections.shared.open(plan, scope: scope)
        {
            return
        }
        #if STRIDE
            if action == PlanNotice.done || action == PlanNotice.snooze {
                guard let scope = store.activeScope else { return }
                var settings = store.settings(scope: scope)
                guard settings.alerts, let duty, duty == target.route.duty, target.now < target.route.start else {
                    return
                }
                let snooze = action == PlanNotice.snooze ? target.now + 600_000 : nil
                let choice = PhoneSettings.Duty(fingerprint: duty, snooze: snooze)
                settings.duties[key] = choice
                do {
                    try store.save(settings, scope: scope)
                } catch { return }
                let notice = PlanNotice.packing(key: key, time: snooze, duty: duty)
                let center = UNUserNotificationCenter.current()
                center.removePendingNotificationRequests(withIdentifiers: [notice.id])
                center.removeDeliveredNotifications(withIdentifiers: [notice.id])
                if let snooze, snooze < target.route.start { try? await center.add(notice.request) }
                return
            }
        #endif
        // An expired card must never route Maps to a stale address.
        if let url = target.route.destination(for: self, now: target.now) { SceneDelegate.open(url) }
    }
}

extension NotificationAction {
    init?(_ response: UNNotificationResponse) {
        let request = response.notification.request
        #if RALLY
            guard !PlanNotifications.personal(request.identifier) else { return nil }
        #endif
        guard request.identifier.hasPrefix(PlanNotice.prefix) || request.identifier.hasPrefix("wake."),
            let key = request.content.userInfo["plan"] as? String, key.opaqueID
        else { return nil }
        self.init(
            key: key, action: response.actionIdentifier, check: request.content.userInfo["check"] as? String,
            duty: request.content.userInfo["duty"] as? String,
            token: "\(request.identifier)-\(response.notification.date.milliseconds)-\(response.actionIdentifier)",
            wake: request.identifier.hasPrefix("wake."))
    }
}
