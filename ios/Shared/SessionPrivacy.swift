import Foundation
import WebKit

/// The two calls a clear makes. A test holds their completions, so that it waits for no WebKit process.
@MainActor
protocol SiteDataStore {
    func fetchDataRecords(
        ofTypes dataTypes: Set<String>,
        completionHandler: @escaping @MainActor @Sendable ([WKWebsiteDataRecord]) -> Void)
    func removeData(
        ofTypes dataTypes: Set<String>, for dataRecords: [WKWebsiteDataRecord],
        completionHandler: @escaping @MainActor @Sendable () -> Void)
}

extension WKWebsiteDataStore: SiteDataStore {}

/// Foreground navigation, reauthentication and background updates use one
/// persistent store. A signed phone already isolates each app's default store.
@MainActor
enum AppWebSession {
    #if targetEnvironment(simulator)
        // On Simulator, the default cookie file can live outside both app
        // containers. Keep profiles stable across relaunches and updates.
        static let store = WKWebsiteDataStore(forIdentifier: profile(for: Product.current.id))

        static func profile(for product: String) -> UUID {
            switch product {
            case "stride": UUID(uuidString: "4E2659F1-C449-48B9-91B7-BB8AFBA1650C")!
            case "rally": UUID(uuidString: "9FE8CEBB-7A27-4907-84AA-B8E3561F6693")!
            default: preconditionFailure("Unknown simulator product")
            }
        }
    #else
        static let store = WKWebsiteDataStore.default()
    #endif

    // Where a clear happens. Only a test build can put another in its place.
    #if DEBUG
        static var siteStore: any SiteDataStore = store
    #else
        static let siteStore: any SiteDataStore = store
    #endif

    // What pages keep for use without a network. Cookies are not part of it.
    static let siteData: Set<String> = [
        WKWebsiteDataTypeIndexedDBDatabases, WKWebsiteDataTypeFetchCache,
        WKWebsiteDataTypeServiceWorkerRegistrations, WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache,
    ]

    private static let owed = "site-data-owed"
    static var owesClear: Bool { UserDefaults.standard.bool(forKey: owed) }
    static func settleClear() { UserDefaults.standard.removeObject(forKey: owed) }

    /// An open page can hold a clear back, so a start waits this long and no longer.
    static func wait(for clear: Task<Void, Never>, within limit: Duration = .seconds(8)) async {
        let (ended, end) = AsyncStream<Void>.makeStream()
        Task {
            await clear.value
            end.finish()
        }
        Task {
            try? await Task.sleep(for: limit)
            end.finish()
        }
        for await _ in ended {}
    }

    /// Records are named for a domain, which covers its subdomains.
    static func covers(record: String, host: String) -> Bool {
        host == record || host.hasSuffix("." + record)
    }

    /// For a sign-out on purpose or another person only. A session that just expired
    /// keeps it: unsent changes wait there.
    /// Owed until it finishes, and the next start repeats one that is still owed.
    /// Calls back once the data is gone. Only WebKit is waited for, so shared threads that are
    /// held up do not hold up the answer to the page, and with it the next person.
    static func clearSiteData(then done: @escaping @MainActor () -> Void) {
        let hosts = [Product.current.host, Product.current.auth]
        UserDefaults.standard.set(true, forKey: owed)
        let data = siteStore
        data.fetchDataRecords(ofTypes: siteData) { found in
            let records = found.filter { record in
                hosts.contains { covers(record: record.displayName, host: $0) }
            }
            data.removeData(ofTypes: siteData, for: records) {
                settleClear()
                done()
            }
        }
    }

    @discardableResult
    static func clearSiteData() -> Task<Void, Never> {
        let (ended, end) = AsyncStream<Void>.makeStream()
        clearSiteData { end.finish() }
        return Task { for await _ in ended {} }
    }
}

enum SessionCookie {
    private static let retired = ["__Secure-sharpen_session", "sharpen_session"]
    private static let signed = "__Secure-sharpen.session_token"

    /// Check the wire format and preserve the original bytes for forwarding.
    /// Only the server can verify the signature.
    private static func signedFormat(_ value: String) -> Bool {
        let parts = value.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 2, !parts[0].isEmpty,
            parts[0].utf8.allSatisfy({ byte in
                (48...57).contains(byte) || (65...90).contains(byte) || (97...122).contains(byte)
                    || byte == 45 || byte == 95
            })
        else { return false }
        let encoded = String(parts[1])
        guard (44...132).contains(encoded.utf8.count),
            encoded.range(of: #"\A(?:[a-zA-Z0-9+/=]|%2[BbFf]|%3[Dd])+\z"#, options: .regularExpression) != nil,
            let signature = encoded.removingPercentEncoding, signature.utf8.count == 44,
            let bytes = Data(base64Encoded: signature), bytes.count == 32
        else { return false }
        return bytes.base64EncodedString() == signature
    }

    // Where the cookies come from. Only a test build can put another source in WebKit's place.
    typealias Source = @MainActor @Sendable (WKHTTPCookieStore) async -> [HTTPCookie]
    static let webKit: Source = { await $0.allCookies() }
    #if DEBUG
        @MainActor static var source: Source = webKit
    #else
        static let source: Source = webKit
    #endif

    /// On a cold launch, iOS 27.2 can crash in cookies(for:) while WebKit
    /// loads app-bound domains. Background refresh may run before any navigation.
    @MainActor
    static func read(_ store: WKHTTPCookieStore, for endpoint: URL) async -> [HTTPCookie] {
        matching(await source(store), for: endpoint)
    }

    private static func matching(_ cookies: [HTTPCookie], for endpoint: URL) -> [HTTPCookie] {
        let host = Product.current.host
        guard endpoint.secureHost == host else { return [] }
        let root = host.split(separator: ".", maxSplits: 1).last.map(String.init)
        return cookies.filter { cookie in
            let domain = cookie.domain.lowercased()
            return (retired.contains(cookie.name) || cookie.name == signed)
                && (domain == host || domain == "." + host || domain == root || domain == root.map { "." + $0 })
                && endpoint.path.hasPrefix(cookie.path)
        }
    }

    /// Whether the session's cookie is there at all. Its value is not looked at.
    static func there(_ cookies: [HTTPCookie], for endpoint: URL, at now: Date) -> Bool {
        matching(cookies, for: endpoint).contains { $0.name == signed && $0.expiresDate.map { $0 > now } != false }
    }

    /// Ordinary and reviewer sessions now share a signed format. An old
    /// session, alone or beside a new one, cannot authorize a device refresh.
    static func current(
        _ cookies: [HTTPCookie], for endpoint: URL, at now: Date
    ) -> HTTPCookie? {
        let candidates = matching(cookies, for: endpoint)
        guard candidates.count == 1, let cookie = candidates.first, cookie.name == signed, cookie.path == "/",
            cookie.isSecure, cookie.isHTTPOnly, cookie.expiresDate.map({ $0 > now }) != false,
            (1...4096).contains(cookie.value.utf8.count)
        else { return nil }
        return signedFormat(cookie.value) ? cookie : nil
    }
}

/// Remember only the decision to sign out and whether a session's cookie was there, never an
/// identity or credential.
struct SessionPrivacy: Sendable {
    static let current = SessionPrivacy(folder: PhoneStore.current.folder)
    let folder: URL
    private var marker: URL { folder.appending(path: "signed-out") }

    var preferPrivateSession: Bool { FileManager.default.fileExists(atPath: marker.path) }

    func signedOut() { mark(marker) }

    func signedIn() { try? FileManager.default.removeItem(at: marker) }

    private var session: URL { folder.appending(path: "session") }

    var hadSession: Bool { FileManager.default.fileExists(atPath: session.path) }

    /// Had a session's cookie and has none: `clear` runs. A phone that cannot be read yet says nothing.
    /// The mark changes last, so that an app ended halfway finds the change again.
    func compare(cookie there: Bool, readable: Bool, clear: () -> Void) {
        guard readable, there != hadSession else { return }
        if there {
            mark(session)
        } else {
            clear()
            try? FileManager.default.removeItem(at: session)
        }
    }

    private func mark(_ file: URL) {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? Data().write(to: file, options: [.atomic, .completeFileProtection])
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var url = file
        try? url.setResourceValues(values)
    }
}
