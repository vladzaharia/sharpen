import EventKit
import UIKit
import WebKit

@MainActor
final class DeviceBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let shared = DeviceBridge()
    private let sheets = PlanSheets()
    private let store = PhoneStore.current
    private weak var web: WKWebView?
    private weak var owner: AppController?
    #if RALLY
        private weak var printout: BenchPreview?
    #endif
    private var queue: Task<Void, Never>?
    private var estimator: DriveEstimator?
    private var generation = 0

    func attach(to web: WKWebView, owner: AppController) {
        self.web = web
        self.owner = owner
        sheets.presenter = owner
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
        if request.action == "clear" {
            clear(signedOut: request.signedOut == true, revoked: request.revoked == true, scope: request.scope)
            replyHandler(try? DeviceReply(id: request.id).encoded(), nil)
            if request.signedOut == true { owner?.signedOut() }
            return
        }
        // Serialize overlapping page refreshes and explicit actions. A sign-out invalidates
        // queued work immediately, including the result of a pending permission sheet.
        let previous = queue
        let generation = generation
        queue = Task { @MainActor [weak self] in
            await previous?.value
            guard let self, generation == self.generation else {
                replyHandler(nil, "Expired")
                return
            }
            var reply = DeviceReply(id: request.id)
            do {
                reply = try await self.handle(request, generation: generation)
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

    func clear(signedOut: Bool = false, revoked: Bool = false, scope: String? = nil) {
        let current = store.activeScope
        let affected = scope ?? current
        store.disconnect(scope: affected, revoked: revoked, signedOut: signedOut)
        if !signedOut, let current, let affected, current != affected { return }
        generation += 1
        dismiss()
        #if RALLY
            printout?.refresh(nil)
        #endif
        BackgroundPlans.cancel()
        HockeySearch.clear()
        GameGlances.clear()
        store.clear()
        PlanNotifications.clear()
    }

    func dismiss() {
        estimator?.cancel()
        sheets.cancel()
    }

    func stopDrive() {
        if estimator != nil { dismiss() }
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
            return (try? await self.handle(request, generation: generation))?.ok == true
        }
        queue = Task { _ = await work.value }
        return await withTaskCancellationHandler {
            await work.value
        } onCancel: {
            work.cancel()
        }
    }

    private func handle(_ request: DeviceRequest, generation: Int) async throws -> DeviceReply {
        var result = DeviceReply(id: request.id)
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
                store.clear()
                PlanNotifications.clear()
                previous = nil
            }
            try store.save(incoming, at: deviceTime)
            #if RALLY
                printout?.refresh(incoming)
            #endif
            schedule = incoming
            now = incoming.at
        } else {
            guard let previous, request.scope == previous.schedule.scope else { throw DeviceFailure.stale }
            schedule = previous.schedule
            now = previous.time(at: deviceTime)
        }
        var settings = store.settings(schedule)
        settings.lastRead = max(settings.lastRead, schedule.at)
        switch request.action {
        case "sync":
            await GameGlances.refresh(schedule, now: now)
        case "follow":
            guard let enabled = request.enabled, let plan = request.plan else { throw DeviceFailure.failed }
            try await GameGlances.change(plan: plan, enabled: enabled, schedule: schedule, now: now)
        case "save":
            try await sheets.saveOnce(schedule.plan(request.plan))
            return result
        case "drive":
            let estimator = DriveEstimator()
            self.estimator = estimator
            defer { self.estimator = nil }
            let estimate = try await estimator.estimate(schedule.plan(request.plan), sheets: sheets)
            guard generation == self.generation, store.card()?.schedule.scope == schedule.scope else {
                throw DeviceFailure.stale
            }
            result.driveMinutes = estimate.minutes
            result.estimatedAt = estimate.checked
            return result
        case "directions":
            let plan = try schedule.plan(request.plan)
            guard let url = plan.directionsURL, await UIApplication.shared.open(url) else {
                throw DeviceFailure.unavailable
            }
            return result
        case "calendar":
            guard let enabled = request.enabled else { throw DeviceFailure.failed }
            if enabled {
                if settings.calendar?.active != true {
                    settings.calendar = try await sheets.destination(previous: settings.calendar)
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
                guard try await PlanNotifications.allowed(request: true) else { throw DeviceFailure.denied }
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
                    try await alarm.schedule(key: schedule.key(planID))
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
                settings.alarms = try await WakeAlarm.reconcile(alarms, schedule: schedule, now: now)
                guard self.generation == generation else { throw DeviceFailure.stale }
            }
            result.alarms = (settings.alarms ?? [:]).map {
                WakeTime(plan: $0.key, time: $0.value.time, reminder: $0.value.reminder)
            }
            .sorted { $0.time < $1.time }
        #endif
        // Save the random writer before putting its first marker in Calendar.
        try store.save(settings, for: schedule)
        var departures = Set<String>()
        if let calendar = settings.calendar, calendar.active {
            do {
                let update = try await HockeyCalendar.shared.refresh(schedule, destination: calendar)
                settings.calendar = update.destination
                departures = update.departures
                if update.failed { result.error = .failed }
            } catch let failure as DeviceFailure {
                settings.calendar?.active = false
                result.error = failure
            }
        }
        guard self.generation == generation else { throw DeviceFailure.stale }
        #if STRIDE
            if let list = settings.reminders, list.active {
                do {
                    let update = try await DutyReminders.refresh(schedule, list: list)
                    settings.reminders = update.list
                    if update.failed { result.error = .failed }
                } catch let failure as DeviceFailure {
                    settings.reminders?.active = false
                    result.error = failure
                }
                guard self.generation == generation else { throw DeviceFailure.stale }
            }
            result.reminders = settings.reminders?.active == true
        #endif
        if settings.alerts {
            if try await PlanNotifications.allowed() {
                let existing = await HockeyCalendar.shared.existingDepartures(
                    schedule, excluding: departures, now: now)
                guard self.generation == generation else { throw DeviceFailure.stale }
                departures.formUnion(existing)
                let dutyIDs = Set(
                    schedule.plans.filter { $0.canOpen && $0.duties?.isEmpty == false }
                        .map { schedule.key($0.id) })
                settings.duties = settings.duties.filter { dutyIDs.contains($0.key) }
                try await PlanNotifications.update(
                    schedule, previous: previous?.schedule, settings: settings, departures: departures, now: now)
                settings.remindedPairs = try await PlanNotifications.remind(
                    schedule, previously: settings.remindedPairs ?? [:])
            } else {
                settings.alerts = false
            }
        }
        guard self.generation == generation else {
            PlanNotifications.clear()
            throw DeviceFailure.stale
        }
        try store.save(settings, for: schedule)
        result.calendar = settings.calendar?.active == true
        result.alerts = settings.alerts
        if request.action == "search" || (request.action == "sync" && settings.search == true) {
            try await HockeySearch.replace(with: settings.search == true ? schedule : nil, now: now).value
        }
        result.search = settings.search == true
        result.background = settings.background == true
        result.following = GameGlances.current(schedule)
        if request.action == "sync", settings.background == true, PlanRefresh(schedule) != nil {
            try? BackgroundPlans.schedule()
        }
        result.ok = result.error == nil
        result.features = ["calendar", "alerts", "save", "directions", "drive"]
        if PlanRefresh(schedule) != nil { result.features?.append("background") }
        if GameGlances.available {
            result.features?.append("follow")
            #if STRIDE
                if #available(iOS 26.0, *) { result.features?.append("scheduleFollow") }
            #endif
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
