import Foundation
import WebKit

enum SessionCookie {
    @MainActor
    static func read(_ store: WKHTTPCookieStore, for endpoint: URL) async -> [HTTPCookie] {
        if #available(iOS 27.0, *) { return await store.cookies(for: endpoint) }
        return await store.allCookies()
    }

    /// Mirror the server's rejection of duplicate cookies. A review session may sign in
    /// to the sample, but can never authorize native background requests.
    static func current(
        _ cookies: [HTTPCookie], for endpoint: URL, at now: Date, allowReview: Bool = false
    ) -> HTTPCookie? {
        let host = Product.current.host
        guard endpoint.secureHost == host else { return nil }
        let root = host.split(separator: ".", maxSplits: 1).last.map(String.init)
        let candidates = cookies.filter { cookie in
            let domain = cookie.domain.lowercased()
            return cookie.name == "__Secure-sharpen_session"
                && (domain == host || domain == "." + host || domain == root || domain == root.map { "." + $0 })
                && endpoint.path.hasPrefix(cookie.path)
        }
        guard candidates.count == 1, let cookie = candidates.first, cookie.path == "/",
            cookie.isSecure, cookie.isHTTPOnly, cookie.expiresDate.map({ $0 > now }) != false,
            (1...4096).contains(cookie.value.utf8.count)
        else { return nil }
        let value =
            allowReview && cookie.value.hasPrefix("review.") ? String(cookie.value.dropFirst(7)) : cookie.value
        return value.range(of: #"^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$"#, options: .regularExpression) == nil
            ? nil : cookie
    }
}

/// Remember only the decision to sign out, never an identity or credential.
struct SessionPrivacy: Sendable {
    static let current = SessionPrivacy(folder: PhoneStore.current.folder)
    let folder: URL
    private var marker: URL { folder.appending(path: "signed-out") }

    var preferPrivateSession: Bool { FileManager.default.fileExists(atPath: marker.path) }

    func signedOut() {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? Data().write(to: marker, options: [.atomic, .completeFileProtection])
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var url = marker
        try? url.setResourceValues(values)
    }

    func signedIn() { try? FileManager.default.removeItem(at: marker) }
}
