import Foundation

/// The rinks this phone knows, said as src/core/rink-words.ts says them.
enum RinkWords {
    private static let rinks: [(id: String, words: String, named: String)] = [
        ("iceplex", "Iceplex", "^(?:kraken(?: community)? iceplex|kci|iceplex)(?: |$)"),
        ("kirkland", "Sno-King Kirkland", "^(?:(?:sno ?king(?: ice arenas?)? |sk )?kirkland)(?: |$)"),
        ("renton", "Sno-King Renton", "^(?:(?:sno ?king(?: ice arenas?)? |sk )?renton)(?: |$)"),
        ("snoqualmie", "Sno-King Snoqualmie", "^(?:(?:sno ?king(?: ice arenas?)? |sk )?snoqualmie)(?: |$)"),
        ("olympicview", "Olympicview", "^(?:olympic ?view(?: (?:ice )?arena)?|ova)(?: |$)"),
        ("lynnwood", "Lynnwood", "^(?:lynnwood(?: ice cent(?:er|re))?|lic)(?: |$)"),
        (
            "everett", "Everett, Community",
            "^(?:everett community(?: ice)?(?: rink)?|evt comm|everett (?:ice rink|community rink))(?: |$)"
        ),
        ("angel", "Everett, Main", "^(?:angel of the winds(?: arena)?|everett main(?: rink| arena)?)(?: |$)|^angel$"),
        ("kent-valley", "Kent Valley", "^(?:kent valley|kvic)(?: |$)"),
        ("showare", "ShoWare", "^(?:accesso )?sho ?ware(?: |$)|^show$"),
    ]

    private static func has(_ text: String, _ pattern: String) -> Bool {
        text.range(of: pattern, options: .regularExpression) != nil
    }

    private static func key(_ text: String) -> String {
        text.lowercased().replacingOccurrences(of: "[^a-z0-9]+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
    }

    private static func guide(_ place: String) -> String? {
        let name = key(place)
        guard !name.isEmpty else { return nil }
        if has(name, "^(?:everett|evt comm|angel of the winds(?: arena)?)(?: |$)") {
            let ice = key(place.components(separatedBy: ",").last ?? "")
            if has(ice, "\\bmain (?:arena|rink|ice)\\b|^main$") { return "angel" }
            if has(ice, "\\b(?:evt comm|community (?:ice )?rink|community ice)\\b") { return "everett" }
            if has(ice, "\\bangel\\b") { return "angel" }
        }
        if name == "kraken" { return "iceplex" }
        return rinks.first { has(name, $0.named) }?.id
    }

    private static func sheet(_ id: String, _ place: String) -> String {
        let name = key(place)
        let sheets: [(String, String)] =
            switch id {
            case "iceplex":
                [
                    ("\\b(?:rink 1|starbucks|star)\\b", "Rink 1"), ("\\b(?:rink 2|smartsheet|smrt)\\b", "Rink 2"),
                    ("\\b(?:rink 3|vmfh|virginia mason)\\b", "Rink 3"),
                ]
            case "snoqualmie":
                [
                    ("^a$|\\b(?:rink|ice|snoqualmie|sheet) a\\b", "Rink A"),
                    ("^b$|\\b(?:rink|ice|snoqualmie|sheet) b\\b", "Rink B"),
                ]
            case "renton": [("\\blarge\\b", "Large Ice"), ("\\bsmall\\b", "Small Ice")]
            default: []
            }
        return sheets.first { has(name, $0.0) }?.1 ?? ""
    }

    /// A place in as few words as tell it from every other.
    static func place(_ place: String) -> String {
        guard let id = guide(place), let rink = rinks.first(where: { $0.id == id }) else {
            return place.split(whereSeparator: \.isWhitespace).joined(separator: " ").replacingOccurrences(
                of: "(?i)[ ,]+(?=(?:rink|sheet|pad) (?:[0-9]+|[a-d])$)", with: ", ", options: .regularExpression)
        }
        let sheet = sheet(id, place)
        return sheet.isEmpty ? rink.words : "\(rink.words), \(sheet)"
    }

    /// The rink left behind: its sheet alone inside the same building.
    static func former(_ old: String, now new: String) -> String {
        if let id = guide(old), id == guide(new) {
            let left = sheet(id, old)
            if !left.isEmpty, !sheet(id, new).isEmpty { return left }
        }
        return place(old)
    }
}
