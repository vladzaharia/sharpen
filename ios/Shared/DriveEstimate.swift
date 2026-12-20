import UIKit

#if STRIDE
    import CoreLocation
    import MapKit

    struct DriveEstimate: Sendable {
        let minutes: Int
        let checked: Int64

        init(travel: TimeInterval, checked: Int64) throws {
            // Reject implausible or very long results instead of understating a drive.
            guard travel.isFinite, travel > 0, travel <= 6 * 3600 else { throw DeviceFailure.unavailable }
            self.minutes = Int(ceil(travel / 60))
            self.checked = checked
        }
    }
#endif

/// Reuse only the destination the player approved in MapKit. This process-local
/// selection never goes to the page, the widget, a file or the player's calendar.
@MainActor
final class RinkSelections {
    static let shared = RinkSelections()

    private struct Match: Equatable {
        let path: String
        let team: String?
        let place: String
        let start: Int64
        let end: Int64
        let zone: String

        init(_ plan: PhonePlan) {
            path = plan.path
            team = plan.teamId ?? plan.team
            place = plan.place
            start = plan.start
            end = plan.end
            zone = plan.zone
        }
    }

    #if STRIDE
        private var selected: [String: (match: Match, rink: MKMapItem)] = [:]

        func remember(_ rink: MKMapItem, for plan: PhonePlan, scope: String) {
            guard !rink.isCurrentLocation, plan.canOpen, !plan.place.isEmpty else { return }
            selected[PhoneSchedule.key(plan.id, scope: scope)] = (Match(plan), rink)
        }

        func reconcile(_ schedule: PhoneSchedule, now: Int64) {
            guard !selected.isEmpty else { return }
            var kept = Set<String>()
            for plan in schedule.plans where plan.canOpen && plan.end > now && schedule.expires > now {
                let key = schedule.key(plan.id)
                if selected[key]?.match == Match(plan) { kept.insert(key) }
            }
            selected = selected.filter { kept.contains($0.key) }
        }

        func clear() { selected.removeAll() }

        func rink(for plan: PhonePlan, scope: String) -> MKMapItem? {
            guard let saved = selected[PhoneSchedule.key(plan.id, scope: scope)], plan.canOpen,
                saved.match == Match(plan)
            else { return nil }
            return saved.rink
        }
    #endif

    func open(_ plan: PhonePlan, scope: String) async -> Bool {
        let device = Date().milliseconds
        guard let card = PhoneStore.current.card(at: device), card.schedule.scope == scope,
            let current = try? card.schedule.plan(plan.id), current.end > card.time(at: device),
            Match(plan) == Match(current), let url = current.directionsURL
        else { return false }
        #if STRIDE
            if let rink = rink(for: current, scope: scope) {
                return rink.openInMaps(launchOptions: [
                    MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDriving
                ])
            }
        #endif
        return await UIApplication.shared.open(url)
    }
}

#if STRIDE
    /// Created only for a tap on "Drive from here". Core Location grants foreground
    /// permission. MapKit resolves its own source, so we never handle GPS coordinates.
    @MainActor
    final class DriveEstimator: NSObject, CLLocationManagerDelegate {
        private var authorization: CheckedContinuation<Void, Error>?
        private(set) var approvedRink: MKMapItem?
        private var search: MKLocalSearch?
        private var directions: MKDirections?
        private var cancelled = false
        private lazy var manager = CLLocationManager()

        func cancel() {
            cancelled = true
            search?.cancel()
            directions?.cancel()
            authorization?.resume(throwing: DeviceFailure.cancelled)
            authorization = nil
        }

        private func check() throws {
            guard !cancelled, UIApplication.shared.applicationState != .background else {
                throw DeviceFailure.cancelled
            }
        }

        private func authorize() async throws {
            guard manager.authorizationStatus == .notDetermined else {
                guard allowed else { throw DeviceFailure.denied }
                return
            }
            try await withCheckedThrowingContinuation { continuation in
                authorization = continuation
                manager.delegate = self
                manager.requestWhenInUseAuthorization()
            }
        }

        private var allowed: Bool {
            manager.authorizationStatus == .authorizedWhenInUse || manager.authorizationStatus == .authorizedAlways
        }

        nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
            Task { @MainActor [weak self] in
                guard let self, let result = authorization, self.manager.authorizationStatus != .notDetermined
                else { return }
                authorization = nil
                if allowed { result.resume() } else { result.resume(throwing: DeviceFailure.denied) }
            }
        }

        private static func label(_ item: MKMapItem) -> String {
            let address: String?
            if #available(iOS 26.0, *) {
                address = item.address?.fullAddress
            } else {
                address = item.placemark.title
            }
            return [item.name, address].compactMap { $0 }.joined(separator: " · ")
        }

        func estimate(_ plan: PhonePlan, sheets: PlanSheets) async throws -> DriveEstimate {
            guard plan.canOpen, !plan.place.isEmpty else { throw DeviceFailure.unavailable }
            _ = try await sheets.ask("Drive from here to \(plan.place)?", ["Check with Apple Maps"])
            try check()
            try await authorize()
            try check()
            let lookup = MKLocalSearch.Request()
            lookup.naturalLanguageQuery = plan.place
            lookup.resultTypes = [.address, .pointOfInterest]
            let search = MKLocalSearch(request: lookup)
            self.search = search
            let response = try await search.start()
            try check()
            let venues = response.mapItems.filter { !Self.label($0).isEmpty }.prefix(4)
            guard !venues.isEmpty else { throw DeviceFailure.unavailable }
            let labels = venues.map { Self.label($0) }
            let selected = venues.count == 1 ? 0 : try await sheets.ask("Which rink?", labels)
            try check()

            let request = MKDirections.Request()
            request.source = .forCurrentLocation()
            request.destination = venues[selected]
            request.transportType = .automobile
            if let arrival = plan.arrive?.date, arrival > Date() { request.arrivalDate = arrival }
            let directions = MKDirections(request: request)
            self.directions = directions
            let eta = try await directions.calculateETA()
            try check()
            let estimate = try DriveEstimate(travel: eta.expectedTravelTime, checked: Date().milliseconds)
            let duration = estimate.minutes == 1 ? "1 minute" : "\(estimate.minutes) minutes"
            _ = try await sheets.ask("From here to \(labels[selected])", ["Use \(duration)"])
            try check()
            approvedRink = venues[selected]
            return estimate
        }
    }
#endif
