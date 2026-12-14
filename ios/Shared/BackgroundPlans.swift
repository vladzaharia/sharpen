import BackgroundTasks
import UIKit
import WebKit

struct PlanRefresh: Encodable, Sendable {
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
        let host = Product.current.host
        let root = host.split(separator: ".", maxSplits: 1).last.map(String.init)
        let candidates = cookies.filter { cookie in
            let domain = cookie.domain.lowercased()
            return cookie.name == "__Secure-sharpen_session"
                && (domain == host || domain == "." + host || domain == root || domain == root.map { "." + $0 })
                && endpoint.path.hasPrefix(cookie.path)
        }
        // Match the server's ambiguous-cookie refusal. Never copy unrelated web cookies.
        guard candidates.count == 1, let cookie = candidates.first, cookie.path == "/",
            cookie.isSecure, cookie.isHTTPOnly, cookie.expiresDate.map({ $0 > now }) != false,
            (1...4096).contains(cookie.value.utf8.count),
            cookie.value.range(of: #"^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$"#, options: .regularExpression) != nil
        else { throw DeviceFailure.unavailable }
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
        if http.statusCode == 401 || http.statusCode == 403 { throw DeviceFailure.denied }
        guard http.statusCode == 200, http.mimeType == "application/json", data.count <= 1_048_576
        else { throw DeviceFailure.failed }
        let snapshot = try JSONDecoder().decode(PhoneSchedule.self, from: data)
        guard snapshot.scope == scope, snapshot.guild == guild else { throw DeviceFailure.denied }
        try snapshot.validate()
        guard snapshot.at > read, snapshot.refresh != nil else { throw DeviceFailure.stale }
        return snapshot
    }
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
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
            let cookieStore = WKWebsiteDataStore.default().httpCookieStore
            let cookies: [HTTPCookie]
            if #available(iOS 27.0, *) {
                cookies = await cookieStore.cookies(for: PlanRefresh.url)
            } else {
                cookies = await cookieStore.allCookies()
            }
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
        } catch DeviceFailure.denied {
            // A new foreground session may have finished while the old request was in flight.
            if let current = store.card()?.schedule, refresh.matches(current),
                store.settings(current).background == true
            {
                DeviceBridge.shared.clear()
            }
            return false
        } catch {
            return false
        }
    }
}
