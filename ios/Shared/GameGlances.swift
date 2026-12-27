import ActivityKit
import BackgroundTasks
import UIKit
import WidgetKit

extension PhonePlan {
    func activity(checked: Int64) -> GameActivity.Trip? {
        guard confirmed, canOpen, kind == .game || kind == .practice, let destination else { return nil }
        #if STRIDE
            let directions = !place.isEmpty
        #else
            let directions = false
        #endif
        var state = GameActivity.Trip(
            game: destination, directions: directions, checked: checked.date, start: start.date,
            end: end.date,
            zone: zone, practice: kind == .practice)
        state.final = final
        #if STRIDE
            state.pack = pack?.date
            state.leave = leave?.date
            state.arrive = arrive?.date
            state.dress = dress?.date
            state.headHome = headHome?.date
            state.back = back?.date
        #else
            state.captain = captain
            if captain == true { state.dress = dress?.date }
            state.teamTask = teamTask
            state.hasLineup = bench?.isEmpty == false && published != nil
            if let roll {
                state.roll = .init(
                    expected: roll.expected, arrived: roll.arrived, missing: roll.missing,
                    goalies: roll.goalies, active: roll.active, short: roll.active ? roll.short : nil,
                    goaliesHere: roll.goaliesHere)
            }
        #endif
        return state
    }

    func follow(checked: Int64, now: Int64, expires: Int64) -> GameActivity.Trip? {
        guard let value = activity(checked: checked), now < expires else { return nil }
        #if RALLY
            // A previous version of the host only offers active roll call.
            if value.captain != true {
                guard value.roll?.active == true, now.date < value.rollExpiry else { return nil }
                return value
            }
        #endif
        guard now.date < value.tripEnd, start <= expires else { return nil }
        var state = value
        state.presented = now.date
        state.validUntil = expires.date
        return state.shortcut == nil ? nil : state
    }
}

extension PhoneSchedule {
    func followedState(_ plan: PhonePlan, now: Int64) -> GameActivity.Trip? {
        #if STRIDE
            var state = plan.follow(checked: at, now: now, expires: expires)
            state?.hasSkates = skates?.isEmpty == false
            state?.facts = facts(plan)
            return state
        #else
            var state = plan.follow(checked: at, now: now, expires: expires)
            // A Captain's card keeps only where the night began, to strike it if the rink moves.
            state?.facts = .init(rink: String(plan.place.prefix(64)))
            return state
        #endif
    }

    #if STRIDE
        private func facts(_ plan: PhonePlan) -> GameActivity.Facts {
            func words(_ text: String?) -> String? {
                let text = text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                return text.isEmpty ? nil : String(text.prefix(64))
            }
            var facts = GameActivity.Facts()
            facts.opponent = plan.kind == .practice ? nil : words(plan.opponent)
            facts.rink = words(plan.place)
            facts.jersey = words(plan.jersey)
            facts.room = words(plan.lockerRoomName)
            if plan.duties?.contains("Beer") == true { facts.beer = true }
            // One count only says something when there is one pair.
            if let skates, skates.count == 1, skates[0].count > 0 { facts.skates = skates[0].count }
            let later = plans.filter {
                $0.start > plan.start && $0.kind == .game && $0.confirmed && !$0.cancelled
                    && words($0.opponent) != nil
            }.min { $0.start < $1.start }
            if let later {
                facts.nextOpponent = words(later.opponent)
                facts.next = later.start.date
            }
            return facts
        }
    #endif

    /// The app may have slept through a server-side schedule change. Use the
    /// updated deadline, but only if the current card still grants this game.
    func currentTrip(key: String, now: Int64, live: GameActivity.Trip?) -> GameActivity.Trip? {
        guard now < expires, let plan = plans.first(where: { self.key($0.id) == key }),
            let allowed = plan.activity(checked: at)
        else { return nil }
        guard var live else { return followedState(plan, now: now) }
        guard live.game == allowed.game, live.captain == allowed.captain,
            now.date < live.visibleUntil, !live.isLegacyRoll
        else { return nil }
        live.presented = now.date
        return live
    }

    func tripRoute(key: String, shortcut: GameDay.Shortcut, now: Int64, live: GameActivity.Trip? = nil) -> URL? {
        guard let plan = plans.first(where: { self.key($0.id) == key }),
            let state = currentTrip(key: key, now: now, live: live), let action = state.shortcut
        else { return nil }
        let offered = action == shortcut || state.liveSigns.contains(shortcut)
        // An old roll card has no page but the game's.
        guard offered, shortcut != .game, shortcut != .directions, !state.isLegacyRoll else {
            return state.destination
        }
        #if RALLY
            guard state.captain == true else { return state.destination }
            return state.teamDestination(for: shortcut)
        #else
            let product = Product.current
            if shortcut == .skates { return product.skateLog(guild: guild) }
            var items: [URLQueryItem] = [
                .init(name: "kit", value: shortcut.rawValue), .init(name: "trip", value: plan.id),
            ]
            if let guild { items.append(.init(name: "guild", value: guild)) }
            return product.publicURL(product.calendar).appending(queryItems: items)
        #endif
    }

    #if STRIDE
        enum WidgetRink {
            case directions(PhonePlan)
            case open(URL)
        }

        /// Only open Maps when the button still represents the current game
        /// and stage. A rescheduled game may have a different next step.
        func widgetRink(key: String, details: Bool, now: Int64, live: GameActivity.Trip? = nil) -> WidgetRink? {
            guard now < expires,
                let plan = HockeyGame.choices(self, now: now).first(where: { self.key($0.id) == key }),
                let state = live == nil ? plan.activity(checked: at) : currentTrip(key: key, now: now, live: live)
            else { return nil }
            let game = GlanceGame(key: key, state: state, teamID: nil, team: nil)
            switch (details, WidgetBoard(game, at: now.date).action) {
            case (false, .directions):
                return .directions(plan)
            case (true, .rink):
                guard let url = tripRoute(key: key, shortcut: .rink, now: now, live: live) else { return nil }
                return .open(url)
            default:
                return .open(state.game)
            }
        }
    #endif

    func glance(at now: Int64, followedKey: String? = nil) -> GlanceCard {
        var games = [GlanceGame]()
        var teams = Set<String>()
        let choices = HockeyGame.choices(self, now: now).filter { $0.final != true }
        // Reserve a place for each team's first game and the games that can
        // roll over before expiry, then fill the remaining places in order.
        let required = choices.map { teams.insert($0.teamId ?? "").inserted || $0.start < expires }
        var remaining = 24 - required.filter { $0 }.count
        for (plan, keep) in zip(choices, required) {
            if !keep && remaining <= 0 { continue }
            guard let state = plan.activity(checked: at) else { continue }
            if !keep { remaining -= 1 }
            let rink = plan.place.trimmingCharacters(in: .whitespacesAndNewlines)
            let base = GlanceGame(
                key: key(plan.id), state: state, teamID: plan.teamId,
                team: plan.team.map { String($0.prefix(64)) },
                opponent: plan.kind == .game ? plan.opponent.map { String($0.prefix(64)) } : nil,
                rink: rink.isEmpty ? nil : String(rink.prefix(64))
            )
            #if STRIDE
                var game = base
                game.jersey = plan.jersey.map { String($0.prefix(64)) }
                game.duties = plan.duties?.count ?? 0
                // The kit may show a standard assignment, never a free-form note.
                let duties = ["Beer", "Pucks", "Water", "Snacks", "Laundry", "Scorekeeper"]
                game.dutyNames = plan.duties?.filter { duties.contains($0) }
            #else
                let game = base
            #endif
            games.append(game)
            if games.count == 24 { break }
        }
        var card = GlanceCard(expires: expires.date, games: games, subAvailableUntil: subAvailableUntil?.date)
        card.linkBase = Product.current.publicURL(Product.current.root)
        card.training = training?.filter { $0.valid(guild: guild) }.map { $0.board(in: self) }
        if let followedKey, let plan = plans.first(where: { key($0.id) == followedKey }),
            let state = followedState(plan, now: now)
        {
            card.followed = GlanceGame(key: followedKey, state: state, teamID: plan.teamId, team: nil)
        }
        return card
    }
}

@MainActor
enum GameGlances {
    private typealias Activity = ActivityKit.Activity<GameActivity>
    private static var expiry: Task<Void, Never>?

    static var available: Bool { ActivityAuthorizationInfo().areActivitiesEnabled }

    private static func stopObserving() {
        expiry?.cancel()
        expiry = nil
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: wakeID)
    }

    static func dismissed(key: String) {
        guard var card = GlanceStore.read(), card.followed?.key == key else { return }
        stopObserving()
        card.followed = nil
        GlanceStore.replace(with: card)
        WidgetCenter.shared.reloadAllTimelines()
    }

    /// Empties widgets and controls. A running Live Activity cannot be hidden without ending it.
    static func hide() {
        GlanceStore.replace(with: nil)
        WidgetCenter.shared.reloadAllTimelines()
        #if STRIDE
            if #available(iOS 18.0, *) { ControlCenter.shared.reloadControls(ofKind: "SubAvailability") }
        #endif
    }

    static func clear() {
        ActivityUpdates.stop()
        stopObserving()
        hide()
        let ids = Activity.activities.map(\.id)
        Task { for id in ids { await finish(id) } }
    }

    // Resolve IDs inside the nonisolated call. ActivityKit's references are
    // not Sendable and its async mutations run off the caller's actor.
    private nonisolated static func finish(_ id: String) async {
        await Activity.activities.first(where: { $0.id == id })?.end(nil, dismissalPolicy: .immediate)
    }

    private nonisolated static func update(_ id: String, state: GameActivity.Trip, expires: Date) async {
        await Activity.activities.first(where: { $0.id == id })?.update(
            ActivityContent(state: GameActivity.ContentState(local: state), staleDate: min(state.stale, expires)))
    }

    private static func start(key: String, state: GameActivity.Trip, expires: Date) throws -> Activity {
        let push = ActivityUpdates.pushType(for: state)
        do {
            return try request(key: key, state: state, expires: expires, push: push)
        } catch  where push != nil {
            // Local deadlines still work without an APNs registration.
            return try request(key: key, state: state, expires: expires, push: nil)
        }
    }

    private static func request(key: String, state: GameActivity.Trip, expires: Date, push: PushType?) throws
        -> Activity
    {
        let attributes = GameActivity(key: key, original: state)
        let content = ActivityContent(
            state: GameActivity.ContentState(local: state), staleDate: min(state.stale, expires))
        if #available(iOS 26.0, *), state.countdown > Date().addingTimeInterval(60) {
            var scheduled = state
            scheduled.presented = state.countdown
            let content = ActivityContent(
                state: GameActivity.ContentState(local: scheduled), staleDate: min(scheduled.stale, expires))
            return try Activity.request(
                attributes: attributes, content: content, pushType: push, style: .standard,
                alertConfiguration: AlertConfiguration(
                    title: state.captain == true ? "Check your team" : "Trip to the rink",
                    body: "\(state.title) at \(state.time(state.start))",
                    sound: .default),
                start: state.countdown)
        }
        guard state.start.timeIntervalSinceNow <= 8 * 3600 else { throw DeviceFailure.unavailable }
        return try Activity.request(attributes: attributes, content: content, pushType: push)
    }

    /// The system clock drives the intermediate stages. Only request a
    /// background wake to end the activity, with no per-stage notifications.
    private static func observe(_ activity: Activity, state: GameActivity.Trip, expires: Date) {
        expiry?.cancel()
        let id = activity.id
        ActivityUpdates.observe(activity)
        let boundary = min(state.stale, expires)
        scheduleWake(at: boundary)
        expiry = Task {
            do {
                try await Task.sleep(for: .seconds(max(0, boundary.timeIntervalSinceNow)))
                try Task.checkCancellation()
                await advance(id: id)
            } catch {}
        }
    }

    private static var wakeID: String { "\(Bundle.main.bundleIdentifier!).game" }

    static func register() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: wakeID, using: .main) { task in
            MainActor.assumeIsolated {
                let work = Task { @MainActor in
                    await advance()
                    task.setTaskCompleted(success: !Task.isCancelled)
                }
                task.expirationHandler = { work.cancel() }
            }
        }
    }

    private static func scheduleWake(at boundary: Date) {
        let request = BGAppRefreshTaskRequest(identifier: wakeID)
        request.earliestBeginDate = boundary
        try? BGTaskScheduler.shared.submit(request)
    }

    /// Only the already visible dates are required. Never fetch the
    /// private card, cookies or a team roster for a clock change.
    static func advance(id: String? = nil) async {
        guard let activity = Activity.activities.first(where: { id == nil || $0.id == id }) else {
            if id == nil {
                ActivityUpdates.stop()
                if let key = GlanceStore.read()?.followed?.key { dismissed(key: key) }
            }
            return
        }
        let now = Date()
        var state = activity.attributes.resolve(activity.content.state)
        let expires = state.validUntil ?? state.stale
        guard now < expires, now < state.tripEnd else {
            await finish(activity.id)
            return
        }
        if #available(iOS 26.0, *), activity.activityState == .pending {
            observe(activity, state: state, expires: expires)
            return
        }
        if (state.nextChange ?? state.tripEnd) <= now || activity.activityState == .stale {
            state.presented = now
            await update(activity.id, state: state, expires: expires)
            guard !Task.isCancelled, Activity.activities.contains(where: { $0.id == activity.id }) else {
                return
            }
        }
        observe(activity, state: state, expires: expires)
    }

    static func change(plan id: String, enabled: Bool, schedule: PhoneSchedule, now: Int64) async throws {
        let key = schedule.key(id)
        let existing = Activity.activities
        if !enabled {
            for item in existing where item.attributes.key == key {
                ActivityUpdates.stop()
                stopObserving()
                publish(schedule, now: now, followedKey: nil)
                await finish(item.id)
            }
            return
        }
        guard available else { throw DeviceFailure.denied }
        guard let state = schedule.followedState(try schedule.plan(id), now: now)
        else { throw DeviceFailure.unavailable }
        if existing.contains(where: { $0.attributes.key == key }) { return }

        // End the previous game only once the OS accepts its replacement.
        let added = try start(key: key, state: state, expires: schedule.expires.date)
        observe(added, state: added.attributes.resolve(added.content.state), expires: schedule.expires.date)
        publish(schedule, now: now, followedKey: key)
        for item in existing { await finish(item.id) }
    }

    static func liveTrip(key: String) -> GameActivity.Trip? {
        guard
            let item = Activity.activities.first(where: {
                $0.attributes.key == key && $0.activityState == .active
            })
        else { return nil }
        return item.attributes.resolve(item.content.state)
    }

    static func current(_ schedule: PhoneSchedule) -> String? {
        guard let key = Activity.activities.first?.attributes.key else { return nil }
        return schedule.plans.first { schedule.key($0.id) == key }?.id
    }

    private static func publish(_ schedule: PhoneSchedule, now: Int64, followedKey: String?) {
        GlanceStore.replace(with: schedule.glance(at: now, followedKey: followedKey))
        WidgetCenter.shared.reloadAllTimelines()
    }

    static func refresh(_ schedule: PhoneSchedule, now: Int64) async -> Bool {
        var complete = true
        publish(schedule, now: now, followedKey: Activity.activities.first?.attributes.key)
        #if STRIDE
            if #available(iOS 18.0, *) { ControlCenter.shared.reloadControls(ofKind: "SubAvailability") }
        #endif
        // Use OS activities as the source of truth. A user-dismissed countdown
        // does not reappear on a new app launch or a background refresh.
        stopObserving()
        let activities = Activity.activities
        if activities.isEmpty { ActivityUpdates.stop() }
        for activity in activities {
            let key = activity.attributes.key
            guard let plan = schedule.plans.first(where: { schedule.key($0.id) == key }),
                let state = schedule.followedState(plan, now: now),
                activity.attributes.resolve(activity.content.state).captain != true || state.captain == true
            else {
                ActivityUpdates.stop()
                await finish(activity.id)
                continue
            }
            let expires = schedule.expires.date
            var reschedule = false
            if #available(iOS 26.0, *), activity.activityState == .pending {
                reschedule = activity.attributes.resolve(activity.content.state).countdown != state.countdown
            }
            let replace =
                state.needsNewBaseline(since: activity.attributes.original)
                && UIApplication.shared.applicationState == .active
            if reschedule || replace {
                // ActivityKit can't change a pending start with an update.
                if let revised = try? start(key: key, state: state, expires: expires) {
                    observe(revised, state: revised.attributes.resolve(revised.content.state), expires: expires)
                } else {
                    // Do not leave an old start alert armed when iOS refuses a replacement.
                    complete = false
                }
                await finish(activity.id)
                continue
            }
            var refreshed = state
            // Only a push knows the result, so the phone's own plan keeps it.
            if refreshed.facts?.result == nil {
                refreshed.facts?.result = activity.attributes.resolve(activity.content.state).facts?.result
            }
            if #available(iOS 26.0, *), activity.activityState == .pending {
                refreshed.presented = state.countdown
            }
            await update(activity.id, state: refreshed, expires: expires)
            observe(activity, state: refreshed, expires: expires)
        }
        return complete
    }
}
