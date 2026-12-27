import Foundation
import SwiftUI
import UserNotifications
import WatchConnectivity
import WatchKit

@MainActor
final class Coach: NSObject, ObservableObject, WCSessionDelegate {
    private let file = TrainingFile("training-watch.json")
    @Published private(set) var state: WristSession
    @Published private(set) var problem: WristProblem?
    /// What was refused, once more. Nil when only the person can mend it.
    private(set) var again: (() -> Void)?
    @Published private(set) var syncing = false
    /// The session that ended last, until the next one starts.
    @Published private(set) var logged: Logged?
    private var feedback: Task<Void, Never>?
    private var reminder: Task<Void, Never>?
    private var expiry: Task<Void, Never>?
    private var foreground = false
    private static let interval = "training-interval"

    override init() {
        var initial = file.load(WristSession.self) ?? WristSession()
        initial.expire(Date().trainingSecond)
        state = initial
        super.init()
        if WCSession.isSupported() {
            WCSession.default.delegate = self
            WCSession.default.activate()
        }
        scheduleExpiration()
    }

    func active(_ active: Bool) {
        foreground = active
        if active {
            reload()
        } else {
            feedback?.cancel()
        }
    }

    func settled() {
        problem = nil
        again = nil
    }

    func dismiss() { logged = nil }

    private func refuse(_ kind: WristProblem, again: (() -> Void)? = nil) {
        self.again = again
        problem = kind
    }

    /// A run and what became of it change in one step, so that no other page shows between.
    private func replace(_ next: WristSession) {
        if next.run?.plan.id != state.run?.plan.id {
            logged = next.run == nil ? Logged(state.run, in: next) : nil
        }
        state = next
    }

    private func reload() {
        let now = Date().trainingSecond
        var fresh = file.load(WristSession.self) ?? state
        fresh.expire(now)
        if WCSession.isSupported(), WCSession.default.activationState == .activated,
            let data = WCSession.default.receivedApplicationContext["training"] as? Data, data.count < 65_000,
            let delivery = try? JSONDecoder().decode(WristDelivery.self, from: data)
        {
            fresh.apply(delivery, now: now)
        }
        do {
            if fresh.epoch != "" { try file.save(fresh) }
            let prior = state
            replace(fresh)
            if prior.run != fresh.run { updateReminder() }
            scheduleExpiration()
            hapticAtEnd()
            publish()
        } catch {
            refuse(.locked) { [weak self] in self?.reload() }
        }
    }

    func publish(force: Bool = false) {
        do {
            try send(force: force)
        } catch {
            refuse(.unsent) { [weak self] in self?.publish(force: true) }
        }
    }

    private func send(force: Bool) throws {
        guard WCSession.isSupported(), WCSession.default.activationState == .activated, !state.epoch.isEmpty else { return }
        let report = state.report
        if !force, let sent = WCSession.default.applicationContext["training"] as? Data,
            let prior = try? JSONDecoder().decode(WristReport.self, from: sent), prior == report { return }
        try WCSession.default.updateApplicationContext(["training": try JSONEncoder().encode(report)])
    }

    /// The phone answers by taking what waits. Without an answer the person hears why.
    func sync() async {
        guard !syncing else { return }
        syncing = true
        defer { syncing = false }
        let waiting = state.pending.count
        let near = WCSession.isSupported() && WCSession.default.isReachable
        try? send(force: true)
        for _ in 0..<(near ? 16 : 4) {
            try? await Task.sleep(for: .milliseconds(500))
            if state.pending.count < waiting { return }
        }
        guard state.run == nil, state.plan == nil else { return }
        refuse(near ? .unsent : .missing)
    }

    func change(_ mutate: @escaping (inout WristSession, Int) throws -> Void) {
        var next = state
        do {
            try mutate(&next, Date().trainingSecond)
            try file.save(next)
            let finished = next.pending.count > state.pending.count
            replace(next)
            updateReminder()
            hapticAtEnd()
            scheduleExpiration()
            if finished { WKInterfaceDevice.current().play(.success) }
            publish()
        } catch {
            refuse(.unsaved) { [weak self] in self?.change(mutate) }
        }
    }

    private func scheduleExpiration() {
        expiry?.cancel()
        guard let time = state.expires else { return }
        expiry = Task { [weak self] in
            try? await Task.sleep(for: .seconds(max(1, time - Date().trainingSecond)))
            if !Task.isCancelled { self?.reload() }
        }
    }

    // While the app is visible, feedback is tactile. With the wrist down, an
    // optional one-shot system alert replaces the need for continuous polling.
    private func hapticAtEnd() {
        feedback?.cancel()
        guard foreground, let end = state.run?.deadline else { return }
        let delay = TimeInterval(end) - Date().timeIntervalSince1970
        guard delay > 0 else { return }
        feedback = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled, self?.foreground == true, self?.state.run?.deadline == end else { return }
            WKInterfaceDevice.current().play(.notification)
        }
    }

    @Published private(set) var alerts = UserDefaults.standard.bool(forKey: "intervalAlerts")

    func toggleAlerts() async {
        if alerts {
            alerts = false
        } else {
            let center = UNUserNotificationCenter.current()
            guard (try? await center.requestAuthorization(options: [.alert, .sound])) == true else {
                refuse(.silent)
                return
            }
            alerts = true
        }
        UserDefaults.standard.set(alerts, forKey: "intervalAlerts")
        updateReminder()
    }

    private func updateReminder() {
        let previous = reminder
        previous?.cancel()
        let run = state.run
        let enabled = alerts
        reminder = Task {
            await previous?.value
            guard !Task.isCancelled else { return }
            let center = UNUserNotificationCenter.current()
            center.removePendingNotificationRequests(withIdentifiers: [Self.interval])
            center.removeDeliveredNotifications(withIdentifiers: [Self.interval])
            guard enabled, let run, let end = run.deadline, end < run.plan.expires else { return }
            let delay = TimeInterval(end) - Date().timeIntervalSince1970
            guard delay >= 1 else { return }
            let note = UNMutableNotificationContent()
            note.title = run.rest > 0 ? "Rest complete" : "Timer complete"
            note.sound = .default
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: delay, repeats: false)
            try? await center.add(UNNotificationRequest(identifier: Self.interval, content: note, trigger: trigger))
        }
    }

    nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        Task { @MainActor in self.reload() }
    }
    nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        Task { @MainActor in self.reload() }
    }
}
