import Foundation
import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

final class PlanRefreshTests: XCTestCase {
    private let token = "synthetic." + String(repeating: "A", count: 43) + "="

    private func cookie(_ path: String = "/", name: String = "__Secure-sharpen.session_token") throws -> HTTPCookie {
        let url = PlanRefresh.url
        let root = Product.current.host.split(separator: ".").dropFirst().joined(separator: ".")
        let header = "\(name)=\(token); Path=\(path); Domain=\(root); HttpOnly; Secure"
        return try XCTUnwrap(HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": header], for: url).first)
    }

    private var source: PhoneSchedule {
        var schedule = PhoneFixture.schedule()
        schedule.guild = PhoneFixture.guild
        schedule.refresh = #"{"minutes":45}"#
        return schedule
    }

    func testRefreshOnlyCopiesOneSecureRootCookieAndTheChosenFilters() throws {
        let plan = try XCTUnwrap(PlanRefresh(source))
        let session = try cookie()
        let unrelated = try cookie(name: "theme")
        let request = try plan.request(cookies: [unrelated, session], now: PhoneFixture.now.date)
        let endpoint = try XCTUnwrap(request.url)
        XCTAssertEqual(endpoint.secureHost, Product.current.host)
        #if STRIDE
            XCTAssertEqual(endpoint.path, "/api/player/device")
        #else
            XCTAssertEqual(endpoint.path, "/api/gameday/device")
        #endif
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Cookie"), "__Secure-sharpen.session_token=" + token)
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-Sharpen-Refresh"), "1")
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-Sharpen-Guild"), PhoneFixture.guild)
        XCTAssertFalse(request.httpShouldHandleCookies)
        let body = try JSONDecoder().decode([String: String].self, from: XCTUnwrap(request.httpBody))
        XCTAssertEqual(body, ["scope": PhoneFixture.scope, "refresh": try XCTUnwrap(source.refresh)])
        XCTAssertThrowsError(try plan.request(cookies: [unrelated], now: PhoneFixture.now.date))
        let narrower = try cookie("/api")
        XCTAssertThrowsError(try plan.request(cookies: [session, narrower], now: PhoneFixture.now.date))
        XCTAssertThrowsError(try plan.request(cookies: [narrower], now: PhoneFixture.now.date))
    }

    #if STRIDE
        func testOnlyCurrentDuePairsGetScopedSkateLinks() throws {
            var schedule = source
            let pair = PhoneSchedule.Skates(id: "goalie", name: "Goalie skates", count: 6, interval: 6,
                dueKey: String(repeating: "e", count: 32))
            var other = pair
            other.dueKey = nil
            schedule.skates = [pair]
            try schedule.validate()
            XCTAssertEqual(schedule.duePairs[schedule.key("pair:goalie")]?.id, pair.id)
            let url = Product.current.skateLog(guild: schedule.guild, pair: pair.id)
            XCTAssertTrue(Product.current.accepts(url))
            XCTAssertTrue(url.query?.contains("pair=goalie") == true)
            schedule.skates = [other]
            XCTAssertTrue(schedule.duePairs.isEmpty)
            schedule.skates = [pair, pair]
            XCTAssertThrowsError(try schedule.validate())
        }
    #endif

    func testStaleReadsChangedFiltersAndRevokedAccess() throws {
        let refresh = try XCTUnwrap(PlanRefresh(source))
        func parse(_ candidate: PhoneSchedule, status: Int = 200, url: URL = PlanRefresh.url) throws
            -> PhoneSchedule
        {
            let response = try XCTUnwrap(
                HTTPURLResponse(
                    url: url, statusCode: status, httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "application/json; charset=utf-8"]))
            return try refresh.parse(JSONEncoder().encode(candidate), response: response)
        }
        XCTAssertTrue(refresh.matches(source))
        XCTAssertThrowsError(try parse(source)) { XCTAssertEqual($0 as? DeviceFailure, .stale) }
        var newer = source
        newer.at += 1
        XCTAssertEqual(try parse(newer).at, newer.at)
        XCTAssertFalse(refresh.matches(newer))
        var changed = source
        changed.refresh = #"{"minutes":65}"#
        XCTAssertFalse(refresh.matches(changed))
        XCTAssertThrowsError(try parse(newer, url: Product.current.home))
        for status in [401, 403, 404] {
            XCTAssertThrowsError(try parse(newer, status: status)) {
                XCTAssertEqual($0 as? PlanRefresh.AccessLoss, status == 401 ? .expired : .revoked)
            }
        }
        XCTAssertThrowsError(try parse(newer, status: 503)) { XCTAssertEqual($0 as? DeviceFailure, .failed) }
        let different = PhoneFixture.schedule(scope: String(repeating: "d", count: 32))
        XCTAssertThrowsError(try parse(different)) { XCTAssertEqual($0 as? PlanRefresh.AccessLoss, .revoked) }
    }
}
