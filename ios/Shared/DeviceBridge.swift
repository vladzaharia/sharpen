import EventKit
import UIKit
import WebKit

@MainActor
final class DeviceBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let shared = DeviceBridge()
    private let sheets = PlanSheets()
    private let haptics = Haptics()
    private let store = PhoneStore.current
    private weak var web: WKWebView?
    private weak var owner: AppController?
    #if RALLY
        private weak var printout: BenchPreview?
    #endif
    private var queue: Task<Void, Never>?
    #if STRIDE
        private var estimator: DriveEstimator?
    #endif
    private var generation = 0
    private var document = 0

    func attach(to web: WKWebView, owner: AppController) {
        #if STRIDE
            WatchTraining.shared.activate()
        #endif
        self.web = web
        self.owner = owner
        sheets.presenter = owner
        haptics.prepare()
        web.configuration.userContentController.addScriptMessageHandler(
            self, contentWorld: .page, name: "sharpenDevice")
    }

    static func accepts(
        mainFrame: Bool, scheme: String, host: String, port: Int, document: URL?, current: URL?
    ) -> Bool {
        guard mainFrame, let document, let current else { return false }
        #if DEBUG && targetEnvironment(simulator)
            if SimulatorPreview.enabled {
                return scheme == "http" && host == "127.0.0.1" && port == SimulatorPreview.port
                    && SimulatorPreview.accepts(document) && SimulatorPreview.accepts(current)
            }
        #endif
        let product = Product.current
        return scheme == "https" && host == product.host && (port == 0 || port == 443)
            && product.accepts(document) && product.accepts(current)
    }

    func userContentController(
        _ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor (Any?, String?) -> Void
    ) {
        let frame = message.frameInfo
        let origin = frame.securityOrigin
        guard let web, message.webView === web,
            Self.accepts(
                mainFrame: frame.isMainFrame, scheme: origin.protocol, host: origin.host, port: origin.port,
                document: frame.request.url, current: web.url),
            let request = try? DeviceRequest.decode(message.body)
        else {
            replyHandler(nil, "Unavailable")
            return
        }
        receive(request, replyHandler: replyHandler)
    }

    /// What a request does. A page's message comes here only past the check of its frame and origin above.
    func receive(_ request: DeviceRequest, replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
        if let feel = request.kind {
            haptics.play(feel)
            replyHandler(try? DeviceReply(id: request.id).encoded(), nil)
            return
        }
        // The server confirmed somebody and the page removed the rest, with or without a plan.
        if request.action == "confirmed" {
            owner?.verifiedSession()
            replyHandler(try? DeviceReply(id: request.id).encoded(), nil)
            return
        }
        if request.action == "clear" {
            // The reply waits for the site's data, so it cannot take what the page writes next.
            let answer: @MainActor () -> Void = { replyHandler(try? DeviceReply(id: request.id).encoded(), nil) }
            let signedOut = request.signedOut == true
            clear(
                signedOut: signedOut, revoked: request.revoked == true, scope: request.scope,
                cleared: signedOut ? answer : nil)
            if signedOut {
                owner?.signedOut()
            } else if request.otherPerson == true {
                AppWebSession.clearSiteData(then: answer)
            } else {
                answer()
            }
            return
        }
        // Serialize overlapping page refreshes and explicit actions. A sign-out invalidates
        // queued work immediately, including the result of a pending permission sheet.
        let previous = queue
        let generation = generation
        let document = document
        queue = Task { @MainActor [weak self] in
            await previous?.value
            guard let self, generation == self.generation else {
                replyHandler(nil, "Expired")
                return
            }
            var reply = DeviceReply(id: request.id)
            do {
                reply = try await self.handle(request, generation: generation, document: document)
                if request.action == "sync", request.snapshot != nil, generation == self.generation {
                    self.owner?.verifiedSession()
                }
            } catch {
                reply.ok = false
                reply.error = error as? DeviceFailure ?? .failed
                if reply.error == .managed { reply.calendar = false }
            }
            replyHandler(try? reply.encoded(), nil)
        }
    }

    /// Calls back once the site's data is gone, where a sign-out removes it.
    func clear(
        signedOut: Bool = false, revoked: Bool = false, scope: String? = nil,
        cleared: (@MainActor () -> Void)? = nil
    ) {
        let current = store.activeScope
        let affected = scope ?? current
        store.disconnect(scope: affected, revoked: revoked, signedOut: signedOut)
        if signedOut { AppWebSession.clearSiteData(then: cleared ?? {}) }
        if !signedOut, let current, let affected, current != affected { return }
        generation += 1
        dismiss()
        #if STRIDE
            RinkSelections.shared.clear()
        #else
            printout?.refresh(nil)
        #endif
        BackgroundPlans.cancel()
        HockeySearch.clear()
        GameGlances.clear()
        #if STRIDE
            WatchTraining.shared.clear()
        #endif
        store.clear()
        PlanNotifications.clear()
    }

    #if STRIDE
        // The event carries no workout data. A fresh main-frame bridge request
        // must still present the active account, team and member.
        func watchChanged(workout: Bool = false) {
            guard let web, let url = web.url,
                Self.accepts(mainFrame: true, scheme: url.scheme ?? "", host: url.host ?? "",
                             port: url.port ?? 0, document: url, current: web.url)
            else { return }
            web.evaluateJavaScript(workout
                ? "window.dispatchEvent(new Event('sharpenworkout'))"
                : "window.dispatchEvent(new Event('sharpenwatchchange'))")
        }
    #endif

    func changedDocument() {
        document += 1
        haptics.prepare()
    }

    func dismiss() {
        changedDocument()
        #if STRIDE
            estimator?.cancel()
        #endif
        sheets.cancel()
    }

    #if STRIDE
        func stopDrive() {
            if estimator != nil { dismiss() }
        }
    #endif

    // A delivered packing action writes the same local preferences as a refresh.
    // Serialize it with the page and reject it if the session changed while waiting.
    func deliver(_ action: NotificationAction) async {
        let previous = queue
        let generation = generation
        let work = Task { @MainActor in
            await previous?.value
            guard self.generation == generation else { return }
            await action.deliver(in: self.store)
            if self.generation != generation { PlanNotifications.clear() }
        }
        queue = work
        await work.value
    }

    /// Shows nothing of the plan until it is read again, and deletes none of it.
    func pause() {
        try? store.pause()
        HockeySearch.clear()
        GameGlances.hide()
    }

    func complete(_ refresh: PlanRefresh, incoming: PhoneSchedule) async -> Bool {
        let previous = queue
        let generation = generation
        let work = Task { @MainActor in
            await previous?.value
            guard !Task.isCancelled, generation == self.generation, let current = self.store.card()?.schedule,
                refresh.matches(current), self.store.settings(current).background == true
            else { return false }
            let request = DeviceRequest(v: 1, id: "refresh", action: "sync", snapshot: incoming)
            return (try? await self.handle(request, generation: generation, document: self.document))?.ok == true
        }
        queue = Task { _ = await work.value }
        return await withTaskCancellationHandler {
            await work.value
        } onCancel: {
            work.cancel()
        }
    }

    static func alternateIcon(_ name: String, at now: Int64 = Date().milliseconds, bundle: Bundle = .main) throws -> String? {
        if name == "AppIcon" { return nil }
        if let release = LauncherUnlocks.dates[name], now < release { throw DeviceFailure.unsupported }
        for key in ["CFBundleIcons", "CFBundleIcons~ipad"] {
            let icons = bundle.object(forInfoDictionaryKey: key) as? [String: Any]
            if let alternates = icons?["CFBundleAlternateIcons"] as? [String: Any], alternates[name] != nil {
                return name
            }
        }
        throw DeviceFailure.unsupported
    }

    private func handle(_ request: DeviceRequest, generation: Int, document: Int) async throws -> DeviceReply {
        var result = DeviceReply(id: request.id)
        if request.action == "icon" {
            let app = UIApplication.shared
            guard app.supportsAlternateIcons else { throw DeviceFailure.unsupported }
            // A request without a name only checks support. The picker sends a name on Done.
            if let name = request.icon {
                let icon = try Self.alternateIcon(name)
                guard app.applicationState == .active else { throw DeviceFailure.cancelled }
                if icon != app.alternateIconName { try await app.setAlternateIconName(icon) }
            }
            return result
        }
        let deviceTime = Date().milliseconds
        var previous = store.card(at: deviceTime)
        let schedule: PhoneSchedule
        let now: Int64
        if request.action == "sync", let incoming = request.snapshot {
            if let prior = store.activeScope, prior != incoming.scope {
                store.disconnect(scope: prior, revoked: false, signedOut: false)
                BackgroundPlans.cancel()
                HockeySearch.clear()
                GameGlances.clear()
                #if STRIDE
                    RinkSelections.shared.clear()
                    WatchTraining.shared.clear()
                #endif
                store.clear()
                PlanNotifications.clear()
                previous = nil
            }
            try store.save(incoming, at: deviceTime)
            #if STRIDE
                if previous == nil { RinkSelections.shared.clear() }
                RinkSelections.shared.reconcile(incoming, now: incoming.at)
            #else
                printout?.refresh(incoming)
            #endif
            schedule = incoming
            now =
                previous?.schedule.at == incoming.at ? previous?.time(at: deviceTime) ?? incoming.at : incoming.at
        } else {
            guard let previous, request.scope == previous.schedule.scope else { throw DeviceFailure.stale }
            schedule = previous.schedule
            now = previous.time(at: deviceTime)
        }
        var settings = store.settings(schedule)
        settings.lastRead = max(settings.lastRead, schedule.at)
        switch request.action {
        case "sync":
            if !(await GameGlances.refresh(schedule, now: now)) { result.record(DeviceFailure.failed) }
            guard generation == self.generation else {
                GameGlances.clear()
                throw DeviceFailure.stale
            }
        #if STRIDE
            case "training":
                guard let payload = request.training else { throw DeviceFailure.failed }
                if let title = payload.offer?.title {
                    _ = try await sheets.ask(title, ["Send to Apple Watch"])
                    guard self.generation == generation && self.document == document
                        && self.store.card()?.schedule.scope == schedule.scope else { throw DeviceFailure.stale }
                }
                result.result = try WatchTraining.shared.sync(payload, schedule: schedule, now: now)
                return result
            case "workout":
                guard let workout = request.workout, AppleWorkouts.available else { throw DeviceFailure.unsupported }
                do {
                    try await workout.export(
                        at: now, to: AppleWorkouts(),
                        current: {
                            self.generation == generation && self.document == document
                                && self.store.card()?.schedule.scope == schedule.scope
                        },
                        confirm: { try await self.sheets.saveToHealth($0) })
                } catch DeviceFailure.denied {
                    // Cancel here ends quietly. Open Settings still answers that access is missing.
                    try await sheets.healthIsOff()
                    throw DeviceFailure.denied
                }
                return result
        #endif
        case "follow":
            guard let enabled = request.enabled, let plan = request.plan else { throw DeviceFailure.failed }
            try await GameGlances.change(plan: plan, enabled: enabled, schedule: schedule, now: now)
        case "save":
            try await sheets.saveOnce(schedule.plan(request.plan))
            return result
        #if STRIDE
            case "drive":
                let estimator = DriveEstimator()
                self.estimator = estimator
                defer { self.estimator = nil }
                let plan = try schedule.plan(request.plan)
                let estimate = try await estimator.estimate(plan, sheets: sheets)
                guard generation == self.generation, store.card()?.schedule.scope == schedule.scope else {
                    throw DeviceFailure.stale
                }
                if let rink = estimator.approvedRink {
                    RinkSelections.shared.remember(rink, for: plan, scope: schedule.scope)
                }
                result.driveMinutes = estimate.minutes
                result.estimatedAt = estimate.checked
                return result
        #endif
        case "directions":
            let plan = try schedule.plan(request.plan)
            guard await RinkSelections.shared.open(plan, scope: schedule.scope) else {
                throw DeviceFailure.unavailable
            }
            return result
        case "calendar":
            guard let enabled = request.enabled else { throw DeviceFailure.failed }
            if enabled {
                if settings.calendar?.active != true {
                    settings.calendar = try await sheets.destination(
                        previous: settings.calendar, schedule: schedule)
                }
            } else if let current = settings.calendar, current.active {
                let removal = try await sheets.ask(
                    "Keep future hockey events?", ["Keep events", "Remove events"], destructive: 1)
                if removal == 1 {
                    let update = try await HockeyCalendar.shared.refresh(
                        schedule, destination: current, removing: true)
                    guard !update.failed else { throw DeviceFailure.failed }
                    settings.calendar = update.destination
                }
                settings.calendar?.active = false
            }
        case "search":
            guard let enabled = request.enabled else { throw DeviceFailure.failed }
            if enabled && !HockeySearch.available { throw DeviceFailure.unavailable }
            settings.search = enabled
        case "background":
            guard let enabled = request.enabled else { throw DeviceFailure.failed }
            if enabled {
                guard PlanRefresh(schedule) != nil else { throw DeviceFailure.unavailable }
                try BackgroundPlans.schedule()
            } else {
                BackgroundPlans.cancel()
            }
            settings.background = enabled
        case "alerts":
            guard let enabled = request.enabled else { throw DeviceFailure.failed }
            if enabled {
                guard try await PlanNotifications.requestAccess() else { throw DeviceFailure.denied }
                if !settings.alerts { previous = nil }
            } else {
                await PlanNotifications.disable()
            }
            settings.alerts = enabled
        #if RALLY
            case "print":
                guard let presenter = sheets.presenter, presenter.presentedViewController == nil else {
                    throw DeviceFailure.unavailable
                }
                let preview = try BenchPreview(schedule.plan(request.plan), scope: schedule.scope)
                printout = preview
                presenter.present(UINavigationController(rootViewController: preview), animated: true)
                return result
        #else
            case "reminders":
                guard let enabled = request.enabled else { throw DeviceFailure.failed }
                if enabled {
                    settings.reminders = try await sheets.dutyList(previous: settings.reminders)
                } else if let list = settings.reminders, list.active {
                    let choice = try await sheets.ask(
                        "Keep unfinished duty reminders?", ["Keep reminders", "Remove reminders"], destructive: 1)
                    if choice == 1 {
                        let update = try await DutyReminders.refresh(schedule, list: list, removing: true)
                        guard !update.failed else { throw DeviceFailure.failed }
                        settings.reminders = update.list
                    }
                    settings.reminders?.active = false
                }
            case "wake":
                guard let planID = request.plan else { throw DeviceFailure.failed }
                var records = settings.alarms ?? [:]
                if request.enabled == false {
                    try records[planID]?.cancel()
                    records[planID] = nil
                } else {
                    guard let time = request.time else { throw DeviceFailure.failed }
                    let plan = try schedule.plan(planID)
                    var alarm = try WakeAlarm(plan: plan, time: time, now: now, id: UUID())
                    try await alarm.confirm(plan, sheets: sheets)
                    guard self.generation == generation, let current = store.card(),
                        current.schedule.scope == schedule.scope, current.time(at: Date().milliseconds) < time
                    else { throw DeviceFailure.stale }
                    try await alarm.schedule(key: schedule.key(planID), words: plan.whenAndWhere)
                    guard self.generation == generation else {
                        try? alarm.cancel()
                        throw DeviceFailure.stale
                    }
                    do {
                        try records[planID]?.cancel()
                    } catch {
                        try? alarm.cancel()
                        throw error
                    }
                    records[planID] = alarm
                }
                settings.alarms = records
            case "conflicts":
                guard let ranges = request.ranges, ranges.count <= 128,
                    ranges.allSatisfy({ $0.valid(for: schedule) })
                else { throw DeviceFailure.failed }
                if request.clearsConflicts {
                    settings.conflictCalendars = nil
                    try store.save(settings, for: schedule)
                    result.busy = []
                    return result
                }
                if request.enabled == true {
                    settings.conflictCalendars = try await sheets.conflictCalendars(
                        previous: settings.conflictCalendars ?? [])
                    guard self.generation == generation else { throw DeviceFailure.stale }
                    try store.save(settings, for: schedule)
                }
                guard let calendars = settings.conflictCalendars else { throw DeviceFailure.denied }
                result.busy = try await HockeyCalendar.shared.busy(ranges, in: calendars, schedule: schedule)
                guard self.generation == generation else { throw DeviceFailure.stale }
                return result
        #endif
        default:
            throw DeviceFailure.unsupported
        }

        guard self.generation == generation else { throw DeviceFailure.stale }
        #if STRIDE
            if request.action == "sync", let alarms = settings.alarms {
                do {
                    let checked = try await WakeAlarm.reconcile(alarms, schedule: schedule, now: now)
                    settings.alarms = checked.records
                    if let issue = checked.issue { result.record(issue) }
                } catch {
                    result.record(error)
                }
                guard self.generation == generation else {
                    for alarm in alarms.values { try? alarm.cancel() }
                    throw DeviceFailure.stale
                }
            }
        #endif
        // Save the random writer before putting its first marker in Calendar.
        do {
            try store.save(settings, for: schedule)
        } catch {
            #if STRIDE
                if request.action == "wake", let id = request.plan { try? settings.alarms?[id]?.cancel() }
            #endif
            guard request.action == "sync" else { throw error }
            result.record(error)
            return status(result, request: request, settings: store.settings(schedule), schedule: schedule)
        }
        var departures = Set<String>()
        if let calendar = settings.calendar, calendar.active {
            do {
                let update = try await HockeyCalendar.shared.refresh(schedule, destination: calendar)
                settings.calendar = update.destination
                departures = update.departures
                if update.failed { result.record(DeviceFailure.failed) }
            } catch {
                settings.calendar?.active = false
                result.record(error)
            }
        }
        guard self.generation == generation else { throw DeviceFailure.stale }
        #if STRIDE
            if let list = settings.reminders, list.active {
                do {
                    let update = try await DutyReminders.refresh(schedule, list: list)
                    settings.reminders = update.list
                    if update.failed { result.record(DeviceFailure.failed) }
                } catch {
                    settings.reminders?.active = false
                    result.record(error)
                }
                guard self.generation == generation else { throw DeviceFailure.stale }
            }
        #endif
        if settings.alerts {
            if await PlanNotifications.allowed() {
                #if STRIDE
                    let existing = await HockeyCalendar.shared.existingDepartures(
                        schedule, excluding: departures, now: now)
                    guard self.generation == generation else { throw DeviceFailure.stale }
                    departures.formUnion(existing)
                    schedule.migrateChecks(from: previous?.schedule, settings: &settings)
                    let dutyIDs = Set(
                        schedule.plans.filter { $0.canOpen && $0.duties?.isEmpty == false }
                            .map { schedule.key($0.id) })
                    if schedule.incomplete?.isEmpty != false {
                        settings.duties = settings.duties.filter { dutyIDs.contains($0.key) }
                    }
                #endif
                let update = await PlanNotifications.update(
                    schedule, previous: previous?.schedule, settings: settings, departures: departures, now: now)
                settings.remindedPairs = update.pairs
                settings.noticeRoutes = update.routes
                if update.failed { result.record(DeviceFailure.failed) }
            } else {
                settings.alerts = false
                await PlanNotifications.disable()
                result.record(DeviceFailure.denied)
            }
        }
        if !settings.alerts { settings.noticeRoutes = schedule.routes(for: [], settings: settings, now: now) }
        guard self.generation == generation else {
            PlanNotifications.clear()
            throw DeviceFailure.stale
        }
        do {
            try store.save(settings, for: schedule)
        } catch {
            result.record(error)
        }
        if request.action == "search" || (request.action == "sync" && settings.search == true) {
            do {
                try await HockeySearch.replace(with: settings.search == true ? schedule : nil, now: now).value
            } catch {
                result.record(error)
            }
            guard self.generation == generation else { throw DeviceFailure.stale }
        }
        if request.action == "sync", settings.background == true, PlanRefresh(schedule) != nil {
            do {
                try BackgroundPlans.schedule()
            } catch {
                result.record(error)
            }
        }
        return status(result, request: request, settings: settings, schedule: schedule)
    }

    private func status(
        _ reply: DeviceReply, request: DeviceRequest, settings: PhoneSettings, schedule: PhoneSchedule
    ) -> DeviceReply {
        var result = reply
        result.report(settings, for: request)
        result.following = GameGlances.current(schedule)
        result.features = ["calendar", "alerts", "save", "directions", "feel"]
        #if STRIDE
            result.features?.append("drive")
            if WatchTraining.shared.available { result.features?.append("training") }
            if AppleWorkouts.available { result.features?.append("workout") }
        #endif
        if PlanRefresh(schedule) != nil { result.features?.append("background") }
        if GameGlances.available {
            result.features?.append("follow")
            result.features?.append("gameDay")
            #if RALLY
                result.features?.append("teamFollow")
            #endif
            if #available(iOS 26.0, *) { result.features?.append("scheduleFollow") }
        }
        if HockeySearch.available { result.features?.append("search") }
        #if STRIDE
            result.features?.append(contentsOf: ["conflicts", "reminders", WakeAlarm.feature])
        #else
            result.features?.append("print")
        #endif
        return result
    }
}

extension PhonePlan {
    var directionsURL: URL? {
        guard !place.isEmpty else { return nil }
        var components = URLComponents()
        components.scheme = "https"
        components.host = "maps.apple.com"
        components.path = "/"
        components.queryItems = [
            URLQueryItem(name: "daddr", value: place), URLQueryItem(name: "dirflg", value: "d"),
        ]
        return components.url
    }
}
