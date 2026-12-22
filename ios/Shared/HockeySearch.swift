import CoreSpotlight
import Foundation
import UniformTypeIdentifiers

struct SearchEntry: Sendable {
    let id: String
    let title: String
    let destination: URL

    static func entries(_ schedule: PhoneSchedule, now: Int64) -> [SearchEntry] {
        var unique = Set<String>()
        var entries: [SearchEntry] = []
        // No lineup, notes, assignments, contacts, player names or private calendar data.
        for plan in schedule.plans.sorted(by: { $0.start < $1.start }) where plan.canOpen && plan.end > now {
            let title = plan.place.trimmingCharacters(in: .whitespacesAndNewlines)
            let id = schedule.key("rink:\(title.lowercased())")
            guard !title.isEmpty, let url = plan.destination, unique.insert(id).inserted else { continue }
            entries.append(SearchEntry(id: id, title: title, destination: url))
        }
        for rule in schedule.rules ?? [] {
            let id = schedule.key("rule:\(rule.id)")
            guard let url = rule.destination(guild: schedule.guild), unique.insert(id).inserted else { continue }
            entries.append(SearchEntry(id: id, title: rule.title, destination: url))
        }
        return entries
    }
}

@MainActor
enum HockeySearch {
    static var available: Bool { CSSearchableIndex.isIndexingAvailable() }
    private static let index = CSSearchableIndex(name: "Hockey", protectionClass: .complete)
    private static var pending: Task<Void, Error>?

    static func clear() { _ = replace(with: nil, now: 0) }

    static func replace(with schedule: PhoneSchedule?, now: Int64) -> Task<Void, Error> {
        let previous = pending
        let task = Task { @MainActor in
            _ = try? await previous?.value
            try await index.deleteAllSearchableItems()
            guard let schedule, schedule.expires > now else { return }
            let expiry = Date(timeIntervalSinceNow: TimeInterval(schedule.expires - now) / 1000)
            let items = SearchEntry.entries(schedule, now: now).map { entry in
                let attributes = CSSearchableItemAttributeSet(contentType: .text)
                attributes.title = entry.title
                let item = CSSearchableItem(
                    uniqueIdentifier: entry.id, domainIdentifier: "Hockey", attributeSet: attributes)
                item.expirationDate = expiry
                return item
            }
            if !items.isEmpty { try await index.indexSearchableItems(items) }
        }
        pending = task
        return task
    }

    static func destination(_ activity: NSUserActivity) -> URL? {
        let store = PhoneStore.current
        guard activity.activityType == CSSearchableItemActionType,
            let id = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String,
            let card = store.shown(), store.settings(card.schedule).search == true
        else { return nil }
        return SearchEntry.entries(card.schedule, now: card.time(at: Date().milliseconds))
            .first(where: { $0.id == id })?.destination
    }
}
