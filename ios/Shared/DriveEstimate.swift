import CoreLocation
import MapKit
import UIKit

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

/// Created only for a tap on "Drive from here". Core Location grants foreground
/// permission. MapKit resolves its own source, so we never handle GPS coordinates.
@MainActor
final class DriveEstimator: NSObject, CLLocationManagerDelegate {
    private var authorization: CheckedContinuation<Void, Error>?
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
        return estimate
    }
}
