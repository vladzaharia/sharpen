import BackgroundTasks
import UIKit
import WebKit

struct PlanRefresh: Encodable, Sendable {
    enum AccessLoss: Error { case expired, revoked, paused }

    /// The same list as `LOST` in web/refusals.ts, minus what a phone never receives.
    static let lost: Set = ["not-member", "rally-seat", "not-yours"]

    static func code(_ body: Data) -> String? {
        (try? JSONSerialization.jsonObject(with: body) as? [String: Any])?["code"] as? String
    }

    let scope: String
    let refresh: String
    private let guild: String
    private let read: Int64
    private enum CodingKeys: String, CodingKey { case scope, refresh }

    init?(_ schedule: PhoneSchedule) {
        guard let guild = schedule.guild, let refresh = schedule.refresh, !refresh.isEmpty else { return nil }
        self.scope = schedule.scope
        self.refresh = refresh
        self.guild = guild
        self.read = schedule.at
    }

    @MainActor
    static var cookieStore: WKHTTPCookieStore { AppWebSession.store.httpCookieStore }

    static var url: URL {
        #if STRIDE
            Product.current.publicURL("/api/player/device")
        #else
            Product.current.publicURL("/api/gameday/device")
        #endif
    }

    func matches(_ schedule: PhoneSchedule) -> Bool {
        schedule.scope == scope && schedule.guild == guild && schedule.refresh == refresh && schedule.at == read
    }

    func request(cookies: [HTTPCookie], now: Date) throws -> URLRequest {
        let endpoint = Self.url
        guard let cookie = SessionCookie.current(cookies, for: endpoint, at: now) else {
            throw DeviceFailure.unavailable
        }
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("1", forHTTPHeaderField: "X-Sharpen-Refresh")
        request.setValue(guild, forHTTPHeaderField: "X-Sharpen-Guild")
        request.setValue("\(cookie.name)=\(cookie.value)", forHTTPHeaderField: "Cookie")
        request.httpBody = try JSONEncoder().encode(self)
        return request
    }

    func parse(_ data: Data, response: URLResponse) throws -> PhoneSchedule {
        guard let http = response as? HTTPURLResponse, http.url == Self.url else { throw DeviceFailure.failed }
        if http.statusCode == 401 { throw AccessLoss.expired }
        if http.statusCode == 403 || http.statusCode == 404, let code = Self.code(data) {
            throw Self.lost.contains(code) ? AccessLoss.revoked : AccessLoss.paused
        }
        guard http.statusCode == 200, http.mimeType == "application/json", data.count <= 1_048_576
        else { throw DeviceFailure.failed }
        let snapshot = try JSONDecoder().decode(PhoneSchedule.self, from: data)
        guard snapshot.scope == scope, snapshot.guild == guild else { throw AccessLoss.revoked }
        try snapshot.validate()
        guard snapshot.at > read, snapshot.refresh != nil else { throw DeviceFailure.stale }
        return snapshot
    }
}

final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? {
        nil
    }
}

@MainActor
enum BackgroundPlans {
    private static var identifier: String { "\(Bundle.main.bundleIdentifier!).plans" }

    static func register() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: .main) { task in
            MainActor.assumeIsolated {
                let work = Task { @MainActor in
                    let success = await refresh()
                    task.setTaskCompleted(success: success)
                }
                task.expirationHandler = { work.cancel() }
            }
        }
    }

    static func schedule() throws {
        guard UIApplication.shared.backgroundRefreshStatus == .available else { throw DeviceFailure.denied }
        let request = BGAppRefreshTaskRequest(identifier: identifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 30 * 60)
        do {
            try BGTaskScheduler.shared.submit(request)
        } catch {
            throw DeviceFailure.unavailable
        }
    }

    static func cancel() { BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: identifier) }

    private static func refresh() async -> Bool {
        // Apple chooses the actual run time. Never weaken the card's lock-screen protection.
        guard UIApplication.shared.isProtectedDataAvailable else {
            try? schedule()
            return false
        }
        let store = PhoneStore.current
        guard let prior = store.card()?.schedule, store.settings(prior).background == true,
            let refresh = PlanRefresh(prior)
        else { return false }
        try? schedule()
        do {
            let cookieStore = PlanRefresh.cookieStore
            let cookies = await SessionCookie.read(cookieStore, for: PlanRefresh.url)
            let request = try refresh.request(cookies: cookies, now: Date())
            try Task.checkCancellation()
            let config = URLSessionConfiguration.ephemeral
            config.urlCache = nil
            config.httpCookieStorage = nil
            config.urlCredentialStorage = nil
            config.requestCachePolicy = .reloadIgnoringLocalCacheData
            config.timeoutIntervalForResource = 15
            let session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
            defer { session.invalidateAndCancel() }
            let (data, response) = try await session.data(for: request)
            try Task.checkCancellation()
            var incoming = try refresh.parse(data, response: response)
            incoming.skates = prior.skates
            return await DeviceBridge.shared.complete(refresh, incoming: incoming)
        } catch let reason as PlanRefresh.AccessLoss {
            // A new foreground session may have finished while the old request was in flight.
            if let current = store.card()?.schedule, refresh.matches(current),
                store.settings(current).background == true
            {
                if reason == .paused {
                    DeviceBridge.shared.pause()
                } else {
                    DeviceBridge.shared.clear(revoked: reason == .revoked, scope: prior.scope)
                }
            }
            return false
        } catch {
            return false
        }
    }
}
