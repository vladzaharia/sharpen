import Foundation
import WebKit
import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

final class SessionPrivacyTests: XCTestCase {
    func testCallbackMustBeCanonicalAndBelongToALiveAttempt() throws {
        let product = Product.current
        let start = ContinuousClock.now
        let flow = try XCTUnwrap(Authentication(product: product, next: product.root, via: "/auth/discord", now: start))
        let state = try XCTUnwrap(
            URLComponents(url: flow.start, resolvingAgainstBaseURL: false)?
                .queryItems?.first(where: { $0.name == "state" })?.value)
        let code = String(repeating: "A", count: 43)
        let host = product.host
        let path = Authentication.callbackPath
        let query = "state=\(state)&code=\(code)"
        let good = try XCTUnwrap(URL(string: "https://\(host)\(path)?\(query)"))
        guard case .exchange(let request) = flow.finish(good, now: start.advanced(by: .seconds(120))) else {
            return XCTFail("Expected a current exchange")
        }
        XCTAssertEqual(request.value(forHTTPHeaderField: "Cache-Control"), "no-store")
        XCTAssertEqual(flow.finish(good, now: start.advanced(by: .seconds(600))), .failed)
        for value in [
            "https://\(host):443\(path)?\(query)", "https://user@\(host)\(path)?\(query)",
            "https://\(host)\(path)?%73tate=\(state)&code=\(code)",
            "https://\(host)\(path)?state=\(state)&code=%41\(code.dropFirst())",
            "https://\(host)/native/%63allback?\(query)",
        ] {
            XCTAssertEqual(flow.finish(try XCTUnwrap(URL(string: value)), now: start), .failed)
        }
    }

    func testOnlyExactPostSignsOutOnAProductAccountOrLauncherPage() throws {
        let product = Product.current
        for host in [product.host, product.auth, product.launcher] {
            let logout = try XCTUnwrap(URL(string: "https://\(host)/auth/logout"))
            XCTAssertEqual(product.navigation(to: logout, method: "POST", tapped: false), .page)
            XCTAssertEqual(product.navigation(to: logout, method: "GET", tapped: true), .reject)
            let extra = logout.appending(queryItems: [.init(name: "next", value: "/")])
            XCTAssertEqual(product.navigation(to: extra, method: "POST", tapped: false), .reject)
        }
    }

    func testOnlyAConfirmedSignOutRequestsANewPrivateBrowserSession() throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let policy = SessionPrivacy(folder: folder)
        XCTAssertFalse(policy.preferPrivateSession)
        policy.signedOut()
        let reopened = SessionPrivacy(folder: folder)
        XCTAssertTrue(reopened.preferPrivateSession)
        reopened.signedIn()
        XCTAssertFalse(policy.preferPrivateSession)
    }

    func testAPausedPlanIsHiddenAndKeptUntilItsOwnExpiry() throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = PhoneStore(folder: folder)
        var schedule = PhoneFixture.schedule()
        try store.save(schedule, at: schedule.at)
        try store.pause()
        XCTAssertNil(store.shown(at: schedule.at))
        XCTAssertNotNil(store.card(at: schedule.at))
        try store.save(schedule, at: schedule.at)
        XCTAssertNil(store.shown(at: schedule.at))
        schedule.at += 1
        try store.save(schedule, at: schedule.at)
        XCTAssertNotNil(store.shown(at: schedule.at))
        try store.pause()
        XCTAssertNil(store.card(at: schedule.expires))
        XCTAssertNil(store.card(at: schedule.at))
    }

    func testTimeoutKeepsChoicesRevocationLimitsOneScopeAndSignOutResetsAll() throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = PhoneStore(folder: folder)
        let first = PhoneFixture.schedule()
        let second = PhoneFixture.schedule(scope: String(repeating: "d", count: 32))
        let writer = UUID()
        var settings = PhoneSettings()
        settings.search = true
        settings.background = true
        settings.alerts = true
        settings.conflictCalendars = ["selected"]
        settings.calendar = CalendarDestination(calendarID: "calendar", writer: writer, detailed: true)
        #if STRIDE
            settings.reminders = DutyList(listID: "list", writer: writer)
        #endif
        try store.save(settings, for: first)
        try store.save(settings, for: second)
        XCTAssertThrowsError(try store.save(first, at: first.expires))
        try store.save(first, at: first.at)
        XCTAssertNil(store.card(at: first.expires))
        XCTAssertEqual(store.activeScope, first.scope)
        store.disconnect(scope: first.scope, revoked: false, signedOut: false)
        XCTAssertEqual(store.settings(first).calendar?.active, true)
        XCTAssertTrue(store.settings(first).alerts)
        XCTAssertEqual(store.settings(first).background, true)

        try store.save(second, at: second.at)
        store.disconnect(scope: first.scope, revoked: true, signedOut: false)
        XCTAssertEqual(store.activeScope, second.scope)
        XCTAssertEqual(store.settings(first).calendar?.active, false)
        XCTAssertEqual(store.settings(second).calendar?.active, true)
        XCTAssertFalse(store.settings(first).alerts)

        store.disconnect(scope: second.scope, revoked: false, signedOut: true)
        store.clear()
        XCTAssertNil(store.activeScope)
        for card in [first, second] {
            let stopped = store.settings(card)
            XCTAssertEqual(stopped.calendar?.writer, writer)
            XCTAssertEqual(stopped.calendar?.active, false)
            XCTAssertFalse(stopped.alerts)
            XCTAssertEqual(stopped.search, false)
            XCTAssertEqual(stopped.background, false)
            XCTAssertNil(stopped.conflictCalendars)
            #if STRIDE
                XCTAssertEqual(stopped.reminders?.writer, writer)
                XCTAssertEqual(stopped.reminders?.active, false)
            #endif
        }
    }

    @MainActor
    func testColdSessionReadBeforeNavigationKeepsOnlyMatchingCandidates() async throws {
        let data = WKWebsiteDataStore.nonPersistent()
        let store = data.httpCookieStore
        let endpoint = PlanRefresh.url
        let initial = await SessionCookie.read(store, for: endpoint)
        XCTAssertTrue(initial.isEmpty)

        func add(_ field: String) async throws {
            let cookie = try XCTUnwrap(
                HTTPCookie.cookies(
                    withResponseHeaderFields: ["Set-Cookie": field + "; Secure; HttpOnly; Path=/"], for: endpoint
                ).first)
            await store.setCookie(cookie)
        }
        let name = "__Secure-sharpen.session_token"
        try await add("unrelated=value")
        try await add(name + "=sample." + String(repeating: "A", count: 43) + "=")
        let found = await SessionCookie.read(store, for: endpoint)
        XCTAssertEqual(found.map(\.name), [name])
        XCTAssertNotNil(SessionCookie.current(found, for: endpoint, at: PhoneFixture.now.date))
        let other = try XCTUnwrap(URL(string: "https://other.invalid/"))
        let foreign = await SessionCookie.read(store, for: other)
        XCTAssertTrue(foreign.isEmpty)

        try await add("sharpen_session=retired")
        let mixed = await SessionCookie.read(store, for: endpoint)
        XCTAssertEqual(Set(mixed.map(\.name)), [name, "sharpen_session"])
        XCTAssertNil(SessionCookie.current(mixed, for: endpoint, at: PhoneFixture.now.date))
    }

    func testSignedMigrationCookieUsesOnlyExactProductTransportAndRejectsAmbiguity() throws {
        var schedule = PhoneFixture.schedule()
        schedule.guild = PhoneFixture.guild
        schedule.refresh = "{}"
        let refresh = try XCTUnwrap(PlanRefresh(schedule))
        let endpoint = PlanRefresh.url
        let now = PhoneFixture.now.date
        let signedName = "__Secure-sharpen.session_token"
        func make(_ value: String, name: String = signedName, path: String = "/") throws -> HTTPCookie {
            try XCTUnwrap(
                HTTPCookie.cookies(
                    withResponseHeaderFields: ["Set-Cookie": "\(name)=\(value); Path=\(path); HttpOnly; Secure"],
                    for: endpoint
                ).first)
        }
        let bytes = (0..<32).map { UInt8($0.isMultiple(of: 2) ? 251 : 255) }
        let signature = Data(bytes).base64EncodedString()
        let escaped =
            signature
            .replacingOccurrences(of: "+", with: "%2B")
            .replacingOccurrences(of: "/", with: "%2F")
            .replacingOccurrences(of: "=", with: "%3D")
        XCTAssertTrue(["%2B", "%2F", "%3D"].allSatisfy { escaped.contains($0) })
        let old = try make("sample.token", name: "__Secure-sharpen_session")
        for form in [signature, escaped] {
            let value = "opaque-token_1.\(form)"
            let current = try make(value)
            let request = try refresh.request(cookies: [current], now: now)
            XCTAssertEqual(request.url, endpoint)
            XCTAssertEqual(request.value(forHTTPHeaderField: "Cookie"), "\(signedName)=\(value)")
            XCTAssertNil(SessionCookie.current([current], for: URL(string: "https://other.invalid/")!, at: now))
            XCTAssertThrowsError(try refresh.request(cookies: [old, current], now: now))
            XCTAssertThrowsError(try refresh.request(cookies: [current, current], now: now))
            XCTAssertThrowsError(try refresh.request(cookies: [make(value, path: "/api")], now: now))
        }
        for invalid in [
            "opaque.unpadded", "opaque.\(signature.dropLast())", ".\(signature)",
            "review.opaque.\(signature)", "opaque.extra.\(signature)", "opaque%2E\(escaped)",
            "opaque.\(escaped)%0A", "opaque.\(escaped.replacingOccurrences(of: "%2F", with: "%252F"))",
            "opaque.\(escaped.replacingOccurrences(of: "%2B", with: "%41"))",
        ] {
            let malformed = try make(invalid)
            XCTAssertThrowsError(try refresh.request(cookies: [malformed], now: now))
        }
    }

    func testRetiredCookiesNeverReviveAnOrdinaryOrReviewSession() throws {
        let endpoint = PlanRefresh.url
        var schedule = PhoneFixture.schedule()
        schedule.guild = "90000000000000000001"
        schedule.refresh = #"{"drive":30}"#
        let refresh = try XCTUnwrap(PlanRefresh(schedule))
        let now = PhoneFixture.now.date
        let signed = "__Secure-sharpen.session_token=sample." + String(repeating: "A", count: 43) + "="
        func cookie(_ field: String) throws -> HTTPCookie {
            try XCTUnwrap(
                HTTPCookie.cookies(
                    withResponseHeaderFields: ["Set-Cookie": field + "; Secure; HttpOnly; Path=/"], for: endpoint
                ).first)
        }
        let current = try cookie(signed)
        let request = try refresh.request(cookies: [current], now: now)
        XCTAssertEqual(request.value(forHTTPHeaderField: "Cookie"), signed)
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-Sharpen-Guild"), schedule.guild)
        for name in ["__Secure-sharpen_session", "sharpen_session"] {
            for value in ["sample.session", "review.sample.session"] {
                let old = try cookie(name + "=" + value)
                XCTAssertNil(SessionCookie.current([old], for: endpoint, at: now))
                XCTAssertThrowsError(try refresh.request(cookies: [old], now: now))
                XCTAssertThrowsError(try refresh.request(cookies: [current, old], now: now))
            }
        }
    }

    func testOnlyACookieThatWasThereAndIsGoneClears() {
        let privacy = SessionPrivacy(folder: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))
        defer { try? FileManager.default.removeItem(at: privacy.folder) }
        var clears = 0
        privacy.compare(cookie: false, readable: true) { clears += 1 }
        XCTAssertFalse(privacy.hadSession)
        XCTAssertEqual(clears, 0, "Never had one")
        privacy.compare(cookie: true, readable: true) { clears += 1 }
        privacy.compare(cookie: true, readable: true) { clears += 1 }
        XCTAssertTrue(privacy.hadSession)
        XCTAssertEqual(clears, 0, "Had one and has it")
        privacy.compare(cookie: false, readable: false) { clears += 1 }
        XCTAssertTrue(privacy.hadSession)
        XCTAssertEqual(clears, 0, "Protected data is not available")
        privacy.compare(cookie: false, readable: true) { clears += 1 }
        privacy.compare(cookie: false, readable: true) { clears += 1 }
        XCTAssertFalse(privacy.hadSession)
        XCTAssertEqual(clears, 1, "Had one, has none")
    }

    func testAStopDuringTheClearFindsTheChangeAgain() {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        SessionPrivacy(folder: folder).compare(cookie: true, readable: true) {}
        var clears = 0
        SessionPrivacy(folder: folder).compare(cookie: false, readable: true) {
            // What a start after an app ended here would read.
            XCTAssertTrue(SessionPrivacy(folder: folder).hadSession)
            SessionPrivacy(folder: folder).signedOut()
            XCTAssertTrue(SessionPrivacy(folder: folder).hadSession)
            clears += 1
        }
        XCTAssertEqual(clears, 1)
        XCTAssertFalse(SessionPrivacy(folder: folder).hadSession)
    }

    func testASessionCookieIsThereByItsNameUntilItExpires() throws {
        let host = Product.current.host
        let endpoint = Product.current.home
        func cookie(_ name: String, expires: Date) throws -> HTTPCookie {
            try XCTUnwrap(HTTPCookie(properties: [
                .name: name, .value: "sample", .domain: host, .path: "/", .secure: "TRUE", .expires: expires,
            ]))
        }
        let now = Date()
        let session = "__Secure-sharpen.session_token"
        let there = try cookie(session, expires: now.addingTimeInterval(60))
        XCTAssertTrue(SessionCookie.there([there], for: endpoint, at: now))
        XCTAssertFalse(SessionCookie.there([], for: endpoint, at: now))
        XCTAssertFalse(SessionCookie.there([there], for: endpoint, at: now.addingTimeInterval(120)))
        let retired = try cookie("sharpen_session", expires: now.addingTimeInterval(60))
        XCTAssertFalse(SessionCookie.there([retired], for: endpoint, at: now))
    }

    func testAStartThatCannotConnectIsTriedOnceAgain() {
        let offline = NSError(domain: NSURLErrorDomain, code: NSURLErrorNotConnectedToInternet)
        var retry = StartRetry()
        XCTAssertFalse(retry.take(NSError(domain: "WebKitErrorDomain", code: 1)))
        XCTAssertTrue(retry.take(offline))
        XCTAssertFalse(retry.take(offline))
        var started = StartRetry()
        started.finish()
        XCTAssertFalse(started.take(offline))
    }

    @MainActor
    func testSiteDataOfOurHostsGoesAndCookiesStay() {
        XCTAssertEqual(
            AppWebSession.siteData,
            [
                WKWebsiteDataTypeIndexedDBDatabases, WKWebsiteDataTypeFetchCache,
                WKWebsiteDataTypeServiceWorkerRegistrations, WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache,
            ])
        XCTAssertFalse(AppWebSession.siteData.contains(WKWebsiteDataTypeCookies))
        XCTAssertFalse(AppWebSession.siteData.contains(WKWebsiteDataTypeLocalStorage))
        XCTAssertTrue(AppWebSession.covers(record: "sharpen.here", host: "rally.sharpen.here"))
        XCTAssertFalse(AppWebSession.covers(record: "pen.here", host: "rally.sharpen.here"))
        XCTAssertFalse(AppWebSession.covers(record: "example.com", host: "rally.sharpen.here"))
    }

    /// Puts a store that answers when told to in WebKit's place, for one test.
    @MainActor
    private func held() -> HeldStore {
        let data = HeldStore()
        AppWebSession.siteStore = data
        addTeardownBlock { @MainActor in
            AppWebSession.siteStore = AppWebSession.store
            AppWebSession.settleClear()
        }
        return data
    }

    /// Puts a source of cookies that answers when told to in WebKit's place, for one test, and
    /// forgets what the test left about a session.
    @MainActor
    private func heldCookies() -> HeldCookies {
        let cookies = HeldCookies()
        SessionCookie.source = { _ in await cookies.read() }
        addTeardownBlock { @MainActor in
            try? FileManager.default.removeItem(at: SessionPrivacy.current.folder.appending(path: "session"))
            SessionPrivacy.current.signedIn()
            SessionCookie.source = SessionCookie.webKit
            cookies.answer([])
        }
        return cookies
    }

    @MainActor
    private func page(_ owner: AppController) throws -> WKWebView {
        try XCTUnwrap(owner.view.subviews.compactMap { $0 as? WKWebView }.first)
    }

    /// The cover's button for another try, while it shows.
    @MainActor
    private func offered(_ owner: AppController) -> UIButton? {
        var views: [UIView] = [owner.view]
        while let view = views.popLast() {
            if let button = view as? UIButton, button.configuration?.title == "Try again",
                sequence(first: view, next: { $0.superview }).allSatisfy({ !$0.isHidden })
            {
                return button
            }
            views += view.subviews
        }
        return nil
    }

    @MainActor
    func testNothingLoadsWhileTheCookiesAreNotKnown() throws {
        let data = held()
        AppWebSession.clearSiteData {}
        let cookies = heldCookies()
        let owner = try shown()
        // The owed clear needs no cookie.
        XCTAssertEqual(data.fetched.count, 2)
        try until("The cover never offered another try") { offered(owner) != nil }
        XCTAssertNil(try page(owner).url)
        let asked = cookies.asked
        offered(owner)?.sendActions(for: .touchUpInside)
        try until("Another try never read the cookies") { cookies.asked > asked }
        XCTAssertNil(try page(owner).url)
    }

    @MainActor
    func testALateAnswerWithTheSessionLoadsThePage() throws {
        SessionPrivacy.current.compare(cookie: true, readable: true) {}
        let data = held()
        let cookies = heldCookies()
        let owner = try shown()
        try until("The cover never offered another try") { offered(owner) != nil }
        XCTAssertNil(try page(owner).url)
        let session = try XCTUnwrap(
            HTTPCookie(properties: [
                .name: "__Secure-sharpen.session_token", .value: "sample", .domain: Product.current.host,
                .path: "/", .secure: "TRUE", .expires: Date().addingTimeInterval(600),
            ]))
        cookies.answer([session])
        let web = try page(owner)
        try until("The page never loaded") { web.url != nil }
        XCTAssertTrue(SessionPrivacy.current.hadSession)
        XCTAssertEqual(data.fetched, [])
    }

    @MainActor
    func testALateAnswerWithoutTheSessionClearsBeforeAnyPageLoads() throws {
        SessionPrivacy.current.compare(cookie: true, readable: true) {}
        let data = held()
        let cookies = heldCookies()
        let owner = try shown()
        let window = try XCTUnwrap(owner.view.window)
        let web = try page(owner)
        try until("The cover never offered another try") { offered(owner) != nil }
        XCTAssertEqual(data.fetched, [])
        // A missing cookie is read more than once before it counts.
        try until("The session never ended") {
            cookies.answer([])
            return !SessionPrivacy.current.hadSession
        }
        XCTAssertNil(web.url)
        XCTAssertFalse(data.fetched.isEmpty)
        let fresh = try XCTUnwrap(window.rootViewController as? AppController)
        XCTAssertFalse(fresh === owner)
        // The sign-in page is not for a test to load.
        fresh.loadViewIfNeeded()
        fresh.disconnect()
    }

    /// An app's page in a window. Its view loads here, which also gives it to the device bridge.
    @MainActor
    private func shown() throws -> AppController {
        let owner = AppController(start: try XCTUnwrap(URL(string: "about:blank")))
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = owner
        window.isHidden = false
        window.layoutIfNeeded()
        // A read that is answered after the test must not act in the next one.
        addTeardownBlock { @MainActor in
            owner.disconnect()
            window.isHidden = true
        }
        return owner
    }

    /// Puts the view on the app's own address. The address is there at once, so nothing waits for a load.
    @MainActor
    private func address(_ owner: AppController) throws {
        let web = try XCTUnwrap(owner.view.subviews.compactMap { $0 as? WKWebView }.first)
        web.loadHTMLString("<!doctype html>", baseURL: Product.current.home)
        XCTAssertEqual(web.url?.host(), Product.current.host)
    }

    /// What the bridge answers to a request the page's check has let through.
    @MainActor
    private func send(_ request: DeviceRequest, _ answered: @escaping @MainActor (Bool) -> Void) {
        DeviceBridge.shared.receive(request) { reply, _ in
            let fields = (reply as? String).flatMap {
                try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any]
            }
            answered(fields?["ok"] as? Bool == true)
        }
    }

    /// Another person's clear, from the page's request to its answer.
    @MainActor
    func testAnotherPersonsClearRemovesWhatOurPagesKept() throws {
        _ = try shown()
        let data = held()
        var request = DeviceRequest(v: 1, id: "clear-1", action: "clear")
        request.otherPerson = true
        var answer: Bool?
        send(request) { answer = $0 }
        XCTAssertNil(answer)
        XCTAssertTrue(AppWebSession.owesClear)
        XCTAssertEqual(data.fetched, [AppWebSession.siteData])
        data.list()
        XCTAssertNil(answer)
        XCTAssertTrue(AppWebSession.owesClear)
        XCTAssertEqual(data.removed, [AppWebSession.siteData])
        data.remove()
        XCTAssertEqual(answer, true)
        XCTAssertFalse(AppWebSession.owesClear)
    }

    @MainActor
    func testAnOwedClearEndsWithTheNextVerifiedSession() throws {
        let owner = try shown()
        _ = held()
        // A clear that failed or ran out of time leaves this behind.
        AppWebSession.clearSiteData {}
        XCTAssertTrue(AppWebSession.owesClear)
        try address(owner)
        owner.verifiedSession()
        XCTAssertFalse(AppWebSession.owesClear)
    }

    /// Rally with Teams off syncs no plan: this is how its owed clear ends.
    @MainActor
    func testAnOwedClearEndsWhenThePageSaysWhoIsConfirmed() throws {
        let owner = try shown()
        _ = held()
        AppWebSession.clearSiteData {}
        XCTAssertTrue(AppWebSession.owesClear)
        try address(owner)
        var answer: Bool?
        send(DeviceRequest(v: 1, id: "confirmed-1", action: "confirmed")) { answer = $0 }
        XCTAssertEqual(answer, true)
        XCTAssertFalse(AppWebSession.owesClear)
    }

    @MainActor
    func testAStartStopsWaitingForAClearThatDoesNotFinish() throws {
        let unfinished = Task<Void, Never> { try? await Task.sleep(for: .seconds(600)) }
        defer { unfinished.cancel() }
        var went = false
        Task {
            await AppWebSession.wait(for: unfinished)
            went = true
        }
        try until("The start never went on") { went }
    }

    @MainActor
    func testAClearIsOwedUntilItHasFinished() throws {
        let data = held()
        var done = false
        AppWebSession.clearSiteData { done = true }
        XCTAssertTrue(AppWebSession.owesClear)
        data.list()
        XCTAssertFalse(done)
        XCTAssertTrue(AppWebSession.owesClear)
        // The app starts again before the removal ends: the new page repeats the clear,
        // whether or not the cookies are known.
        _ = heldCookies()
        _ = try shown()
        try until("The start never repeated the clear") { data.fetched.count == 2 }
        XCTAssertTrue(AppWebSession.owesClear)
        data.list()
        XCTAssertTrue(AppWebSession.owesClear)
        data.remove(last: true)
        XCTAssertFalse(AppWebSession.owesClear)
        // The first one never ended.
        XCTAssertFalse(done)
    }
}

/// Keeps each completion until a test lets it go.
@MainActor
private final class HeldStore: SiteDataStore {
    private(set) var fetched: [Set<String>] = []
    private(set) var removed: [Set<String>] = []
    private var lists: [@MainActor @Sendable ([WKWebsiteDataRecord]) -> Void] = []
    private var removals: [@MainActor @Sendable () -> Void] = []

    func fetchDataRecords(
        ofTypes dataTypes: Set<String>,
        completionHandler: @escaping @MainActor @Sendable ([WKWebsiteDataRecord]) -> Void
    ) {
        fetched.append(dataTypes)
        lists.append(completionHandler)
    }

    func removeData(
        ofTypes dataTypes: Set<String>, for dataRecords: [WKWebsiteDataRecord],
        completionHandler: @escaping @MainActor @Sendable () -> Void
    ) {
        removed.append(dataTypes)
        removals.append(completionHandler)
    }

    /// Answers the newest listing, with nothing found.
    func list() { lists.popLast()?([]) }

    /// Ends the oldest removal, or the newest.
    func remove(last: Bool = false) {
        guard !removals.isEmpty else { return }
        (last ? removals.removeLast() : removals.removeFirst())()
    }
}

/// Keeps each read of the cookies until a test answers it.
@MainActor
private final class HeldCookies {
    private(set) var asked = 0
    private var reads: [CheckedContinuation<[HTTPCookie], Never>] = []

    func read() async -> [HTTPCookie] {
        await withCheckedContinuation {
            asked += 1
            reads.append($0)
        }
    }

    func answer(_ cookies: [HTTPCookie]) {
        let waiting = reads
        reads = []
        for read in waiting { read.resume(returning: cookies) }
    }
}
