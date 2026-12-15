import CryptoKit
import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

final class AuthenticationTests: XCTestCase {
    private let product = Product.current

    private func entry(_ next: String, path: String = "/auth/discord") throws -> URL {
        var parts = URLComponents()
        parts.scheme = "https"
        parts.host = product.auth
        parts.path = path
        parts.queryItems = [.init(name: "next", value: next)]
        return try XCTUnwrap(parts.url)
    }

    private func fields(in url: URL) throws -> [String: String] {
        let parts = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false))
        let items = try XCTUnwrap(parts.queryItems)
        let values = Dictionary(items.map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
        XCTAssertEqual(items.count, values.count)
        return values
    }

    func testOnlyManualDiscordStartWithProductReturn() throws {
        let next = product.calendar + "?guild=100000000000000002&month=2026-12"
        let url = try entry(next)
        XCTAssertEqual(product.navigation(to: url, method: "GET", tapped: true), .signIn(next: next, via: "/auth/discord"))
        XCTAssertEqual(product.navigation(to: url, method: "GET", tapped: false), .reject)
        XCTAssertEqual(product.navigation(to: url, method: "POST", tapped: true), .reject)
        XCTAssertEqual(
            product.navigation(
                to: url.appending(queryItems: [.init(name: "next", value: next)]), method: "GET", tapped: true
            ), .reject)
        for invalid in [
            "/apps/sharpening", "/settings", "/apps/playerx", "//other.invalid",
            "/apps/gameday/%2e%2e", product.root + "/../discord",
            product.root + "?frame_id=234", product.root + "#private",
            product.root + String(repeating: "a", count: 300),
        ] {
            XCTAssertEqual(
                product.navigation(to: try entry(invalid), method: "GET", tapped: true), .reject, invalid)
        }
        XCTAssertEqual(product.destination("/go"), product.root)
        XCTAssertEqual(
            product.destination("/go?guild=100000000000000002"),
            product.root + "?guild=100000000000000002")
    }

    func testAnyTappedAuthStartOpensTheSheet() throws {
        for path in ["/auth/discord", "/auth/elsewhere"] {
            let url = try entry(product.root, path: path)
            XCTAssertEqual(product.navigation(to: url, method: "GET", tapped: true), .signIn(next: product.root, via: path))
            XCTAssertEqual(product.navigation(to: url, method: "GET", tapped: false), .reject)
        }
        let tap = { (url: URL) in self.product.navigation(to: url, method: "GET", tapped: true) }
        XCTAssertEqual(tap(try entry(product.root, path: "/auth/continue")), .page)
        for path in [
            "/auth/logout", "/auth/native/start", "/auth/native/exchange", "/auth/native/x", "/auth/finish",
            "/auth/finish/", "/auth/callback", "/auth/callback/discord",
        ] {
            XCTAssertEqual(tap(try entry(product.root, path: path)), .reject, path)
        }
        let base = try entry(product.root, path: "/auth/elsewhere")
        XCTAssertEqual(tap(base.appending(queryItems: [.init(name: "next", value: product.root)])), .reject)
        XCTAssertEqual(tap(base.appending(queryItems: [.init(name: "x", value: "1")])), .reject)
        XCTAssertEqual(tap(URL(string: base.absoluteString + "#")!), .reject)
        XCTAssertEqual(tap(URL(string: base.absoluteString + "#f")!), .reject)
        XCTAssertEqual(tap(try entry("//evil.example", path: "/auth/elsewhere")), .reject)
        XCTAssertEqual(tap(try entry(product.root, path: "/auth/native/exchange")), .reject)
    }

    func testStartCarriesVia() throws {
        let flow = try XCTUnwrap(Authentication(product: product, next: product.root, via: "/auth/discord"))
        XCTAssertEqual(try fields(in: flow.start)["via"], "/auth/discord")
    }

    func testExpiredLauncherSessionReturnsOnlyToThisProduct() throws {
        let scope = "guild=100000000000000002&sig=" + String(repeating: "a", count: 22)
        let selection = "/apps?from=app&" + scope
        XCTAssertEqual(
            product.navigation(to: try entry(selection), method: "GET", tapped: true),
            .signIn(next: product.root + "?" + scope, via: "/auth/discord"))
        XCTAssertEqual(product.destination("/apps?from=app"), product.root)
        XCTAssertNil(product.destination(selection + "&guild=wrong"))
        XCTAssertNil(product.destination(selection + "&frame_id=x"))
        XCTAssertNil(product.destination(selection + "&legacyInstall=1"))
        XCTAssertNil(product.destination(product.root + "?legacyInstall=1"))
        XCTAssertNil(product.destination("/apps/other"))
    }

    func testSystemBrowserChallengeAndBoundFormExchange() throws {
        let next = product.calendar + "?guild=100000000000000002&note=Blue%20Team%2B4"
        let flow = try XCTUnwrap(Authentication(product: product, next: next, via: "/auth/discord"))
        XCTAssertEqual(flow.start.secureHost, product.auth)
        XCTAssertEqual(flow.start.path, "/auth/native/start")
        let fields = try fields(in: flow.start)
        XCTAssertEqual(Set(fields.keys), ["app", "next", "state", "code_challenge", "via"])
        XCTAssertEqual(fields["next"], next)
        XCTAssertEqual(fields["app"], product.id)
        let state = try XCTUnwrap(fields["state"])
        let challenge = try XCTUnwrap(fields["code_challenge"])
        XCTAssertEqual(state.utf8.count, 43)
        XCTAssertEqual(challenge.utf8.count, 43)
        XCTAssertFalse(state.contains("="))
        XCTAssertFalse(challenge.contains("="))
        let other = try XCTUnwrap(Authentication(product: product, next: next, via: "/auth/discord"))
        let fresh = try self.fields(in: other.start)
        XCTAssertNotEqual(state, fresh["state"])
        XCTAssertNotEqual(challenge, fresh["code_challenge"])

        let code = String(repeating: "J", count: 43)
        let callback = product.publicURL(Authentication.callbackPath).appending(queryItems: [
            .init(name: "code", value: code), .init(name: "state", value: state),
        ])
        XCTAssertEqual(other.finish(callback), .failed)
        guard case .exchange(let request) = flow.finish(callback) else { return XCTFail("No exchange") }
        let url = try XCTUnwrap(request.url)
        XCTAssertEqual(url.secureHost, product.auth)
        XCTAssertEqual(url.path, "/auth/native/exchange")
        XCTAssertNil(url.query)
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/x-www-form-urlencoded")
        XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
        XCTAssertNil(request.value(forHTTPHeaderField: "Cookie"))
        let body = String(decoding: try XCTUnwrap(request.httpBody), as: UTF8.self)
        let sent = try self.fields(in: XCTUnwrap(URL(string: url.absoluteString + "?" + body)))
        let verifier = try XCTUnwrap(sent["code_verifier"])
        XCTAssertEqual(verifier.utf8.count, 43)
        XCTAssertFalse(flow.start.absoluteString.contains(verifier))
        let digest = Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString()
            .replacingOccurrences(of: "=", with: "")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "+", with: "-")
        XCTAssertEqual(digest, challenge)
        XCTAssertEqual(sent, ["app": product.id, "code": code, "state": state, "code_verifier": verifier])
        XCTAssertEqual(product.navigation(to: url, method: "POST", tapped: false, exchanging: true), .page)
        XCTAssertEqual(product.navigation(to: url, method: "POST", tapped: true), .reject)
        XCTAssertEqual(product.navigation(to: url, method: "GET", tapped: false, exchanging: true), .reject)
        XCTAssertEqual(product.navigation(to: callback, method: "GET", tapped: true), .reject)
    }

    func testRejectsSpoofedAndMalformedCallbacks() throws {
        let flow = try XCTUnwrap(Authentication(product: product, next: product.root, via: "/auth/discord"))
        let state = try XCTUnwrap(fields(in: flow.start)["state"])
        let code = String(repeating: "C", count: 43)
        let good = product.publicURL(Authentication.callbackPath).absoluteString
        for bad in [
            "\(good)?code=\(code)", "\(good)?state=\(state)", "\(good)?code=\(code)&state=bad",
            "\(good)?state=\(state)&code=short", "\(good)?state=\(state)&code=\(code)&state=\(state)",
            "\(good)?state=\(state)&code=\(code)&error=cancelled", "\(good)?state=\(state)&code=\(code)#fragment",
            "\(good)?state=\(state)&code=\(code)&code=\(code)", "\(good)?state=\(state)&error=failed",
            "\(good)?state=bad&error=cancelled", "\(good)/?state=\(state)&code=\(code)",
            "https://\(product.auth)/native/callback?state=\(state)&code=\(code)",
            "https://\(product.host):8443/native/callback?state=\(state)&code=\(code)",
            "http://\(product.host)/native/callback?state=\(state)&code=\(code)",
        ] {
            XCTAssertEqual(flow.finish(try XCTUnwrap(URL(string: bad))), .failed)
        }
        let cancelled = try XCTUnwrap(URL(string: "\(good)?state=\(state)&error=cancelled"))
        XCTAssertEqual(flow.finish(cancelled), .cancelled)
    }
}
