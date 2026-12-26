import SwiftUI
import WidgetKit
import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

/// Draws the lock screen card at each moment of a player's night. Set LIVE (TEST_RUNNER_LIVE for
/// xcodebuild) to keep the pictures.
@MainActor
final class LiveCardTests: XCTestCase {
    private static let zone = "America/Los_Angeles"

    /// A time on the evening of Thursday, December 17, 2026, at the rink.
    private func time(_ hour: Int, _ minute: Int) -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: Self.zone)!
        let parts = DateComponents(year: 2026, month: 12, day: 17, hour: hour, minute: minute)
        return calendar.date(from: parts)!
    }

    private func night(at date: Date) -> GameActivity.Trip {
        var state = GameActivity.Trip(
            game: URL(string: "https://example.com/game")!, directions: true, checked: date, start: time(21, 30),
            end: time(22, 45), zone: Self.zone, practice: false)
        state.pack = time(20, 15)
        state.leave = time(20, 30)
        state.arrive = time(21, 0)
        state.dress = time(21, 20)
        state.headHome = time(22, 50)
        state.back = time(23, 15)
        state.hasSkates = true
        state.presented = date
        state.facts = .init(
            opponent: "Northshore", rink: "Iceplex Rink 2", jersey: "dark", room: "Locker room 3", beer: true,
            result: "Won 5–3", skates: 5, nextOpponent: "Fog Hawks",
            next: time(21, 30).addingTimeInterval(3 * 86400))
        return state
    }

    private func moment(at date: Date) throws -> LiveMoment {
        let state = night(at: date)
        return LiveMoment(state: state, day: try XCTUnwrap(state.gameDay))
    }

    func testEachMomentHasItsWordsAndDraws() throws {
        let moments: [(String, Date, String, [String], [String])] = [
            ("pack", time(20, 10), "Pack", ["Northshore", "Dark jersey", "Beer is on you"], ["Leave", "Arrive"]),
            ("leave", time(20, 20), "Leave", ["Northshore", "Iceplex Rink 2", "25 min drive"], ["Arrive", "Dressed"]),
            ("arrive", time(20, 42), "Arrive", ["Iceplex Rink 2", "Locker room 3"], ["Dressed", "Puck drop"]),
            ("room", time(21, 5), "Dressed by", ["Dark jersey", "10 min warmup"], ["Puck drop", "Ends"]),
            ("start", time(21, 24), "Puck drop", ["Locker room 3", "Dark jersey", "10 min warmup"], ["Ends", "Head home"]),
            ("playing", time(21, 52), "Ends", ["Northshore", "Iceplex Rink 2"], ["Head home", "Home"]),
            ("headhome", time(22, 47), "Head home", ["25 min drive", "Beer is on you"], ["Home"]),
            ("home", time(23, 2), "Home around", ["Won 5–3", "5 skates"], ["Fog Hawks"]),
        ]
        for (name, date, lede, facts, next) in moments {
            let moment = try moment(at: date)
            XCTAssertEqual(moment.lede, lede, name)
            XCTAssertEqual(moment.facts.map(\.text), facts, name)
            XCTAssertEqual(moment.next.map(\.label), next, name)
            try picture(moment, name: "\(name)-light", scheme: .light)
            try picture(moment, name: "\(name)-dark")
            try picture(moment, name: "\(name)-dimmed", dimmed: true)
            try picture(moment, name: "\(name)-text", type: .accessibility3)
        }
    }

    func testAChangedRinkIsSaidAndOpensTheGame() throws {
        var state = night(at: time(20, 20))
        state.rinkChanged = true
        let moment = LiveMoment(state: state, day: try XCTUnwrap(state.gameDay))
        XCTAssertEqual(moment.facts.first, .rinkChanged)
        XCTAssertEqual(moment.facts.count, 3)
        XCTAssertEqual(moment.day.signs, [.game])
        try picture(moment, name: "rink-dark")
    }

    func testTheRoomIsTheLargeWordAndTheDrawnButtonsFollow() throws {
        let room = try moment(at: time(21, 5))
        XCTAssertEqual(room.headline.spoken, "Room 3")
        XCTAssertEqual(room.heading, "Dressed by 9:20")
        XCTAssertEqual(room.day.signs, [.rink, .game])
        XCTAssertEqual(try moment(at: time(21, 52)).day.signs, [.game])
        XCTAssertEqual(try moment(at: time(20, 20)).day.signs, [.bag, .directions])
        XCTAssertEqual(try moment(at: time(20, 42)).day.signs, [.rink, .directions])
        var state = night(at: time(21, 5))
        state.facts?.room = "Visitors"
        let named = LiveMoment(state: state, day: try XCTUnwrap(state.gameDay))
        XCTAssertEqual(named.heading, "Dressed by")
        XCTAssertEqual(named.facts.first, .room("Visitors"))
    }

    func testALockedPhoneHidesTheFactsAndKeepsTheTime() throws {
        for (name, date) in [("room", time(21, 5)), ("home", time(23, 2))] {
            let shown = try moment(at: date)
            let hidden = shown.redacted(.privacy)
            XCTAssertEqual(hidden.headline, shown.word, name)
            XCTAssertEqual(shown.redacted(.placeholder).headline, shown.headline, name)
            try picture(shown, name: "\(name)-hidden", redaction: .privacy)
        }
        XCTAssertEqual(try moment(at: time(21, 5)).redacted(.privacy).heading, "Dressed by")
    }

    func testLongNamesStayInsideTheCard() throws {
        XCTAssertEqual(LiveFact.short("Sno-King Kirkland, Rink 2"), "Sno-King Kirkland, Rink 2")
        XCTAssertEqual(LiveFact.short("Everett Community Ice Rink"), "Everett Ice Rink")
        var state = night(at: time(20, 20))
        state.facts?.opponent = "Puget Sound Thunderbirds Old Timers"
        state.facts?.rink = "Sno-King Kirkland, Rink 2"
        try picture(LiveMoment(state: state, day: try XCTUnwrap(state.gameDay)), name: "long-dark")
    }

    func testHiddenWordsAreNotReadOut() {
        XCTAssertEqual(Lettering.label("9:20", hidden: false), "9:20")
        XCTAssertEqual(Lettering.label("9:20", hidden: true), "")
    }

    /// A push from an older server has no facts, and an older app ignores them.
    func testFactsSurviveEitherSideBeingOlder() throws {
        let original = night(at: time(20, 20))
        let attributes = GameActivity(key: "game", original: original)
        func resolve(_ extra: String) throws -> GameActivity.Trip {
            let json = """
                {"change":{"checked":\(Int(original.checked.timeIntervalSince1970)),\
                "start":\(Int(original.start.timeIntervalSince1970)),"end":\(Int(original.end.timeIntervalSince1970)),\
                "zone":"\(Self.zone)","practice":false,"final":false,"rinkChanged":false\(extra)}}
                """
            return attributes.resolve(
                try JSONDecoder().decode(GameActivity.ContentState.self, from: Data(json.utf8)))
        }
        XCTAssertEqual(try resolve("").facts, original.facts)
        let pushed = try resolve(#","facts":{"room":"Locker room 5","later":1},"unknown":true"#).facts
        XCTAssertEqual(pushed?.room, "Locker room 5")
        XCTAssertNil(pushed?.opponent)
        XCTAssertNil(pushed?.beer)
        XCTAssertEqual(pushed?.rink, "Iceplex Rink 2")
        XCTAssertEqual(pushed?.skates, 5)
        // A room known by name isn't pushed, and stays.
        var named = original
        named.facts?.room = "Visitors"
        let kept = GameActivity(key: "game", original: named).resolve(
            try JSONDecoder().decode(
                GameActivity.ContentState.self,
                from: Data(
                    """
                    {"change":{"checked":\(Int(original.checked.timeIntervalSince1970)),\
                    "start":\(Int(original.start.timeIntervalSince1970)),"end":\(Int(original.end.timeIntervalSince1970)),\
                    "zone":"\(Self.zone)","practice":false,"final":false,"rinkChanged":false,"facts":{}}}
                    """.utf8)))
        XCTAssertEqual(kept.facts?.room, "Visitors")
    }

    private func picture(
        _ moment: LiveMoment, name: String, scheme: ColorScheme = .dark, dimmed: Bool = false,
        type: DynamicTypeSize = .large, redaction: RedactionReasons = []
    ) throws {
        let size = CGSize(width: 371, height: LiveCard.height)
        let face = LiveCard(moment: moment)
            .redacted(reason: redaction)
            .frame(width: size.width, height: size.height)
            .clipShape(RoundedRectangle(cornerRadius: 28))
            .environment(\.colorScheme, scheme)
            .environment(\.isLuminanceReduced, dimmed)
            // The extension caps the reader's text size the same way.
            .environment(\.dynamicTypeSize, min(type, .xxLarge))
            .environment(\.locale, Locale(identifier: "en_US"))
        let renderer = ImageRenderer(content: face)
        renderer.scale = 2
        let image = try XCTUnwrap(renderer.uiImage, name)
        XCTAssertEqual(image.size, size)
        if let folder = ProcessInfo.processInfo.environment["LIVE"] {
            let file = URL(fileURLWithPath: folder).appendingPathComponent("\(Product.current.name)-\(name).png")
            try XCTUnwrap(image.pngData()).write(to: file)
        }
    }
}
