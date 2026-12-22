import Foundation

struct PhoneSettings: Codable, Sendable {
    struct Duty: Codable, Sendable {
        let fingerprint: String
        let snooze: Int64?
    }

    var lastRead: Int64 = 0
    var calendar: CalendarDestination?
    var conflictCalendars: [String]?
    var alerts = false
    var noticeRoutes: [String: NoticeRoute]?
    var background: Bool?
    var search: Bool?
    var remindedPairs: [String: String]?
    var duties: [String: Duty] = [:]
    #if STRIDE
        var alarms: [String: WakeAlarm]?
        var reminders: DutyList?
    #endif
}

/// One expiring card per installed product. Separate preferences, keyed by the opaque
/// account + club digest, contain no player names, locations or downloaded schedule.
struct PhoneStore: Sendable {
    struct Card: Codable, Sendable {
        let schedule: PhoneSchedule
        let received: Int64

        func time(at deviceTime: Int64) -> Int64 {
            schedule.at + max(0, deviceTime - received)
        }

        func valid(at deviceTime: Int64) -> Bool {
            deviceTime >= received - 300_000 && deviceTime < schedule.expires
                && time(at: deviceTime) < schedule.expires
        }
    }

    static let current = PhoneStore(folder: URL.applicationSupportDirectory.appending(path: "GamePlans"))
    let folder: URL

    private var cardURL: URL { folder.appending(path: "latest.json") }
    private var scopeURL: URL { folder.appending(path: "active") }
    private var pausedURL: URL { folder.appending(path: "paused") }

    // Keep just the opaque scope after card expiry. A subsequent explicit sign-out
    // or revocation must still be able to stop automatic writes for the right club.
    var activeScope: String? {
        if let data = try? Data(contentsOf: scopeURL),
            let scope = try? JSONDecoder().decode(String.self, from: data)
        {
            return scope
        }
        return card()?.schedule.scope
    }

    func card(at now: Int64 = Date().milliseconds) -> Card? {
        guard let card = try? JSONDecoder().decode(Card.self, from: Data(contentsOf: cardURL)) else { return nil }
        guard card.valid(at: now) else {
            clear()
            return nil
        }
        return card
    }

    /// Hides the card until a newer read of the plan is saved. It still expires.
    func pause() throws { try write(true, to: pausedURL) }

    /// The card for anything that shows it.
    func shown(at now: Int64 = Date().milliseconds) -> Card? {
        FileManager.default.fileExists(atPath: pausedURL.path) ? nil : card(at: now)
    }

    func clear() {
        try? FileManager.default.removeItem(at: cardURL)
        try? FileManager.default.removeItem(at: pausedURL)
    }

    func save(_ schedule: PhoneSchedule, at now: Int64 = Date().milliseconds) throws {
        guard now < schedule.expires else { throw DeviceFailure.stale }
        let previous = card(at: now)
        let lastRead = settings(schedule).lastRead
        guard schedule.at > lastRead || (schedule.at == lastRead && previous?.schedule.scope == schedule.scope)
        else { throw DeviceFailure.stale }
        if let previous, previous.schedule.scope == schedule.scope, previous.schedule.at > schedule.at {
            throw DeviceFailure.stale
        }
        let sameRead = previous?.schedule.scope == schedule.scope && previous?.schedule.at == schedule.at
        // A repeated web message must not extend an offline card's validity.
        let current = Card(schedule: schedule, received: sameRead ? previous?.received ?? now : now)
        try write(current, to: cardURL)
        if !sameRead {
            try write(schedule.scope, to: scopeURL)
            try? FileManager.default.removeItem(at: pausedURL)
        }
    }

    private func settingsURL(scope: String) -> URL {
        folder.appending(path: "\(PhoneSchedule.key("settings", scope: scope)).json")
    }

    func settings(_ schedule: PhoneSchedule) -> PhoneSettings { settings(scope: schedule.scope) }

    func settings(scope: String, pruningAt time: Int64? = nil) -> PhoneSettings {
        let url = settingsURL(scope: scope)
        guard let data = try? Data(contentsOf: url),
            var settings = try? JSONDecoder().decode(PhoneSettings.self, from: data)
        else { return PhoneSettings() }
        if let time, let routes = settings.noticeRoutes, routes.values.contains(where: { $0.end <= time }) {
            settings.noticeRoutes = routes.filter { $0.value.end > time }
            try? write(settings, to: url)
        }
        return settings
    }

    func save(_ settings: PhoneSettings, for schedule: PhoneSchedule) throws {
        try save(settings, scope: schedule.scope)
    }

    func save(_ settings: PhoneSettings, scope: String) throws {
        try write(settings, to: settingsURL(scope: scope))
    }

    /// A timeout or guild switch ends current alarms while retaining choices.
    /// Confirmed access loss disables that scope. Explicit sign-out disables all
    /// scopes. Keep only opaque ownership links so reconnecting is idempotent.
    func disconnect(scope: String?, revoked: Bool, signedOut: Bool) {
        let urls: [URL]
        if signedOut {
            let files =
                (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
            urls = files.filter {
                $0.pathExtension == "json" && $0.deletingPathExtension().lastPathComponent.count == 32
            }
        } else if let scope {
            urls = [settingsURL(scope: scope)]
        } else {
            urls = []
        }
        for url in urls {
            guard let data = try? Data(contentsOf: url),
                var settings = try? JSONDecoder().decode(PhoneSettings.self, from: data)
            else { continue }
            #if STRIDE
                for alarm in (settings.alarms ?? [:]).values { try? alarm.cancel() }
                settings.alarms = nil
            #endif
            settings.noticeRoutes = nil
            if signedOut || revoked {
                settings.background = false
                settings.search = false
                settings.alerts = false
                settings.calendar?.active = false
                settings.conflictCalendars = nil
                settings.remindedPairs = nil
                settings.duties = [:]
                #if STRIDE
                    settings.reminders?.active = false
                #endif
            }
            do {
                try write(settings, to: url)
            } catch {
                // A failed save must not resume an old, withdrawn opt-in.
                if signedOut || revoked { try? FileManager.default.removeItem(at: url) }
            }
        }
        if signedOut || (revoked && activeScope == scope) { try? FileManager.default.removeItem(at: scopeURL) }
    }

    private func write(_ value: some Encodable, to url: URL) throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var directory = folder
        try directory.setResourceValues(values)
        try JSONEncoder().encode(value).write(to: url, options: [.atomic, .completeFileProtection])
    }
}
