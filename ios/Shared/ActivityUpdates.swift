import ActivityKit
import CryptoKit
import UIKit
import WebKit

/// A short-lived address for exactly one user-followed game. No device
/// token, push-to-start service, location or notification permission needed.
struct TripRegistration: Encodable, Sendable {
    let scope: String
    let activity: String
    let plan: String
    let start: Int64
    let end: Int64
    let until: Int64
    let venue: String
    let token: String
    let teamView: Bool?

    init?(schedule: PhoneSchedule, key: String, activity: String, token: Data, now: Int64) {
        guard let plan = schedule.plans.first(where: { schedule.key($0.id) == key }),
            let state = schedule.followedState(plan, now: now), !state.isLegacyRoll,
            (16...256).contains(token.count)
        else { return nil }
        scope = schedule.scope
        teamView = state.captain == true ? true : nil
        self.activity = activity
        self.plan = plan.id
        start = plan.start / 1000
        end = plan.end / 1000
        until = Int64(state.visibleUntil.timeIntervalSince1970)
        venue = SHA256.hash(data: Data(plan.place.utf8)).map { String(format: "%02x", $0) }.joined()
        self.token = token.map { String(format: "%02x", $0) }.joined()
    }
}

@MainActor
enum ActivityUpdates {
    private typealias Live = Activity<GameActivity>
    private static var watched: String?
    private static var lifecycle: Task<Void, Never>?
    private static var tokens: Task<Void, Never>?
    private static var delivery: Task<Void, Never>?
    private static var version: String?
    private static var last: (id: String, refresh: PlanRefresh)?

    static func pushType(for state: GameActivity.Trip) -> PushType? {
        #if DEBUG || targetEnvironment(simulator)
            return nil
        #else
            return state.isLegacyRoll ? nil : .token
        #endif
    }

    static func observe(_ activity: Activity<GameActivity>) {
        let id = activity.id
        if watched == id {
            if let token = activity.pushToken { register(id: id, token: token) }
            return
        }
        stop()
        watched = id
        let key = activity.attributes.key
        lifecycle = Task {
            for await state in activity.activityStateUpdates {
                guard !Task.isCancelled, watched == id else { return }
                if state == .dismissed || state == .ended {
                    stop()
                    GameGlances.dismissed(key: key)
                    return
                }
            }
        }
        guard pushType(for: activity.attributes.original) != nil else { return }
        if let token = activity.pushToken { register(id: id, token: token) }
        tokens = Task {
            for await token in activity.pushTokenUpdates {
                guard !Task.isCancelled, watched == id else { return }
                register(id: id, token: token)
            }
        }
    }

    static func stop() {
        watched = nil
        lifecycle?.cancel()
        tokens?.cancel()
        delivery?.cancel()
        lifecycle = nil
        tokens = nil
        delivery = nil
        version = nil
        if let (id, refresh) = last {
            last = nil
            Task {
                let body = try? JSONEncoder().encode(["scope": refresh.scope, "activity": id])
                if let body { _ = await post(refresh, action: "stop", body: body) }
            }
        }
    }

    private static func register(id: String, token: Data) {
        let now = Date().milliseconds
        guard let activity = Live.activities.first(where: { $0.id == id }),
            let card = PhoneStore.current.card(at: now), let refresh = PlanRefresh(card.schedule),
            let registration = TripRegistration(
                schedule: card.schedule, key: activity.attributes.key, activity: id,
                token: token, now: card.time(at: now)),
            let body = try? JSONEncoder().encode(registration)
        else { return }
        let fingerprint =
            "\(registration.token)-\(registration.start)-\(registration.end)-\(registration.until)-\(registration.teamView == true)-\(registration.venue)"
        guard version != fingerprint else { return }
        version = fingerprint
        last = (id, refresh)
        delivery?.cancel()
        delivery = Task {
            for delay in [0, 15, 60] {
                if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
                guard !Task.isCancelled, watched == id,
                    PhoneStore.current.card()?.schedule.scope == registration.scope
                else { return }
                if await post(refresh, action: "follow", body: body) { return }
            }
            if !Task.isCancelled, watched == id { version = nil }
        }
    }

    /// Whether there is nothing left to send again.
    nonisolated static func delivered(_ status: Int, _ body: Data) -> Bool {
        if status == 403 || status == 404 { return PlanRefresh.code(body).map(PlanRefresh.lost.contains) == true }
        return status == 204 || (400...402).contains(status)
    }

    private static func post(_ refresh: PlanRefresh, action: String, body: Data) async -> Bool {
        do {
            let cookies = await SessionCookie.read(PlanRefresh.cookieStore, for: PlanRefresh.url)
            try Task.checkCancellation()
            var request = try refresh.request(cookies: cookies, now: Date())
            request.setValue(action, forHTTPHeaderField: "X-Sharpen-Activity")
            request.httpBody = body
            let config = URLSessionConfiguration.ephemeral
            config.urlCache = nil
            config.httpCookieStorage = nil
            config.urlCredentialStorage = nil
            config.timeoutIntervalForResource = 12
            let session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
            defer { session.invalidateAndCancel() }
            let (data, response) = try await session.data(for: request)
            guard let result = response as? HTTPURLResponse, result.url == PlanRefresh.url else { return false }
            return delivered(result.statusCode, data)
        } catch {
            return false
        }
    }
}
