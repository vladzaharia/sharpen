import Foundation

enum Navigation: Equatable {
    case page
    case signIn(next: String, via: String)
    case external
    case reject
}

extension URL {
    var secureHost: String? {
        guard let url = URLComponents(url: self, resolvingAgainstBaseURL: false),
            url.scheme?.lowercased() == "https", url.user == nil, url.password == nil,
            url.port == nil || url.port == 443,
            let host = url.percentEncodedHost?.lowercased(), !host.isEmpty,
            !host.contains("%"), !host.hasSuffix(".")
        else { return nil }
        return host
    }
}

extension Product {
    /// Only app pages can be universal links. Reject API, OAuth, document and
    /// Discord frame routes even if the site's association file changes.
    func accepts(_ url: URL) -> Bool {
        guard url.secureHost == host,
            let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
            parts.fragment == nil, validScope(parts.queryItems ?? [])
        else { return false }
        let path = parts.percentEncodedPath
        #if RALLY
            if path == training, (parts.queryItems ?? []).contains(where: {
                $0.name == "section" && ($0.value == "away" || $0.value == "log")
            }) { return false }
        #endif
        if path == "/" || path.isEmpty || path == root || path == training { return true }
        #if STRIDE
            if path == "/profile" || path == root + "/profile" {
                return !(parts.queryItems ?? []).contains { $0.name == "id" }
            }
            if [
                calendar, root + "/games", root + "/rules", root + "/blocked",
                root + "/sharpening", root + "/settings", root + "/rink-guides",
            ].contains(path) {
                return true
            }
            for prefix in [root + "/games/", root + "/players/", root + "/rink-guides/"]
            where path.hasPrefix(prefix) {
                return token(String(path.dropFirst(prefix.count)))
            }
        #else
            let prefix = root + "/team/"
            if path.hasPrefix(prefix) {
                return ["calendar", "players", "subs", "rules", "blocked", "settings", "add-player", "find-sub", "discipline"]
                    .contains(String(path.dropFirst(prefix.count)))
            }
            let guides = root + "/rink-guides/"
            if path.hasPrefix(guides) { return token(String(path.dropFirst(guides.count))) }
            if path.hasPrefix(root + "/") { return token(String(path.dropFirst(root.count + 1))) }
            if path.first == "/", UUID(uuidString: String(path.dropFirst())) != nil { return true }
        #endif
        return false
    }

    private func validScope(_ items: [URLQueryItem]) -> Bool {
        let guilds = items.filter { $0.name == "guild" }
        let signatures = items.filter { $0.name == "sig" }
        return !items.contains { $0.name == "frame_id" || $0.name == "legacyInstall" }
            && guilds.count <= 1 && signatures.count <= guilds.count
            && guilds.allSatisfy { item in
                guard let value = item.value else { return false }
                return (17...20).contains(value.utf8.count) && value.utf8.allSatisfy { (48...57).contains($0) }
            }
            && signatures.allSatisfy { $0.value?.utf8.count == 22 && token($0.value ?? "") }
    }

    private func token(_ value: String) -> Bool {
        (1...100).contains(value.utf8.count)
            && value.utf8.allSatisfy {
                (65...90).contains($0) || (97...122).contains($0) || (48...57).contains($0)
                    || $0 == 45 || $0 == 95
            }
    }

    /// Match the Worker's checked return path. The account and logout pages
    /// offer /go when no app was specified. Stay in the installed product.
    func destination(_ value: String) -> String? {
        guard value.utf8.count <= 300, value.hasPrefix("/"), !value.hasPrefix("//"),
            !value.contains("\\"), !value.contains("#"),
            value.utf8.allSatisfy({ (33...126).contains($0) }),
            var parts = URLComponents(string: value)
        else { return nil }
        #if STRIDE
            if parts.percentEncodedPath == "/profile" { parts.path = root + "/profile" }
        #endif
        if ["/apps", "/go"].contains(parts.percentEncodedPath) {
            // A session can expire on My apps. Return to this product with
            // the same server, without passing the chooser's query options.
            let items = parts.queryItems ?? []
            guard validScope(items) else { return nil }
            let scope = items.filter { $0.name == "guild" || $0.name == "sig" }
            parts.path = root
            parts.queryItems = scope.isEmpty ? nil : scope
        }
        guard parts.percentEncodedPath.hasPrefix(root),
            let next = parts.string, next.utf8.count <= 300
        else { return nil }
        parts.scheme = "https"
        parts.host = host
        guard let route = parts.url, accepts(route) else { return nil }
        return next
    }

    /// Linking stays on the issuing club, self-profile or Settings page,
    /// including the selected Rally team.
    func linkDestination(from source: URL) -> String? {
        guard let parts = URLComponents(url: source, resolvingAgainstBaseURL: false),
            parts.port == nil, parts.fragment == nil
        else { return nil }
        let items = parts.queryItems ?? []
        guard validScope(items) else { return nil }
        if (source.secureHost == auth && parts.percentEncodedPath == "/")
            || (source.secureHost == host && ["/", root].contains(parts.percentEncodedPath))
        {
            guard items.allSatisfy({ $0.name == "guild" }) else { return nil }
            return root + (items.first?.value.map { "?guild=" + $0 } ?? "")
        }
        guard source.secureHost == host else { return nil }
        let path = parts.percentEncodedPath
        let query = parts.percentEncodedQuery.map { "?" + $0 } ?? ""
        #if STRIDE
            guard items.allSatisfy({ ["guild", "sig"].contains($0.name) }) else { return nil }
            if ["/profile", root + "/profile"].contains(path) { return root + "/profile" + query }
            guard path == root + "/settings" else { return nil }
        #else
            let teams = items.filter { $0.name == "team" }
            guard path == root + "/team/settings",
                items.allSatisfy({ ["guild", "sig", "team"].contains($0.name) }),
                teams.count <= 1, teams.allSatisfy({ token($0.value ?? "") }),
                teams.isEmpty || items.contains(where: { $0.name == "guild" })
            else { return nil }
        #endif
        return path + query
    }

    /// Sensitive endpoints are never general destinations. A one-time
    /// exchange requires a pending, app-created POST in the main frame.
    func navigation(
        to url: URL, method: String, tapped: Bool, exchanging: Bool = false, source: URL? = nil
    ) -> Navigation {
        let get = method == "GET"
        let host = url.secureHost
        if host == self.host || host == auth || host == launcher,
            url.path(percentEncoded: true) == "/auth/logout"
        {
            return method == "POST" && url.query == nil && url.fragment == nil ? .page : .reject
        }
        if host == self.host { return get && accepts(url) ? .page : .reject }
        if host == launcher {
            return get && ["", "/"].contains(url.path(percentEncoded: true)) ? .page : .reject
        }
        if host == auth {
            guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
                parts.fragment == nil
            else { return .reject }
            switch parts.percentEncodedPath {
            case "", "/", "/signin":
                return get || method == "POST" ? .page : .reject
            case "/auth/continue":
                return get ? .page : .reject
            case Authentication.exchangePath:
                return exchanging && method == "POST" && parts.query == nil ? .page : .reject
            default:
                let path = parts.percentEncodedPath
                guard get, tapped, parts.port == nil, let purpose = Authentication.Purpose(via: path),
                    parts.percentEncodedQuery?.hasPrefix("next=") == true,
                    let items = parts.queryItems, items.count == 1,
                    items[0].name == "next", let value = items[0].value,
                    let next = destination(value)
                else { return .reject }
                if purpose == .link {
                    guard let source, next == linkDestination(from: source),
                        value == next || (id == "stride" && next == root + value)
                    else { return .reject }
                } else if let source, source.secureHost != auth || !["/", "/signin"].contains(source.path) {
                    return .reject
                }
                return .signIn(next: next, via: path)
            }
        }
        let path = url.path(percentEncoded: false)
        guard get, tapped, !path.hasPrefix("/auth/link/"), !path.hasPrefix("/auth/email") else { return .reject }
        if host != nil { return .external }
        // Account support and explicit player contact actions use system apps.
        if url.absoluteString == "mailto:\(support)" { return .external }
        if ["sms", "tel"].contains(url.scheme?.lowercased() ?? ""),
            url.absoluteString.range(of: #"^(sms|tel):\+?[0-9]{7,15}$"#, options: .regularExpression) != nil
        {
            return .external
        }
        return .reject
    }
}
