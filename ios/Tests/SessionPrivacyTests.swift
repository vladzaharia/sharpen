import Foundation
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
        let flow = try XCTUnwrap(Authentication(product: product, next: product.root, now: start))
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

    func testOptedInSampleRefreshPreservesItsIsolatedSessionAndChecksScope() throws {
        let endpoint = PlanRefresh.url
        let cookies = HTTPCookie.cookies(
            withResponseHeaderFields: [
                "Set-Cookie": "__Secure-sharpen_session=review.sample.session; Secure; HttpOnly; Path=/"
            ],
            for: endpoint)
        let now = PhoneFixture.now.date
        XCTAssertNotNil(SessionCookie.current(cookies, for: endpoint, at: now, allowReview: true))
        XCTAssertNil(SessionCookie.current(cookies, for: endpoint, at: now))
        XCTAssertNil(
            SessionCookie.current(cookies, for: URL(string: "https://other.invalid/")!, at: now, allowReview: true)
        )
        var schedule = PhoneFixture.schedule()
        schedule.guild = PhoneFixture.guild
        schedule.refresh = #"{"drive":30}"#
        let refresh = try XCTUnwrap(PlanRefresh(schedule))
        let request = try refresh.request(cookies: cookies, now: now)
        XCTAssertEqual(
            request.value(forHTTPHeaderField: "Cookie"), "__Secure-sharpen_session=review.sample.session")
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-Sharpen-Guild"), PhoneFixture.guild)
        let duplicate = cookies + cookies
        XCTAssertThrowsError(try refresh.request(cookies: duplicate, now: now))
        XCTAssertNil(SessionCookie.current(duplicate, for: endpoint, at: now, allowReview: true))
    }
}
