import Foundation

/// The crown scrolls through instructions. Only an explicit completion changes
/// the practice log. End-of-interval feedback never starts a shot or a new set.
struct WristRun: Codable, Equatable, Sendable {
    let plan: WristPlan
    let started: Int
    var done = 0
    var since: Int
    var paused: Int?
    var pauses: [[Int]] = []
    var rest = 0
    var edits: [[Int]]?

    var set: WristSet? { plan.sets?[done] }

    init(_ plan: WristPlan, at time: Int) {
        self.plan = plan
        started = time
        since = time
    }

    var interval: WatchOffer.Interval { plan.intervals[done] }
    var card: WatchOffer.Card { plan.cards[interval.card] }
    var last: Bool { done + 1 == plan.intervals.count }
    var duration: Int { rest > 0 ? rest : interval.seconds }
    var deadline: Int? { paused == nil && duration > 0 ? since + duration : nil }

    func elapsed(_ now: Int) -> Int { max(0, (paused ?? now) - since) }
    func clock(_ now: Int) -> Int { duration > 0 ? max(0, duration - elapsed(now)) : elapsed(now) }
    func work(_ now: Int) -> Int {
        max(0, (paused ?? now) - started - pauses.reduce(0) { $0 + $1[1] - $1[0] })
    }

    mutating func togglePause(_ now: Int) throws {
        if let paused {
            guard now >= paused else { throw TrainingProblem.invalid }
            if now > paused {
                since += now - paused
                pauses.append([paused, now])
            }
            self.paused = nil
        } else {
            guard pauses.count < 200, now >= since else { throw TrainingProblem.invalid }
            paused = now
        }
    }
}

struct WristSession: Codable, Sendable {
    private(set) var epoch = ""
    private(set) var revision = -1
    private(set) var plan: WristPlan?
    private(set) var run: WristRun?
    private(set) var pending: [WristReceipt] = []
    private(set) var closed: [String] = []
    /// What each finish that waits was. The phone knows, and is not told again.
    private(set) var kinds: [String: TrainingRecipe.Kind]?

    var report: WristReport {
        WristReport(epoch: epoch, pending: pending, revision: revision,
                    retained: [plan?.id, run?.plan.id].compactMap { $0 })
    }
    var waiting: Set<TrainingRecipe.Kind> { Set(pending.map { kinds?[$0.id] ?? .strength }) }
    var canStart: Bool { pending.count < 8 }
    var expires: Int? {
        let retention = pending.map { $0.at + 3 * 86400 + 1 }.min()
        return [plan?.expires, run?.plan.expires, retention].compactMap { $0 }.min()
    }

    mutating func expire(_ now: Int) {
        if let active = run, active.plan.expires <= now { close(active.plan) }
        if let plan, plan.expires <= now { self.plan = nil }
        pending.removeAll { $0.at < now - 3 * 86400 }
    }

    mutating func apply(_ incoming: WristDelivery, now: Int) {
        expire(now)
        if incoming.epoch != epoch {
            self = WristSession()
            epoch = incoming.epoch
        }
        guard incoming.revision > revision else { return }
        revision = incoming.revision
        let acknowledged = Set(incoming.acknowledged)
        pending.removeAll { acknowledged.contains($0.id) }
        if let current = run, acknowledged.contains(current.plan.id) { close(current.plan) }
        guard let next = incoming.plan, next.playable, next.expires > now, !closed.contains(next.id),
            !acknowledged.contains(next.id), next.id != run?.plan.id
        else {
            plan = nil
            return
        }
        // An athlete can send another drill while this one is in progress.
        // Hold it for the next start without interrupting the current timer.
        plan = next
    }

    mutating func start(_ now: Int) throws {
        guard run == nil, let plan, plan.playable, plan.issued - 300 <= now, plan.expires > now,
            canStart else { throw TrainingProblem.unavailable }
        run = WristRun(plan, at: now)
        self.plan = nil
    }

    mutating func pause(_ now: Int) throws {
        guard let current = run, current.plan.expires > now else { throw TrainingProblem.invalid }
        try run?.togglePause(now)
    }

    mutating func advance(_ now: Int, actual: (value: Int, grams: Int)? = nil) throws {
        guard var current = run, current.paused == nil, now >= current.since, now < current.plan.expires
        else { throw TrainingProblem.invalid }
        if let actual {
            guard current.rest == 0, let set = current.set, set.accepts(actual.value, actual.grams)
            else { throw TrainingProblem.invalid }
            if actual.value != set.value || actual.grams != set.grams {
                current.edits = (current.edits ?? []) + [[current.done, actual.value, actual.grams]]
            }
        }
        if current.rest > 0 {
            current.rest = 0
        } else if current.last {
            try record(current, completed: current.done + 1, now: now)
            return
        } else {
            current.rest = current.interval.rest
            current.done += 1
        }
        current.since = now
        run = current
    }

    mutating func finish(_ now: Int) throws {
        guard let current = run else { throw TrainingProblem.invalid }
        try record(current, completed: current.done, now: now)
    }

    private mutating func record(_ current: WristRun, completed: Int, now: Int) throws {
        guard current.work(now) > 0, canStart else { throw TrainingProblem.invalid }
        // A paused finish ends at the pause instead of counting idle time.
        let receipt = WristReceipt(
            id: current.plan.id, started: current.started, at: current.paused ?? now,
            pauses: current.pauses, done: completed, edits: current.edits)
        guard receipt.matches(current.plan, now: now) else { throw TrainingProblem.invalid }
        pending.append(receipt)
        kinds = (kinds ?? [:]).filter { id, _ in pending.contains { $0.id == id } }
        kinds?[receipt.id] = current.plan.kind
        close(current.plan)
    }

    mutating func discard() {
        if let current = run { close(current.plan) }
    }

    private mutating func close(_ current: WristPlan) {
        closed = Array((closed + [current.id]).suffix(48))
        run = nil
    }
}
