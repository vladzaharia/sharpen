import CryptoKit
import WebKit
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

    #if targetEnvironment(simulator)
        @MainActor
        func testSimulatorSignInUsesAPersistentProfileForJustThisProduct() throws {
            let store = AppWebSession.store
            let identifier = try XCTUnwrap(store.identifier)
            XCTAssertTrue(store.isPersistent)
            XCTAssertTrue(PlanRefresh.cookieStore === store.httpCookieStore)
            XCTAssertEqual(identifier, AppWebSession.profile(for: product.id))
            let other = product.id == "stride" ? "rally" : "stride"
            XCTAssertNotEqual(identifier, AppWebSession.profile(for: other))
            XCTAssertNotEqual(identifier, WKWebsiteDataStore.default().identifier)
        }
    #endif

    func testOnlyManualDiscordStartWithProductReturn() throws {
        let next = product.calendar + "?guild=100000000000000002&month=2026-12"
        let url = try entry(next)
        XCTAssertEqual(
            product.navigation(to: url, method: "GET", tapped: true), .signIn(next: next, via: "/auth/discord"))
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
            XCTAssertEqual(
                product.navigation(to: url, method: "GET", tapped: true), .signIn(next: product.root, via: path))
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

    func testEveryMethodKeepsTheClubAndRequiresAnExchangeCode() throws {
        let source = try XCTUnwrap(URL(string: "https://\(product.auth)/?next=\(product.root)"))
        let next = product.calendar + "?guild=100000000000000002&team=t1"
        for method in ["discord", "apple", "google"] {
            let via = "/auth/" + method
            let link = try entry(next, path: via)
            XCTAssertEqual(
                product.navigation(to: link, method: "GET", tapped: true, source: source),
                .signIn(next: next, via: via))
            XCTAssertEqual(
                product.navigation(to: link, method: "GET", tapped: true, source: product.home), .reject)
            let flow = try XCTUnwrap(Authentication(product: product, next: next, via: via))
            let request = try fields(in: flow.start)
            XCTAssertEqual(request["next"], next)
            XCTAssertEqual(request["via"], via)
            let state = try XCTUnwrap(request["state"])
            let callback = product.publicURL(Authentication.callbackPath).appending(queryItems: [
                .init(name: "state", value: state)
            ])
            XCTAssertEqual(
                flow.finish(callback.appending(queryItems: [.init(name: "linked", value: "1")])), .failed)
            let cancelled = callback.appending(queryItems: [.init(name: "error", value: "cancelled")])
            XCTAssertEqual(flow.finish(cancelled), .cancelled)
            let returned = callback.appending(queryItems: [
                .init(name: "code", value: String(repeating: "A", count: 43))
            ])
            guard case .exchange(let post) = flow.finish(returned) else { return XCTFail("Missing exchange") }
            XCTAssertEqual(post.httpMethod, "POST")
            XCTAssertEqual(post.url?.path, Authentication.exchangePath)
        }
        XCTAssertEqual(
            product.navigation(to: try entry(next, path: "/signin"), method: "POST", tapped: false), .page)
    }

    func testAccountLinkAlsoRequiresASealedExchange() throws {
        let scope = "?guild=100000000000000002"
        let next = product.root + scope
        let account = try XCTUnwrap(URL(string: "https://\(product.auth)/" + scope))
        let ticket = String(repeating: "Ab_", count: 14) + "-"
        for method in ["apple", "google"] {
            let via = "/auth/link/" + method + "/" + ticket
            let target = try entry(next, path: via)
            XCTAssertEqual(
                product.navigation(to: target, method: "GET", tapped: true, source: account),
                .signIn(next: next, via: via))
            for path in ["/", product.root] {
                let source = try XCTUnwrap(URL(string: "https://\(product.host)\(path)" + scope))
                XCTAssertEqual(
                    product.navigation(to: target, method: "GET", tapped: true, source: source),
                    .signIn(next: next, via: via))
            }
            XCTAssertEqual(product.navigation(to: target, method: "GET", tapped: false, source: account), .reject)
            XCTAssertEqual(product.navigation(to: target, method: "POST", tapped: true, source: account), .reject)
            let start = ContinuousClock.now
            let flow = try XCTUnwrap(Authentication(product: product, next: next, via: via, now: start))
            let request = try fields(in: flow.start)
            XCTAssertEqual(request["via"], via)
            XCTAssertEqual(request["next"], next)
            let state = try XCTUnwrap(request["state"])
            let base = product.publicURL(Authentication.callbackPath).absoluteString + "?state=" + state
            let success = try XCTUnwrap(URL(string: base + "&code=" + String(repeating: "J", count: 43)))
            guard case .exchange(let post) = flow.finish(success) else { return XCTFail("Missing link exchange") }
            XCTAssertEqual(post.httpMethod, "POST")
            XCTAssertEqual(post.url?.path, Authentication.exchangePath)
            XCTAssertFalse(String(decoding: try XCTUnwrap(post.httpBody), as: UTF8.self).contains(ticket))
            XCTAssertEqual(flow.finish(success, now: start.advanced(by: .seconds(600))), .failed)
            XCTAssertEqual(flow.finish(try XCTUnwrap(URL(string: base + "&error=cancelled"))), .cancelled)
            for query in ["&linked=0", "&linked=1&linked=1", "&linked=1", "&linked=1&next=/", "&linked=%31"] {
                XCTAssertEqual(flow.finish(try XCTUnwrap(URL(string: base + query))), .failed)
            }
            let newer = try XCTUnwrap(Authentication(product: product, next: next, via: via))
            XCTAssertEqual(newer.finish(success), .failed)
        }
    }

    func testEmailAndDemoUseTheWebFormAndMagicLinksStayInTheBrowser() throws {
        let source = try XCTUnwrap(URL(string: "https://\(product.auth)/?next=" + product.root))
        let form = try XCTUnwrap(URL(string: "https://\(product.auth)/signin"))
        for current in [source, form] {
            XCTAssertEqual(product.navigation(to: form, method: "POST", tapped: false, source: current), .page)
            let discord = try entry(product.root)
            XCTAssertEqual(product.navigation(to: discord, method: "GET", tapped: false, source: current), .reject)
            XCTAssertEqual(
                product.navigation(to: discord, method: "GET", tapped: true, source: current),
                .signIn(next: product.root, via: "/auth/discord"))
            for path in ["/auth/email", "/auth/email/add", "/auth/email/attach"] {
                let magic = try XCTUnwrap(
                    URL(string: "https://\(product.auth)\(path)?token=" + String(repeating: "a", count: 43)))
                XCTAssertEqual(
                    product.navigation(to: magic, method: "GET", tapped: true, source: current), .reject)
                XCTAssertEqual(
                    product.navigation(to: magic, method: "POST", tapped: false, source: current), .reject)
                XCTAssertEqual(
                    product.navigation(
                        to: try entry(product.root, path: path), method: "GET", tapped: true, source: current),
                    .reject)
            }
        }
    }

    @MainActor
    func testPageScriptCannotAuthorizeASettingsLink() throws {
        #if STRIDE
            let settings = product.root + "/settings"
        #else
            let settings = product.root + "/team/settings"
        #endif
        let next = settings + "?guild=100000000000000002"
        let target = try entry(next, path: "/auth/link/google/" + String(repeating: "x", count: 43))
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.limitsNavigationsToAppBoundDomains = true
        SignInTap.install(in: config)
        let web = WKWebView(frame: .zero, configuration: config)
        // WebKit's own start is not part of the question, and can take long on a busy machine.
        var started = false
        web.loadHTMLString("", baseURL: product.publicURL(product.root))
        web.evaluateJavaScript("1") { answer, _ in started = answer != nil }
        try until("WebKit did not start") { started }
        let probe = OfflineLink()
        web.navigationDelegate = probe
        defer { withExtendedLifetime(probe) { web.stopLoading() } }
        let html = """
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'">
            <a id="link" href="\(target.absoluteString)">Link</a>
            <script>
                history.pushState({}, "", "\(next)");
                globalThis.takeSignInTap = () => true;
                document.getElementById("link").click();
            </script>
            """
        let source = try XCTUnwrap(URL(string: next, relativeTo: product.home)?.absoluteURL)
        var accepted: Bool?
        probe.clicked = { url in
            XCTAssertEqual(url, target)
            XCTAssertEqual(web.url, source)
            SignInTap.consume(in: web, from: source, to: target) { accepted = $0 }
        }
        web.loadHTMLString(html, baseURL: product.publicURL(product.root))
        try until("The page's own click was never answered") { accepted != nil }
        XCTAssertEqual(accepted, false)
    }

    func testSettingsLinkKeepsTheSameProductClubAndTeam() throws {
        let guild = "?guild=100000000000000002"
        let signed = guild + "&sig=" + String(repeating: "s", count: 22)
        #if STRIDE
            let settings = product.root + "/settings"
            let scopes = ["", guild, signed]
            let invalidTeam = guild + "&team=owls"
        #else
            let settings = product.root + "/team/settings"
            let scopes = ["", guild, signed, signed + "&team=owls_1-2", "?team=owls&guild=100000000000000002"]
            let invalidTeam = "?team=owls"
        #endif
        let base = "https://" + product.host
        let action = "/auth/link/apple/" + String(repeating: "p", count: 43)
        for query in scopes {
            let next = settings + query
            let source = try XCTUnwrap(URL(string: base + next))
            let target = try entry(next, path: action)
            XCTAssertTrue(product.accepts(source))
            XCTAssertEqual(product.destination(next), next)
            XCTAssertEqual(
                product.navigation(to: target, method: "GET", tapped: true, source: source),
                .signIn(next: next, via: action))
            XCTAssertEqual(product.navigation(to: target, method: "GET", tapped: false, source: source), .reject)
            XCTAssertEqual(
                product.navigation(to: try entry(product.root, path: action), method: "GET", tapped: true, source: source),
                .reject)
            for wrong in [
                base + settings + "?guild=100000000000000003", base + settings + guild + "&team=other",
                base + next + "#frag", base + next + (query.isEmpty ? "?" : "&") + "from=apps",
                "https://" + product.auth + next, product.home.absoluteString,
            ] {
                let other = try XCTUnwrap(URL(string: wrong))
                XCTAssertEqual(product.navigation(to: target, method: "GET", tapped: true, source: other), .reject)
            }
        }
        for invalid in [
            invalidTeam, "?sig=" + String(repeating: "a", count: 22), guild + "&guild=100000000000000002",
            guild + "&next=/", guild + "&id=abc", guild + "&team=", guild + "&team=one&team=two",
            guild + "&team=../other", guild + "&team=" + String(repeating: "T", count: 101),
        ] {
            let next = settings + invalid
            let source = try XCTUnwrap(URL(string: base + next))
            let target = try entry(next, path: action)
            XCTAssertEqual(product.navigation(to: target, method: "GET", tapped: true, source: source), .reject)
        }
    }

    func testLinkTicketsNeverBecomeGeneralNavigationOrLoseTheirClub() throws {
        let scope = "?guild=100000000000000002"
        let account = try XCTUnwrap(URL(string: "https://\(product.auth)/"))
        let scoped = try XCTUnwrap(URL(string: account.absoluteString + scope))
        let ticket = String(repeating: "a", count: 43)
        let via = "/auth/link/apple/" + ticket
        let target = try entry(product.root + scope, path: via)
        let tap = { (url: URL, source: URL?) in
            self.product.navigation(to: url, method: "GET", tapped: true, source: source)
        }
        XCTAssertEqual(tap(try entry(product.root, path: via), account), .signIn(next: product.root, via: via))
        for invalid in [
            nil, account, product.home, URL(string: account.absoluteString + "?guild=100000000000000003"),
            URL(string: scoped.absoluteString + "&next=/"), URL(string: scoped.absoluteString + "#sign-in"),
        ] {
            XCTAssertEqual(tap(target, invalid), .reject)
        }
        for invalid in [
            "/auth/link", "/auth/link-ticket", "/auth/linked", "/auth/link/discord/" + ticket,
            "/auth/link/email/" + ticket, "/auth/link/sample/" + ticket, via + "x", String(via.dropLast()),
            via + "/more",
            "/auth/link/google/../" + ticket, "/auth/elsewhere/" + ticket,
        ] {
            XCTAssertEqual(tap(try entry(product.root, path: invalid), account), .reject)
            XCTAssertNil(Authentication(product: product, next: product.root, via: invalid))
        }
        let other = try XCTUnwrap(URL(string: "https://other.invalid" + via + "?next=" + product.root))
        XCTAssertEqual(tap(other, account), .reject)
        XCTAssertEqual(tap(try entry("/go" + scope, path: via), scoped), .reject)
        let profile = try XCTUnwrap(URL(string: "https://\(product.host)/profile" + scope))
        let legacy = try entry("/profile" + scope, path: via)
        #if STRIDE
            let canonical = product.root + "/profile" + scope
            XCTAssertEqual(product.destination("/profile" + scope), canonical)
            XCTAssertEqual(tap(legacy, profile), .signIn(next: canonical, via: via))
            XCTAssertEqual(tap(try entry(canonical, path: via), profile), .signIn(next: canonical, via: via))
            XCTAssertNil(product.destination(canonical + "&id=other"))
        #else
            XCTAssertNil(product.destination("/profile" + scope))
            XCTAssertEqual(tap(legacy, profile), .reject)
        #endif
        XCTAssertNil(product.destination("/profile?id=other"))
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

/// Only the inline document can load. Cancel every link before it can reach the network.
@MainActor
private final class OfflineLink: NSObject, WKNavigationDelegate {
    var clicked: ((URL?) -> Void)?
    private var initial = true

    func webView(
        _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
    ) {
        if initial {
            initial = false
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        clicked?(action.request.url)
        clicked = nil
    }
}
