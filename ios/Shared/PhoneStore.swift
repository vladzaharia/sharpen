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
            deviceTime >= received - 300_000 && time(at: deviceTime) < schedule.expires
        }
    }

    static let current = PhoneStore(folder: URL.applicationSupportDirectory.appending(path: "GamePlans"))
    let folder: URL

    private var cardURL: URL { folder.appending(path: "latest.json") }

    func card(at now: Int64 = Date().milliseconds) -> Card? {
        guard let card = try? JSONDecoder().decode(Card.self, from: Data(contentsOf: cardURL)) else { return nil }
        guard card.valid(at: now) else {
            clear()
            return nil
        }
        return card
    }

    func clear() {
        try? FileManager.default.removeItem(at: cardURL)
    }

    func save(_ schedule: PhoneSchedule, at now: Int64 = Date().milliseconds) throws {
        let previous = card(at: now)
        let lastRead = settings(schedule).lastRead
        guard schedule.at > lastRead || (schedule.at == lastRead && previous?.schedule.scope == schedule.scope)
        else { throw DeviceFailure.stale }
        if let previous, previous.schedule.scope == schedule.scope, previous.schedule.at > schedule.at {
            throw DeviceFailure.stale
        }
        let sameRead = previous?.schedule.scope == schedule.scope && previous?.schedule.at == schedule.at
        // A repeated web message must not extend an offline card's validity.
        try write(Card(schedule: schedule, received: sameRead ? previous?.received ?? now : now), to: cardURL)
    }

    private func settingsURL(_ schedule: PhoneSchedule) -> URL {
        folder.appending(path: "\(schedule.key("settings")).json")
    }

    func settings(_ schedule: PhoneSchedule) -> PhoneSettings {
        let url = settingsURL(schedule)
        guard let data = try? Data(contentsOf: url) else { return PhoneSettings() }
        return (try? JSONDecoder().decode(PhoneSettings.self, from: data)) ?? PhoneSettings()
    }

    func save(_ settings: PhoneSettings, for schedule: PhoneSchedule) throws {
        try write(settings, to: settingsURL(schedule))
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
