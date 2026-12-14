import ActivityKit
import UIKit
import WidgetKit

extension PhonePlan {
    func activity(checked: Int64) -> GameActivity.ContentState? {
        guard confirmed, canOpen, kind == .game || kind == .practice, let destination else { return nil }
        var state = GameActivity.ContentState(
            game: destination, directions: !place.isEmpty, checked: checked.date, start: start.date, end: end.date,
            zone: zone, practice: kind == .practice)
        #if STRIDE
            state.pack = pack?.date
            state.leave = leave?.date
            state.arrive = arrive?.date
            state.dress = dress?.date
        #else
            if let roll {
                state.roll = .init(
                    expected: roll.expected, arrived: roll.arrived, missing: roll.missing,
                    goalies: roll.goalies, active: roll.active, short: roll.active ? roll.short : nil)
            }
        #endif
        return state
    }

    func follow(checked: Int64, now: Int64, expires: Int64) -> GameActivity.ContentState? {
        guard let state = activity(checked: checked), now < expires else { return nil }
        #if STRIDE
            guard now < start, start <= expires else { return nil }
        #else
            guard state.roll?.active == true, now < end else { return nil }
        #endif
        return state
    }
}

extension PhoneSchedule {
    func glance(at now: Int64) -> GlanceCard {
        var games = [GlanceGame]()
        var teams = Set<String>()
        for plan in HockeyGame.choices(self, now: now) {
            guard let state = plan.activity(checked: at) else { continue }
            // Include each team's next game, plus any second game still within this card.
            if !teams.insert(plan.teamId ?? "").inserted, plan.start >= expires { continue }
            var game = GlanceGame(
                key: key(plan.id), state: state, teamID: plan.teamId, team: plan.team.map { String($0.prefix(64)) }
            )
            #if STRIDE
                game.jersey = plan.jersey.map { String($0.prefix(64)) }
                game.duties = plan.duties?.count ?? 0
            #endif
            games.append(game)
            if games.count == 24 { break }
        }
        return GlanceCard(expires: expires.date, games: games, subAvailableUntil: subAvailableUntil?.date)
    }
}

@MainActor
enum GameGlances {
    private typealias Activity = ActivityKit.Activity<GameActivity>
    private static var expiry: Task<Void, Never>?

    static var available: Bool { ActivityAuthorizationInfo().areActivitiesEnabled }

    static func clear() {
        expiry?.cancel()
        GlanceStore.replace(with: nil)
        WidgetCenter.shared.reloadAllTimelines()
        #if STRIDE
            if #available(iOS 18.0, *) { ControlCenter.shared.reloadControls(ofKind: "SubAvailability") }
        #endif
        let ids = Activity.activities.map(\.id)
        Task { for id in ids { await finish(id) } }
    }

    // Resolve IDs inside the nonisolated call. ActivityKit's references are
    // not Sendable and its async mutations run off the caller's actor.
    private nonisolated static func finish(_ id: String) async {
        await Activity.activities.first(where: { $0.id == id })?.end(nil, dismissalPolicy: .immediate)
    }

    private nonisolated static func update(_ id: String, state: GameActivity.ContentState, expires: Date) async {
        await Activity.activities.first(where: { $0.id == id })?.update(
            ActivityContent(state: state, staleDate: min(state.stale, expires)))
    }

    private static func start(key: String, state: GameActivity.ContentState, expires: Date) throws -> Activity {
        let attributes = GameActivity(key: key)
        let content = ActivityContent(state: state, staleDate: min(state.stale, expires))
        #if STRIDE
            if #available(iOS 26.0, *), state.countdown > Date().addingTimeInterval(60) {
                return try Activity.request(
                    attributes: attributes, content: content, pushType: nil, style: .standard,
                    alertConfiguration: AlertConfiguration(
                        title: "Hockey countdown", body: "Check your times for the rink.", sound: .default),
                    start: state.countdown)
            }
            guard state.start.timeIntervalSinceNow <= 8 * 3600 else { throw DeviceFailure.unavailable }
        #endif
        return try Activity.request(attributes: attributes, content: content)
    }

    private static func observe(_ activity: Activity, expires: Date) {
        expiry?.cancel()
        let state = activity.content.state
        let end = min(state.roll == nil ? state.start : state.end, expires)
        expiry = Task {
            do {
                try await Task.sleep(for: .seconds(max(0, end.timeIntervalSinceNow)))
                if !Task.isCancelled { await finish(activity.id) }
            } catch {}
        }
    }

    static func change(plan id: String, enabled: Bool, schedule: PhoneSchedule, now: Int64) async throws {
        let key = schedule.key(id)
        let existing = Activity.activities
        if !enabled {
            for item in existing where item.attributes.key == key {
                await finish(item.id)
            }
            return
        }
        guard available else { throw DeviceFailure.denied }
        guard let state = try schedule.plan(id).follow(checked: schedule.at, now: now, expires: schedule.expires)
        else { throw DeviceFailure.unavailable }
        if existing.contains(where: { $0.attributes.key == key }) { return }

        // End the previous game only once the OS accepts its replacement.
        let added = try start(key: key, state: state, expires: schedule.expires.date)
        observe(added, expires: schedule.expires.date)
        for item in existing { await finish(item.id) }
    }

    static func current(_ schedule: PhoneSchedule) -> String? {
        guard let key = Activity.activities.first?.attributes.key else { return nil }
        return schedule.plans.first { schedule.key($0.id) == key }?.id
    }

    static func refresh(_ schedule: PhoneSchedule, now: Int64) async -> Bool {
        var complete = true
        GlanceStore.replace(with: schedule.glance(at: now))
        WidgetCenter.shared.reloadAllTimelines()
        #if STRIDE
            if #available(iOS 18.0, *) { ControlCenter.shared.reloadControls(ofKind: "SubAvailability") }
        #endif
        // Use OS activities as the source of truth. A user-dismissed countdown
        // does not reappear on a new app launch or a background refresh.
        for activity in Activity.activities {
            let key = activity.attributes.key
            guard let plan = schedule.plans.first(where: { schedule.key($0.id) == key }),
                let state = plan.follow(checked: schedule.at, now: now, expires: schedule.expires)
            else {
                await finish(activity.id)
                continue
            }
            let expires = schedule.expires.date
            if #available(iOS 26.0, *), activity.activityState == .pending,
                activity.content.state.countdown != state.countdown
            {
                // ActivityKit can't change a pending start with an update.
                if let revised = try? start(key: key, state: state, expires: expires) {
                    observe(revised, expires: expires)
                } else {
                    // Do not leave an old start alert armed when iOS refuses a replacement.
                    complete = false
                }
                await finish(activity.id)
                continue
            }
            await update(activity.id, state: state, expires: expires)
            observe(activity, expires: expires)
        }
        return complete
    }
}
