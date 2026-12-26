import Foundation
import HealthKit

/// Log timestamps use the same epoch milliseconds as the phone schedule.
/// No player, team, exercise title, load, notes or invented sensor readings.
struct HealthWorkout: Decodable, Sendable {
    enum Kind: String, Decodable {
        case hockey, strength

        var activity: HKWorkoutActivityType {
            self == .hockey ? .hockey : .functionalStrengthTraining
        }

        var name: String { self == .hockey ? "Ice hockey" : "Strength training" }
    }

    let kind: Kind
    let id: UUID
    let start: Int64
    let end: Int64
    let pauses: [[Int64]]

    var identifier: String { "sharpen.workout.\(id.uuidString.lowercased())" }

    func validate(now: Int64) throws {
        guard start >= 946_684_800_000, end > start, end <= now + 300_000,
            end - start <= 86_400_000, pauses.count <= 200
        else { throw DeviceFailure.failed }
        var last = start
        for pair in pauses {
            guard pair.count == 2, pair[0] > last, pair[1] > pair[0], pair[1] < end else {
                throw DeviceFailure.failed
            }
            last = pair[1]
        }
    }

    var events: [HKWorkoutEvent] {
        pauses.flatMap { pair in
            pair.enumerated().map { index, instant in
                HKWorkoutEvent(
                    type: index == 0 ? .pause : .resume,
                    dateInterval: DateInterval(start: instant.date, duration: 0), metadata: nil)
            }
        }
    }

    @MainActor
    func export(
        at now: Int64, to store: any WorkoutStore, current: () -> Bool,
        confirm: ([HealthQuestion.Fact]) async throws -> Void
    ) async throws {
        try validate(now: now)
        guard current() else { throw DeviceFailure.stale }
        let seconds = (end - start - pauses.reduce(0) { $0 + $1[1] - $1[0] }) / 1000
        let duration = Duration.seconds(seconds).formatted(.time(pattern: .minuteSecond))
        // The one form of a day, as in the notices.
        let day = DateFormatter()
        day.locale = Locale(identifier: "en_US_POSIX")
        let thisYear = Calendar.current.isDate(start.date, equalTo: now.date, toGranularity: .year)
        day.dateFormat = thisYear ? "EEE MMM d" : "EEE MMM d, yyyy"
        try await confirm([
            .init(name: kind.name, value: duration),
            .init(name: day.string(from: start.date), value: start.date.formatted(date: .omitted, time: .shortened)),
        ])
        guard current() else { throw DeviceFailure.stale }
        try await store.authorize()
        guard current() else { throw DeviceFailure.stale }
        try await store.write(self, current: current)
    }
}

@MainActor
protocol WorkoutStore {
    func authorize() async throws
    func write(_ workout: HealthWorkout, current: () -> Bool) async throws
}

@MainActor
struct AppleWorkouts: WorkoutStore {
    static var available: Bool { HKHealthStore.isHealthDataAvailable() }
    private let health = HKHealthStore()

    func authorize() async throws {
        let type = HKObjectType.workoutType()
        if health.authorizationStatus(for: type) == .notDetermined {
            try await health.requestAuthorization(toShare: [type], read: [])
        }
        guard health.authorizationStatus(for: type) == .sharingAuthorized else {
            throw DeviceFailure.denied
        }
    }

    func write(_ workout: HealthWorkout, current: () -> Bool) async throws {
        let configuration = HKWorkoutConfiguration()
        configuration.activityType = workout.kind.activity
        let builder = HKWorkoutBuilder(healthStore: health, configuration: configuration, device: nil)
        do {
            try await builder.beginCollection(at: workout.start.date)
            try await builder.addMetadata([
                HKMetadataKeySyncIdentifier: workout.identifier,
                HKMetadataKeySyncVersion: 1,
            ])
            if !workout.pauses.isEmpty {
                try await builder.addWorkoutEvents(workout.events)
            }
            try await builder.endCollection(at: workout.end.date)
            guard current() else { throw DeviceFailure.stale }
        } catch {
            builder.discardWorkout()
            throw error
        }
        _ = try await builder.finishWorkout()
    }
}
