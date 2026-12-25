import Foundation

/// Values generated from the public URL map for this target.
struct Product: Sendable {
    let name: String
    let host: String
    let root: String
    let auth: String
    let support: String
    let launcher: String
    let calendar: String

    static let current: Self = {
        guard let name = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String,
            let config = Bundle.main.object(forInfoDictionaryKey: "Sharpen") as? [String: String],
            let host = config["host"], let root = config["root"], let auth = config["auth"],
            let support = config["support"], let launcher = config["launcher"], let calendar = config["calendar"]
        else {
            preconditionFailure("Missing product configuration")
        }
        return Product(
            name: name, host: host, root: root, auth: auth, support: support, launcher: launcher,
            calendar: calendar)
    }()

    var id: String { name.lowercased() }
    /// The server reads the build to ask an app that is too old to update.
    var userAgent: String {
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
        return "SharpenBuild/\(build) SharpenAuth/2 SharpenNative/1 iOS \(name)"
    }
    var home: URL { publicURL("/") }

    func publicURL(_ path: String) -> URL {
        var url = URLComponents()
        url.scheme = "https"
        url.host = host
        url.path = path
        return url.url!
    }

    struct Shortcut: Sendable {
        let id: String
        let name: String
        let icon: String
        let path: String
    }

    var shortcuts: [Shortcut] {
        let schedule = Shortcut(id: "calendar", name: "Calendar", icon: "calendar", path: calendar)
        #if STRIDE
            return [
                schedule,
                Shortcut(id: "games", name: "Games", icon: "figure.hockey", path: root + "/games"),
                Shortcut(id: "sharpening", name: "Sharpening", icon: "circle.circle", path: root + "/sharpening"),
            ]
        #else
            return [
                schedule,
                Shortcut(id: "players", name: "Players", icon: "person.2", path: root + "/team/players"),
                Shortcut(id: "subs", name: "Subs", icon: "person.badge.plus", path: root + "/team/subs"),
            ]
        #endif
    }

    /// A new task keeps the server, never the previous game's filters or invitation.
    func shortcut(_ id: String, from current: URL? = nil) -> URL? {
        guard let task = shortcuts.first(where: { $0.id == id }) else { return nil }
        let url = publicURL(task.path)
        guard let current, accepts(current),
            let query = URLComponents(url: current, resolvingAgainstBaseURL: false)?.queryItems,
            let guild = query.first(where: { $0.name == "guild" })
        else { return url }
        return url.appending(queryItems: [guild])
    }
}

#if STRIDE
    extension Product {
        func skateLog(guild: String? = nil, pair: String? = nil) -> URL {
            var items = [URLQueryItem(name: "skates", value: "log")]
            if let guild { items.append(URLQueryItem(name: "guild", value: guild)) }
            if let pair { items.append(URLQueryItem(name: "pair", value: pair)) }
            return publicURL(root + "/sharpening").appending(queryItems: items)
        }
    }
#endif
