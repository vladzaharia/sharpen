import CryptoKit
import Foundation
import Security

/// In memory for a single browser session. The URL never carries a session
/// cookie or the verifier. Only the app's WebKit store receives the exchange.
struct Authentication: Sendable {
    static let callbackPath = "/native/callback"
    static let exchangePath = "/auth/native/exchange"

    enum Result: Equatable {
        case exchange(URLRequest)
        case cancelled
        case failed
    }

    enum Purpose {
        case signIn, link

        init?(via: String) {
            if via.range(
                of: #"\A/auth/link/(?:apple|google)/[A-Za-z0-9_-]{43}\z"#, options: .regularExpression
            ) != nil {
                self = .link
                return
            }
            // The server chooses which methods are offered. Never forward a callback,
            // account action or malformed link ticket as another sign-in method.
            guard via.range(of: #"\A/auth/[a-z][a-z0-9-]*\z"#, options: .regularExpression) != nil,
                ![
                    "/auth/continue", "/auth/logout", "/auth/finish", "/auth/callback", "/auth/native",
                    "/auth/email", "/auth/link", "/auth/linked", "/auth/link-ticket",
                ].contains(via)
            else { return nil }
            self = .signIn
        }
    }

    let start: URL
    let product: Product
    let purpose: Purpose
    private let state: String
    private let verifier: String
    private let started: ContinuousClock.Instant

    init?(product: Product, next: String, via: String, now: ContinuousClock.Instant = .now) {
        guard product.destination(next) == next, let purpose = Purpose(via: via),
            let state = Self.randomToken(), let verifier = Self.randomToken()
        else { return nil }
        let challenge = Self.encode(Data(SHA256.hash(data: Data(verifier.utf8))))
        var url = Self.authURL(product, "/auth/native/start")
        url.percentEncodedQuery = Self.form([
            ("app", product.id), ("next", next), ("state", state), ("code_challenge", challenge), ("via", via),
        ])
        guard let start = url.url else { return nil }
        self.start = start
        self.product = product
        self.purpose = purpose
        self.state = state
        self.verifier = verifier
        self.started = now
    }

    func finish(_ callback: URL, now: ContinuousClock.Instant = .now) -> Result {
        // Match the lifetime of the server's browser challenge. The server emits
        // URL-safe tokens with literal field names, never escaped aliases.
        guard now >= started, now < started.advanced(by: .seconds(600)),
            callback.absoluteString.utf8.count <= 512, callback.secureHost == product.host,
            let parts = URLComponents(url: callback, resolvingAgainstBaseURL: false),
            parts.port == nil, parts.percentEncodedPath == Self.callbackPath, parts.fragment == nil,
            parts.percentEncodedQuery?.contains("%") == false,
            let items = parts.queryItems, items.count == 2,
            items.contains(URLQueryItem(name: "state", value: state))
        else { return .failed }
        if items.contains(URLQueryItem(name: "error", value: "cancelled")) { return .cancelled }
        guard let code = items.first(where: { $0.name == "code" })?.value,
            code.utf8.count == 43,
            code.range(of: #"^[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil,
            let url = Self.authURL(product, Self.exchangePath).url
        else { return .failed }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = "POST"
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(
            Self.form([
                ("app", product.id), ("code", code), ("state", state), ("code_verifier", verifier),
            ]).utf8)
        return .exchange(request)
    }

    private static func authURL(_ product: Product, _ path: String) -> URLComponents {
        var url = URLComponents()
        url.scheme = "https"
        url.host = product.auth
        url.path = path
        return url
    }

    private static func randomToken() -> String? {
        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { return nil }
        return encode(Data(bytes))
    }

    private static func encode(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func form(_ pairs: [(String, String)]) -> String {
        let allowed = CharacterSet(
            charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        return pairs.map { key, value in
            "\(key)=\(value.addingPercentEncoding(withAllowedCharacters: allowed)!)"
        }.joined(separator: "&")
    }
}
