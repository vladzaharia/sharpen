import Foundation

#if STRIDE
    import AlarmKit
    import SwiftUI
    import UserNotifications

    struct WakeTime: Encodable {
        let plan: String
        let time: Int64
        let reminder: Bool
    }

    @available(iOS 26.0, *)
    private struct EarlyIce: AlarmMetadata {}

    struct WakeAlarm: Codable, Sendable {
        let id: UUID
        let kind: PlanKind
        var start: Int64
        var time: Int64
        let lead: Int64
        var reminder = false

        static var feature: String {
            if #available(iOS 26.0, *) { return "wake" }
            return "wakeReminder"
        }

        static let prefix = "wake."
        private var identifier: String { Self.prefix + id.uuidString }

        init(plan: PhonePlan, time: Int64, now: Int64, id: UUID = UUID()) throws {
            let departure = plan.leave ?? plan.start
            guard plan.confirmed, plan.canOpen, [.game, .practice, .ice].contains(plan.kind),
                time > now, time <= departure, time >= departure - 86_400_000
            else { throw DeviceFailure.stale }
            self.id = id
            self.kind = plan.kind
            self.start = plan.start
            self.time = time
            self.lead = departure - time
        }

        /// An explicit wake-up follows this trip. A partial refresh cannot cancel a
        /// different team's alarm, and an elapsed wake-up is never created again.
        func updated(plan id: String, schedule: PhoneSchedule, now: Int64) -> Self? {
            guard time > now else { return nil }
            guard let plan = schedule.plans.first(where: { $0.id == id }) else {
                return schedule.incomplete?.contains(kind) == true
                    || !(schedule.from..<schedule.to).contains(start)
                    ? self : nil
            }
            var moved = try? Self(plan: plan, time: (plan.leave ?? plan.start) - lead, now: now, id: self.id)
            moved?.reminder = reminder
            return moved
        }

        @MainActor
        mutating func confirm(_ plan: PhonePlan, sheets: PlanSheets) async throws {
            let date = plan.noticeWhen(time)
            if #available(iOS 26.0, *) {
                if AlarmManager.shared.authorizationState != .denied {
                    _ = try await sheets.ask("Wake up \(date)?", ["Set alarm"])
                    if try await AlarmManager.shared.requestAuthorization() == .authorized { return }
                }
                let choice = try await sheets.ask(
                    "Alarm access is off", ["Set a reminder for \(date)", "Open Settings"])
                if choice == 1 {
                    if let url = URL(string: UIApplication.openSettingsURLString) {
                        await UIApplication.shared.open(url)
                    }
                    throw DeviceFailure.denied
                }
            } else {
                _ = try await sheets.ask("Reminder for \(date)?", ["Set reminder"])
            }
            guard try await PlanNotifications.requestAccess() else { throw DeviceFailure.denied }
            reminder = true
        }

        @MainActor
        func schedule(key: String, words: String = "") async throws {
            if #available(iOS 26.0, *), !reminder {
                let alert: AlarmPresentation.Alert
                if #available(iOS 26.1, *) {
                    alert = AlarmPresentation.Alert(title: "Early ice")
                } else {
                    alert = AlarmPresentation.Alert(
                        title: "Early ice",
                        stopButton: AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.fill"))
                }
                let attributes = AlarmAttributes(
                    presentation: AlarmPresentation(alert: alert),
                    metadata: EarlyIce(), tintColor: Color("AccentColor"))
                _ = try await AlarmManager.shared.schedule(
                    id: id,
                    configuration: .alarm(
                        schedule: .fixed(time.date),
                        attributes: attributes))
            } else {
                let content = UNMutableNotificationContent()
                content.title = "Early ice"
                content.body = words
                content.sound = .default
                content.userInfo = ["plan": key]
                var calendar = Calendar(identifier: .gregorian)
                calendar.timeZone = .gmt
                let components = calendar.dateComponents(
                    [.timeZone, .year, .month, .day, .hour, .minute, .second], from: time.date)
                let trigger = UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
                try await UNUserNotificationCenter.current().add(
                    UNNotificationRequest(identifier: identifier, content: content, trigger: trigger))
            }
        }

        func cancel() throws {
            if #available(iOS 26.0, *) {
                let manager = AlarmManager.shared
                if manager.authorizationState == .authorized, try manager.alarms.contains(where: { $0.id == id }) {
                    try manager.cancel(id: id)
                }
            }
            UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [identifier])
            UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [identifier])
        }

        struct Update: Sendable {
            var records: [String: WakeAlarm] = [:]
            var issue: DeviceFailure?
        }

        static func obsoleteDelivery(_ request: UNNotificationRequest, schedule: PhoneSchedule, now: Int64) -> Bool
        {
            guard request.identifier.hasPrefix(prefix), let key = request.content.userInfo["plan"] as? String
            else { return false }
            guard let plan = schedule.plans.first(where: { schedule.key($0.id) == key }) else {
                return schedule.incomplete?.isEmpty != false
            }
            return !plan.canOpen || !plan.confirmed || plan.end <= now
        }

        @MainActor
        static func reconcile(_ records: [String: Self], schedule: PhoneSchedule, now: Int64) async throws
            -> Update
        {
            let center = UNUserNotificationCenter.current()
            let obsolete = await center.deliveredNotifications().map(\.request).filter {
                obsoleteDelivery($0, schedule: schedule, now: now)
            }
            if !obsolete.isEmpty {
                center.removeDeliveredNotifications(withIdentifiers: obsolete.map(\.identifier))
            }
            var result = Update()
            guard !records.isEmpty else { return result }
            var active = Set<UUID>()
            if #available(iOS 26.0, *), records.values.contains(where: { !$0.reminder && $0.time > now }) {
                if AlarmManager.shared.authorizationState == .authorized {
                    active = Set(try AlarmManager.shared.alarms.map(\.id))
                } else {
                    result.issue = .denied
                }
            }
            if records.values.contains(where: \.reminder) {
                if !(await PlanNotifications.allowed()) { result.issue = .denied }
                let requests = await center.pendingNotificationRequests()
                active.formUnion(
                    requests.compactMap { request in
                        request.identifier.hasPrefix(prefix)
                            ? UUID(uuidString: String(request.identifier.dropFirst(prefix.count))) : nil
                    })
            }
            for (planID, alarm) in records where active.contains(alarm.id) {
                do {
                    guard let update = alarm.updated(plan: planID, schedule: schedule, now: now) else {
                        if alarm.time > now { try alarm.cancel() }
                        continue
                    }
                    if update.time != alarm.time {
                        try await update.schedule(key: schedule.key(planID), words: schedule.wakeWords(planID))
                    }
                    result.records[planID] = update
                } catch {
                    // Keep the old identifier available for manual cancellation
                    // and still reconcile the player's other games.
                    result.records[planID] = alarm
                    result.issue = .failed
                }
            }
            return result
        }
    }
#endif
