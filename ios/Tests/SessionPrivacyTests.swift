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
        XCTAssertFalse(AppWebSession.siteData.contains(WKWebsiteDataTypeCookies))
        XCTAssertFalse(AppWebSession.siteData.contains(WKWebsiteDataTypeLocalStorage))
        XCTAssertTrue(AppWebSession.covers(record: "sharpen.here", host: "rally.sharpen.here"))
        XCTAssertFalse(AppWebSession.covers(record: "pen.here", host: "rally.sharpen.here"))
        XCTAssertFalse(AppWebSession.covers(record: "example.com", host: "rally.sharpen.here"))
    }

    /// Waits until an empty page stands on the app's own address. A simulator that is too slow for
    /// that fails here, and not as a fault in the clearing.
    @MainActor
    private func open(_ web: WKWebView) async throws {
        web.loadHTMLString("<!doctype html>", baseURL: Product.current.home)
        func stands() -> Bool { !web.isLoading && web.url?.host() == Product.current.host }
        for _ in 0..<600 where !stands() { try await Task.sleep(for: .milliseconds(50)) }
        guard stands() else { throw PageNeverLoaded() }
    }
    private struct PageNeverLoaded: Error {}

    /// Another person's clear, from the page's message to the empty phone.
    @MainActor
    func testAnotherPersonsClearRemovesWhatOurPagesKept() throws {
        let owner = AppController(start: try XCTUnwrap(URL(string: "about:blank")))
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = owner
        window.isHidden = false
        defer { window.isHidden = true }
        let web = try XCTUnwrap(owner.view.subviews.compactMap { $0 as? WKWebView }.first)
        web.loadHTMLString("<!doctype html>", baseURL: Product.current.home)
        try until("The page never loaded") { !web.isLoading && web.url?.host() == Product.current.host }
        let cookies = AppWebSession.store.httpCookieStore
        let cookie = try XCTUnwrap(
            HTTPCookie(properties: [
                .name: "kept", .value: "1", .domain: Product.current.host, .path: "/",
                .expires: Date(timeIntervalSinceNow: 600),
            ]))
        cookies.setCookie(cookie)
        XCTAssertTrue(
            try answer(
                web,
                """
                await new Promise((done, failed) => {
                  const open = indexedDB.open("probe");
                  open.onupgradeneeded = () => open.result.createObjectStore("s").put("x", 1);
                  open.onsuccess = () => { open.result.close(); done(); };
                  open.onerror = failed;
                });
                await (await caches.open("probe")).put("/probe", new Response("x"));
                localStorage.setItem("probe", "setting");
                return true;
                """))
        let kept: Set<String> = [WKWebsiteDataTypeIndexedDBDatabases, WKWebsiteDataTypeFetchCache]
        try until("The phone never kept what the page stored") { try ours().isSuperset(of: kept) }

        XCTAssertTrue(
            try answer(
                web,
                """
                const reply = await window.webkit.messageHandlers.sharpenDevice.postMessage(
                  JSON.stringify({ v: 1, id: "clear-1", action: "clear", otherPerson: true }));
                return JSON.parse(reply).ok;
                """))
        // The reply waits for the removal, so nothing is owed or left by now.
        XCTAssertFalse(AppWebSession.owesClear)
        XCTAssertEqual(try ours().intersection(kept), [])
        XCTAssertTrue(try answer(web, "return localStorage.getItem('probe') === 'setting';"))
        var left: [HTTPCookie]?
        cookies.getAllCookies { left = $0 }
        try until("The cookies were never read") { left != nil }
        XCTAssertEqual(left?.contains { $0.name == "kept" }, true)
        XCTAssertTrue(window.rootViewController === owner)
        XCTAssertTrue(try answer(web, "localStorage.clear(); return true;"))
        cookies.delete(cookie)
    }

    /// The kinds of data the phone keeps for our own hosts.
    @MainActor
    private func ours() throws -> Set<String> {
        var records: [WKWebsiteDataRecord]?
        AppWebSession.store.fetchDataRecords(ofTypes: AppWebSession.siteData) { records = $0 }
        try until("The data was never listed") { records != nil }
        return (records ?? []).filter { AppWebSession.covers(record: $0.displayName, host: Product.current.host) }
            .reduce(into: []) { $0.formUnion($1.dataTypes) }
    }

    /// Whether a script in the page returned true.
    @MainActor
    private func answer(_ web: WKWebView, _ script: String) throws -> Bool {
        var value: Result<Any, any Error>?
        web.callAsyncJavaScript(script, in: nil, in: .page) { value = $0 }
        try until("The page never answered") { value != nil }
        return try value?.get() as? Bool ?? false
    }

    /// Runs the main loop until something holds, for at most 30 seconds. It awaits nothing: on a busy
    /// machine Swift's shared threads can be held up for a minute, and an awaited wait stands still
    /// with them, past its own limit.
    @MainActor
    private func until(_ failure: String, _ holds: () throws -> Bool) throws {
        let end = Date(timeIntervalSinceNow: 30)
        while try !holds() {
            guard Date() < end else { throw NeverHeld(failure: failure) }
            RunLoop.main.run(mode: .default, before: Date(timeIntervalSinceNow: 0.02))
        }
    }
    private struct NeverHeld: Error { let failure: String }

    @MainActor
    func testAnOwedClearEndsWithTheNextVerifiedSession() async throws {
        let blank = try XCTUnwrap(URL(string: "about:blank"))
        let owner = AppController(start: blank)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = owner
        window.isHidden = false
        defer { window.isHidden = true }
        let web = try XCTUnwrap(owner.view.subviews.compactMap { $0 as? WKWebView }.first)
        try await open(web)
        // A clear that failed or ran out of time leaves this behind.
        UserDefaults.standard.set(true, forKey: "site-data-owed")
        _ = try await web.callAsyncJavaScript(
            """
            await new Promise((done, failed) => {
              const open = indexedDB.open("queued");
              open.onsuccess = () => { open.result.close(); done(); };
              open.onerror = failed;
            });
            """, contentWorld: .page)
        owner.verifiedSession()
        window.rootViewController = AppController(start: blank)
        window.layoutIfNeeded()
        for _ in 0..<200 where AppWebSession.owesClear { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertFalse(AppWebSession.owesClear)
        let kept = try await web.callAsyncJavaScript(
            "return (await indexedDB.databases()).some((db) => db.name === 'queued');", contentWorld: .page)
        XCTAssertEqual(kept as? Bool, true)
        await AppWebSession.clearSiteData().value
    }

    /// Rally with Teams off syncs no plan: this is how its owed clear ends.
    @MainActor
    func testAnOwedClearEndsWhenThePageSaysWhoIsConfirmed() async throws {
        let blank = try XCTUnwrap(URL(string: "about:blank"))
        let owner = AppController(start: blank)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = owner
        window.isHidden = false
        defer { window.isHidden = true }
        let web = try XCTUnwrap(owner.view.subviews.compactMap { $0 as? WKWebView }.first)
        try await open(web)
        UserDefaults.standard.set(true, forKey: "site-data-owed")
        let ok = try await web.callAsyncJavaScript(
            """
            const reply = await window.webkit.messageHandlers.sharpenDevice.postMessage(
              JSON.stringify({ v: 1, id: "confirmed-1", action: "confirmed" }));
            return JSON.parse(reply).ok;
            """, contentWorld: .page)
        XCTAssertEqual(ok as? Bool, true)
        XCTAssertFalse(AppWebSession.owesClear)
        await AppWebSession.clearSiteData().value
    }

    @MainActor
    func testAStartStopsWaitingForAClearThatDoesNotFinish() async {
        let unfinished = Task<Void, Never> { try? await Task.sleep(for: .seconds(600)) }
        defer { unfinished.cancel() }
        let went = expectation(description: "the start goes on")
        Task {
            await AppWebSession.wait(for: unfinished)
            went.fulfill()
        }
        await fulfillment(of: [went], timeout: 30)
    }

    @MainActor
    func testAClearIsOwedUntilItHasFinished() async {
        let removal = AppWebSession.clearSiteData()
        XCTAssertTrue(AppWebSession.owesClear)
        await removal.value
        XCTAssertFalse(AppWebSession.owesClear)
    }
}
