import Foundation
import WatchConnectivity

struct TrainingRequest: Codable, Sendable {
    var member: String
    var plus: Bool
    var offer: WatchOffer?
    var acknowledge: String?

    func validate() throws {
        guard member.opaqueID, offer == nil || acknowledge == nil,
            acknowledge.map({ UUID(uuidString: $0) != nil }) != false,
            plus || offer?.recipe.kind != .strength
        else { throw DeviceFailure.failed }
        try offer?.validate()
    }
}

struct TrainingResult: Codable, Sendable, Equatable {
    let id: String
    let recipe: TrainingRecipe
    let started: Int
    let at: Int
    let pauses: [[Int]]
    let done: Int
}

/// The grant is private to this account, team, participant and surface.
/// A finish supplies timing, completed intervals and any adjustments to the targets.
struct WatchInbox: Codable, Sendable {
    struct Entry: Codable, Sendable {
        var member: String
        var plan: WristPlan
        var recipe: TrainingRecipe
        var result: TrainingResult?
    }

    var scope: String
    var epoch = UUID().uuidString
    var revision = 0
    var entries: [Entry] = []
    var acknowledged: [String] = []
    var selected: String?

    var delivery: WristDelivery {
        WristDelivery(
            epoch: epoch, revision: revision, plan: entries.first { $0.plan.id == selected }?.plan,
            acknowledged: acknowledged)
    }

    mutating func reconcile(_ request: TrainingRequest, now: Int, expires: Int) throws -> TrainingResult? {
        try request.validate()
        let old = entries.count
        for entry in entries {
            if (entry.result?.at ?? entry.plan.expires) < now - 3 * 86400
                || (entry.member == request.member && !request.plus && entry.recipe.kind == .strength)
                || (entry.member == request.member && entry.result?.id == request.acknowledge && request.acknowledge != nil)
            {
                acknowledged.append(entry.plan.id)
            }
        }
        entries.removeAll { acknowledged.contains($0.plan.id) }
        acknowledged = Array(acknowledged.suffix(48))
        if old != entries.count { revision += 1 }
        if let offer = request.offer {
            // Bound the offline inbox without discarding completed workouts.
            guard entries.count < 24 else { throw TrainingProblem.full }
            let plan = try WristPlan(offer, now: now, expires: expires)
            entries.append(Entry(member: request.member, plan: plan, recipe: offer.recipe))
            selected = plan.id
            revision += 1
        }
        return entries.first { $0.member == request.member && $0.result != nil }?.result
    }

    mutating func receive(_ report: WristReport, now: Int) -> Bool {
        guard report.epoch == epoch, report.pending.count <= 8 else { return false }
        var changed = false
        for receipt in report.pending {
            guard let index = entries.firstIndex(where: { $0.plan.id == receipt.id }),
                entries[index].result == nil, receipt.matches(entries[index].plan, now: now)
            else { continue }
            let plan = entries[index].plan
            var recipe = entries[index].recipe
            if let edits = receipt.edits, let sets = plan.sets, var lines = recipe.lines {
                for edit in edits {
                    let card = plan.intervals[edit[0]].card
                    let n = sets[edit[0]].ordinal
                    lines[card].sets[n].value = edit[1]
                    lines[card].sets[n].grams = edit[2] > 0 ? edit[2] : nil
                }
                recipe.lines = lines
            }
            entries[index].result = TrainingResult(
                id: receipt.id, recipe: recipe, started: receipt.started, at: receipt.at,
                pauses: receipt.pauses, done: receipt.done)
            changed = true
        }
        // An older report cannot retire a newer phone selection. At the
        // same revision the wrist tells us what is still runnable or queued.
        if report.revision == revision {
            let remaining = Set(report.retained + report.pending.map(\.id))
            let count = entries.count
            entries.removeAll { $0.result == nil && !remaining.contains($0.plan.id) }
            if count != entries.count {
                revision += 1
                changed = true
            }
        }
        return changed
    }
}

@MainActor
final class WatchTraining: NSObject, WCSessionDelegate {
    static let shared = WatchTraining()
    private let file = TrainingFile("training-phone.json")
    private var session: WCSession? { WCSession.isSupported() ? .default : nil }

    var available: Bool {
        guard let session, session.activationState == .activated else { return false }
        return session.isPaired && session.isWatchAppInstalled
    }

    func activate() {
        guard let session, session.delegate == nil else { return }
        session.delegate = self
        session.activate()
    }

    func clear() {
        // Persist a tombstone when the watch is unreachable during sign-out.
        let reset = WatchInbox(scope: "")
        file.clear()
        try? file.save(reset)
        try? publish(reset)
    }

    private func publish(_ state: WatchInbox) throws {
        guard let session, available else { return }
        if let sent = session.applicationContext["training"] as? Data,
            let prior = try? JSONDecoder().decode(WristDelivery.self, from: sent),
            prior.epoch == state.epoch, prior.revision == state.revision { return }
        try session.updateApplicationContext(["training": try JSONEncoder().encode(state.delivery)])
    }

    func sync(_ request: TrainingRequest, schedule: PhoneSchedule, now: Int64) throws -> TrainingResult? {
        guard available else { throw DeviceFailure.unavailable }
        var state = file.load(WatchInbox.self) ?? WatchInbox(scope: schedule.scope)
        if state.scope != schedule.scope { state = WatchInbox(scope: schedule.scope) }
        let revision = state.revision
        let received = collect(&state, now: Int(now / 1000))
        let result = try state.reconcile(request, now: Int(now / 1000), expires: Int(schedule.expires / 1000))
        if received || revision != state.revision {
            try file.save(state)
        }
        if state.revision > 0 { try publish(state) }
        return result
    }

    private func collect(_ state: inout WatchInbox, now: Int) -> Bool {
        guard let data = session?.receivedApplicationContext["training"] as? Data, data.count < 65_000,
            let report = try? JSONDecoder().decode(WristReport.self, from: data)
        else { return false }
        return state.receive(report, now: now)
    }

    private func connected() {
        guard available else { return }
        guard var state = file.load(WatchInbox.self) else { return }
        if state.scope.isEmpty { try? publish(state); return }
        guard let current = PhoneStore.current.activeScope else { return }
        if state.scope != current { clear(); return }
        if collect(&state, now: Date().trainingSecond) {
            try? file.save(state)
            if state.entries.contains(where: { $0.result != nil }) {
                DeviceBridge.shared.watchChanged(workout: true)
            }
        }
        try? publish(state)
    }

    nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        Task { @MainActor in
            self.connected()
            if self.available { DeviceBridge.shared.watchChanged() }
        }
    }
    nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        Task { @MainActor in self.connected() }
    }
    nonisolated func sessionWatchStateDidChange(_ session: WCSession) {
        Task { @MainActor in
            self.connected()
            DeviceBridge.shared.watchChanged()
        }
    }
    nonisolated func sessionDidBecomeInactive(_ session: WCSession) {}
    nonisolated func sessionDidDeactivate(_ session: WCSession) {
        Task { @MainActor in
            self.clear()
            self.session?.activate()
        }
    }
}
