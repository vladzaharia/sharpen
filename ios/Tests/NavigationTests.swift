import UIKit
import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

final class NavigationTests: XCTestCase {
    private let product = Product.current
    private let guild = "100000000000000002"

    func testBundleIdentityAndCapabilities() throws {
        let bundle = Bundle.main
        #if STRIDE
            XCTAssertEqual(product.name, "Stride")
            XCTAssertEqual(product.root, "/apps/player")
            XCTAssertEqual(product.calendar, "/apps/player/schedule")
        #else
            XCTAssertEqual(product.name, "Rally")
            XCTAssertEqual(product.root, "/apps/gameday")
            XCTAssertEqual(product.calendar, "/apps/gameday/team/calendar")
        #endif
        XCTAssertEqual(bundle.object(forInfoDictionaryKey: "CFBundleDevelopmentRegion") as? String, "en")
        XCTAssertEqual(bundle.bundleIdentifier, "here.sharpen.\(product.id)")
        XCTAssertTrue(product.host.hasPrefix(product.id + "."))
        let build = try XCTUnwrap(bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String)
        XCTAssertNotNil(build.wholeMatch(of: /[1-9][0-9]{0,8}/))
        XCTAssertEqual(product.userAgent, "SharpenBuild/\(build) SharpenAuth/2 SharpenNative/1 iOS \(product.name)")
        let hosts = bundle.object(forInfoDictionaryKey: "WKAppBoundDomains") as? [String]
        XCTAssertEqual(hosts, [product.host, product.auth, product.launcher])
        XCTAssertNil(bundle.object(forInfoDictionaryKey: "CFBundleURLTypes"))
        XCTAssertNil(bundle.object(forInfoDictionaryKey: "NSAppTransportSecurity"))
        XCTAssertNil(bundle.object(forInfoDictionaryKey: "UIRequiresFullScreen"))
        XCTAssertNotNil(bundle.url(forResource: "PrivacyInfo", withExtension: "xcprivacy"))
    }

    @MainActor
    func testLauncherChoicesAreBundledAndSeparateFromPlans() throws {
        let request = try DeviceRequest.decode(#"{"v":1,"id":"pick","action":"icon","icon":"LightCyan"}"#)
        XCTAssertNil(request.scope)
        XCTAssertNil(request.snapshot)
        XCTAssertEqual(request.icon, "LightCyan")
        XCTAssertNil(try DeviceBridge.alternateIcon("AppIcon"))
        for name in ["AppClean", "AppSteel", "LimeClean", "LimeSteel"] {
            XCTAssertEqual(try DeviceBridge.alternateIcon(name, at: 0), name)
        }
        XCTAssertEqual(try DeviceBridge.alternateIcon("Pride", at: 0), "Pride")
        for (name, date) in LauncherUnlocks.dates {
            XCTAssertThrowsError(try DeviceBridge.alternateIcon(name, at: date - 1))
            XCTAssertEqual(try DeviceBridge.alternateIcon(name, at: date), name)
            XCTAssertEqual(try DeviceBridge.alternateIcon(name, at: .max), name)
        }
        for scheme in ["Dark", "Light"] {
            for tone in ["Lime", "Teal", "Cyan", "Blue", "Green", "Gold", "Orange", "Red", "Rose", "Silver"] {
                let name = scheme + tone
                XCTAssertEqual(try DeviceBridge.alternateIcon(name), name)
            }
        }
        for tone in ["Lime", "Teal", "Cyan", "Blue", "Navy", "Green", "Forest", "Gold", "Orange", "Red", "Crimson", "Rose", "Silver", "Carbon"] {
            XCTAssertEqual(try DeviceBridge.alternateIcon("Team" + tone), "Team" + tone)
        }
        XCTAssertThrowsError(try DeviceBridge.alternateIcon("Unknown"))
        XCTAssertThrowsError(try DeviceRequest.decode(#"{"v":1,"id":"pick","action":"icon","icon":"../icon"}"#))
    }

    @MainActor
    func testLaunchAssetsAndQuickActions() throws {
        XCTAssertNotNil(UIImage(named: "Mark"))
        XCTAssertNotNil(UIColor(named: "Ink"))
        XCTAssertNotNil(UIColor(named: "AccentColor"))
        for shortcut in product.shortcuts {
            XCTAssertNotNil(UIImage(systemName: shortcut.icon), shortcut.icon)
        }
        XCTAssertEqual(UIApplication.shared.shortcutItems?.map(\.type), product.shortcuts.map(\.id))
    }

    func testGameAndTeamRoutes() {
        XCTAssertTrue(product.accepts(product.home))
        XCTAssertTrue(product.accepts(product.publicURL(product.calendar)))
        let id = UUID().uuidString.lowercased()
        #if STRIDE
            XCTAssertTrue(product.accepts(product.publicURL(product.root + "/games/" + id)))
            XCTAssertTrue(product.accepts(product.publicURL(product.root + "/players/someone")))
            XCTAssertFalse(product.accepts(product.publicURL("/" + id)))
            XCTAssertFalse(
                product.accepts(
                    product.publicURL("/profile").appending(queryItems: [.init(name: "id", value: "other")])))
            XCTAssertFalse(product.accepts(product.publicURL("/apps/gameday")))
        #else
            XCTAssertTrue(product.accepts(product.publicURL("/" + id)))
            XCTAssertTrue(product.accepts(product.publicURL(product.root + "/" + id)))
            XCTAssertTrue(product.accepts(product.publicURL(product.root + "/team/find-sub")))
            XCTAssertFalse(product.accepts(product.publicURL(product.root + "/team/unknown")))
            XCTAssertFalse(product.accepts(product.publicURL("/apps/player")))
        #endif
        let guides = product.root + "/rink-guides"
        XCTAssertTrue(product.accepts(product.publicURL(guides)))
        XCTAssertTrue(product.accepts(product.publicURL(guides + "/iceplex")))
        for path in ["/", "/iceplex/", "/iceplex/2", "/ice.plex", "/" + String(repeating: "a", count: 101), "-old"] {
            #if RALLY
                if path == "-old" { continue }  // One token under the root names a game.
            #endif
            XCTAssertFalse(product.accepts(product.publicURL(guides + path)), path)
        }
    }

    func testUniversalLinksKeepScopeAndRejectNonAppRoutes() throws {
        let good = product.home.appending(queryItems: [
            .init(name: "guild", value: guild), .init(name: "sig", value: String(repeating: "X", count: 22)),
        ])
        XCTAssertTrue(product.accepts(good))
        for suffix in [
            "native/callback", "auth/discord", "api/logout", "apps/sharpening", "settings",
            "?guild=b", "?guild=\(guild)&guild=\(guild)", "?sig=no", "?frame_id=a", "?frame%5Fid=a",
            "#code=123", "%2f%2fevil.invalid", "apps/player%2Fgames", "apps/gameday/team/%2e%2e",
        ] {
            let url = try XCTUnwrap(URL(string: product.home.absoluteString + suffix))
            XCTAssertFalse(product.accepts(url), suffix)
        }
        for bad in [
            "http://\(product.host)/", "https://x@\(product.host)/", "https://\(product.host)@other.invalid/",
            "https://\(product.host):8080/", "https://\(product.host).other.invalid/",
            "https://\(product.host)./",
        ] {
            XCTAssertFalse(product.accepts(try XCTUnwrap(URL(string: bad))), bad)
        }
    }

    func testSharedSubpagesReachTheWebViewAndSurviveSignIn() throws {
        let scope = "?guild=\(guild)&team=owls"
        #if STRIDE
            let paths = [
                product.training + scope + "&section=0&detail=2s",
                product.root + "/games/g1" + scope + "&line=1&detail=lineup",
                product.root + "/settings" + scope + "&tab=trips&preference=trips.drive",
            ]
        #else
            let paths = [
                product.training + scope + "&section=scouting&game=g1",
                product.root + "/team/players" + scope + "&player=p1",
                product.root + "/512ac50d-ab20-451e-b6cb-773256cd4ff7" + scope + "&tab=lineup&place=player-p1",
            ]
        #endif
        for next in paths {
            #if RALLY
                let path = next.contains("&tab=lineup") ? String(next.dropFirst(product.root.count)) : next
            #else
                let path = next
            #endif
            let url = try XCTUnwrap(URL(string: path, relativeTo: product.home)?.absoluteURL)
            XCTAssertEqual(WidgetLink.destination(for: url, card: nil, at: 0), url)
            XCTAssertEqual(product.navigation(to: url, method: "GET", tapped: false), .page)
            XCTAssertEqual(product.destination(next), next)
        }
    }

    func testManualExternalLinksOnly() throws {
        for text in [
            "mailto:\(product.support)", "tel:+12065551234", "sms:+12065551234", "https://example.invalid/rink",
        ] {
            let url = try XCTUnwrap(URL(string: text))
            XCTAssertEqual(product.navigation(to: url, method: "GET", tapped: true), .external)
            XCTAssertEqual(product.navigation(to: url, method: "GET", tapped: false), .reject)
            XCTAssertEqual(product.navigation(to: url, method: "POST", tapped: true), .reject)
        }
        for text in [
            "http://other.invalid/", "https://other.invalid:8888/", "file:///tmp", "data:text/html,hello",
            "mailto:other@example.invalid", "mailto:\(product.support)?body=attached",
            "javascript:alert(1)", "customapp://callback", "tel:*1234", "sms:1234567?body=something",
            "https://name:password@example.invalid/", product.publicURL("/native/callback").absoluteString,
        ] {
            let url = try XCTUnwrap(URL(string: text))
            XCTAssertEqual(product.navigation(to: url, method: "GET", tapped: true), .reject, text)
        }
    }

    func testShortcutsAreAvailableAndOnlyCarryOneValidServer() throws {
        let query = [URLQueryItem(name: "guild", value: guild), URLQueryItem(name: "tab", value: "game")]
        let current = product.home.appending(queryItems: query)
        XCTAssertEqual(Set(product.shortcuts.map(\.id)).count, 3)
        for item in product.shortcuts {
            let url = try XCTUnwrap(product.shortcut(item.id, from: current))
            XCTAssertTrue(product.accepts(url))
            XCTAssertEqual(url.query, "guild=\(guild)")
            XCTAssertNil(product.shortcut(item.id, from: product.home)?.query)
        }
        XCTAssertNil(product.shortcut("unknown"))
    }
}
