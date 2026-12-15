import Foundation
import WebKit

enum SessionCookie {
    private static let original = "__Secure-sharpen_session"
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

    @MainActor
    static func read(_ store: WKHTTPCookieStore, for endpoint: URL) async -> [HTTPCookie] {
        if #available(iOS 27.0, *) { return await store.cookies(for: endpoint) }
        return await store.allCookies()
    }

    /// Reject ambiguous cookies as the server does. Validate a review token's
    /// signed portion without removing its isolation prefix from the request.
    static func current(
        _ cookies: [HTTPCookie], for endpoint: URL, at now: Date, allowReview: Bool = false
    ) -> HTTPCookie? {
        let host = Product.current.host
        guard endpoint.secureHost == host else { return nil }
        let root = host.split(separator: ".", maxSplits: 1).last.map(String.init)
        let candidates = cookies.filter { cookie in
            let domain = cookie.domain.lowercased()
            return (cookie.name == original || cookie.name == signed)
                && (domain == host || domain == "." + host || domain == root || domain == root.map { "." + $0 })
                && endpoint.path.hasPrefix(cookie.path)
        }
        guard candidates.count == 1, let cookie = candidates.first, cookie.path == "/",
            cookie.isSecure, cookie.isHTTPOnly, cookie.expiresDate.map({ $0 > now }) != false,
            (1...4096).contains(cookie.value.utf8.count)
        else { return nil }
        if cookie.name == signed { return signedFormat(cookie.value) ? cookie : nil }
        let value =
            allowReview && cookie.value.hasPrefix("review.") ? String(cookie.value.dropFirst(7)) : cookie.value
        return value.range(of: #"\A[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\z"#, options: .regularExpression) == nil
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
