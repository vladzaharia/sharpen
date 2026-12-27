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
            ("room", time(21, 5), "Dressed", ["Dark jersey", "10 min warmup"], ["Puck drop", "Ends"]),
            ("start", time(21, 24), "Puck drop", ["Locker room 3", "Dark jersey", "10 min warmup"], ["Ends", "Head home"]),
            ("playing", time(21, 52), "Ends", ["Northshore", "Iceplex Rink 2"], ["Head home", "Home"]),
            ("headhome", time(22, 47), "Head home", ["25 min drive", "Beer is on you"], ["Home"]),
            ("home", time(23, 2), "Home", ["Won 5–3", "5 skates"], ["Fog Hawks"]),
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

    func testAMovedPuckDropIsSaidWhileItIsNew() throws {
        var moment = try moment(at: time(20, 20))
        moment.moved = true
        XCTAssertEqual(moment.lede, "Moved")
        XCTAssertEqual(moment.headline.spoken, "Leave 8:30")
        XCTAssertEqual(moment.paint, .warning)
        try picture(moment, name: "newtime-dark")
        try picture(moment, name: "newtime-light", scheme: .light)
    }

    func testTheOpenIslandNamesWhereToBeAndALockedPhoneKeepsIt() throws {
        XCTAssertEqual(try moment(at: time(20, 20)).place?.text, "Iceplex Rink 2")
        XCTAssertEqual(try moment(at: time(20, 42)).place?.text, "Locker room 3")
        XCTAssertNil(try moment(at: time(23, 2)).place)
        XCTAssertNil(try moment(at: time(20, 20)).redacted(.privacy).place)
    }

    func testEachRoundButtonSaysWhatItDoes() throws {
        let leave = try moment(at: time(20, 20))
        XCTAssertEqual(leave.label(place: 0), "Directions")
        XCTAssertEqual(leave.label(place: 1), "Pack my bag")
        let playing = try moment(at: time(21, 52))
        XCTAssertEqual(playing.label(place: 0), "Open the game")
        XCTAssertNil(playing.label(place: 1))
    }

    func testAChangedRinkIsSaidAndOpensTheGame() throws {
        var state = night(at: time(20, 20))
        state.rinkChanged = true
        let moment = LiveMoment(state: state, day: try XCTUnwrap(state.gameDay))
        XCTAssertEqual(moment.lede, "Rink changed")
        XCTAssertEqual(moment.headline.spoken, "Leave 8:30")
        XCTAssertEqual(moment.paint, .warning)
        XCTAssertEqual(moment.facts.map(\.text), ["Locker room 3", "Northshore", "25 min drive"])
        XCTAssertEqual(moment.signs, [.rink, .game])
        try picture(moment, name: "rink-light", scheme: .light)
        try picture(moment, name: "rink-dark")
    }

    func testAMovedRinkIsTheLargeWordWithTheOldOneStruck() throws {
        var state = night(at: time(20, 20))
        state.rinkChanged = true
        state.facts?.newRink = "Rink 1"
        let moment = LiveMoment(state: state, day: try XCTUnwrap(state.gameDay))
        XCTAssertEqual(moment.lede, "Rink changed")
        XCTAssertEqual(moment.headline.spoken, "Rink 1")
        XCTAssertEqual(moment.facts.map(\.spoken), ["was Rink 2", "Locker room 3"])
        XCTAssertEqual(moment.next.map(\.label), ["Leave", "Arrive"])
        XCTAssertEqual(moment.signs, [.rink, .game])
        let hidden = moment.redacted(.privacy)
        XCTAssertEqual(hidden.headline.spoken, "Leave 8:30")
        XCTAssertEqual(hidden.spokenFacts, [])
        try picture(moment, name: "moved-light", scheme: .light)
        try picture(moment, name: "moved-dark")
        try picture(moment, name: "moved-hidden", redaction: .privacy)
        try small(moment, name: "moved")
        state.facts?.newRink = "Sno-King Snoqualmie, Rink B"
        let far = LiveMoment(state: state, day: try XCTUnwrap(state.gameDay))
        XCTAssertEqual(far.facts.first, .formerRink("Iceplex Rink 2"))
        try picture(far, name: "moved-far-dark")
        try picture(far, name: "moved-far-text", type: .accessibility3)
        try small(far, name: "moved-far")

        let captain = try captain(at: time(21, 5), roll: roll(arrived: 9, here: 1), changed: true)
        var told = captain.state
        told.facts = .init(rink: "Iceplex Rink 2", newRink: "Rink 1")
        let team = LiveMoment(state: told, team: try XCTUnwrap(told.teamDay))
        XCTAssertEqual(team.headline.spoken, "Rink 1")
        XCTAssertEqual(team.facts.map(\.spoken), ["was Rink 2", "9 of 11 here", "Goalie here"])
        XCTAssertEqual(team.redacted(.privacy).spokenFacts, [])
        try picture(team, name: "captain-moved-light", scheme: .light)
        try picture(team, name: "captain-moved-dark")
    }

    func testTheRoomIsTheLargeWordAndTheDrawnButtonsFollow() throws {
        let room = try moment(at: time(21, 5))
        XCTAssertEqual(room.headline.spoken, "Room 3")
        XCTAssertEqual(room.heading, "Dressed 9:20")
        XCTAssertEqual(room.signs, [.rink, .game])
        XCTAssertEqual(try moment(at: time(21, 52)).signs, [.game])
        XCTAssertEqual(try moment(at: time(20, 20)).signs, [.bag, .directions])
        XCTAssertEqual(try moment(at: time(20, 42)).signs, [.rink, .directions])
        var state = night(at: time(21, 5))
        state.facts?.room = "Visitors"
        let named = LiveMoment(state: state, day: try XCTUnwrap(state.gameDay))
        XCTAssertEqual(named.heading, "Dressed")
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
        XCTAssertEqual(try moment(at: time(21, 5)).redacted(.privacy).heading, "Dressed")
    }

    func testLongNamesStayInsideTheCard() throws {
        XCTAssertEqual(LiveFact.short("Sno-King Kirkland, Rink 2"), "Sno-King Kirkland, Rink 2")
        XCTAssertEqual(LiveFact.short("Everett Community Ice Rink"), "Everett Ice Rink")
        var state = night(at: time(20, 20))
        state.facts?.opponent = "Puget Sound Thunderbirds Old Timers"
        state.facts?.rink = "Sno-King Kirkland, Rink 2"
        try picture(LiveMoment(state: state, day: try XCTUnwrap(state.gameDay)), name: "long-dark")
    }

    /// The Captain's card, as the phone would hold it at this time.
    private func captain(
        at date: Date, task: TeamTask? = nil, lineup: Bool = false, final: Bool = false,
        roll: GameActivity.Roll? = nil, checked: Date? = nil, changed: Bool = false
    ) throws -> LiveMoment {
        var state = GameActivity.Trip(
            game: URL(string: "https://example.com/game")!, directions: false,
            checked: checked ?? date.addingTimeInterval(-60), start: time(21, 30), end: time(22, 45),
            zone: Self.zone, practice: false)
        state.captain = true
        state.dress = time(21, 20)
        state.teamTask = task
        state.hasLineup = lineup
        state.final = final
        state.roll = roll
        state.rinkChanged = changed
        state.presented = date
        return LiveMoment(state: state, team: try XCTUnwrap(state.teamDay))
    }

    private func roll(arrived: Int = 0, goalies: Int = 1, here: Int = 0, missing: Int = 1, short: Int? = nil)
        -> GameActivity.Roll
    {
        .init(
            expected: 11, arrived: arrived, missing: missing, goalies: goalies, active: true, short: short,
            goaliesHere: here)
    }

    func testEachCaptainsMomentHasItsWordsAndDraws() throws {
        let moments: [(String, LiveMoment, String, String, [String], [String], [GameDay.Shortcut])] = [
            ("replies", try captain(at: time(19, 10), roll: roll()), "To reply", "1",
                ["11 expected", "1 goalie expected", "As of 7:09\u{202F}PM"], ["Roll call", "Puck drop"], [.team]),
            ("short", try captain(at: time(20, 42), roll: roll(goalies: 0)), "Short to start", "1 goalie",
                ["0 of 11 here", "As of 8:41\u{202F}PM"], ["Puck drop", "Ends"], [.roll, .team]),
            ("skaters", try captain(at: time(21, 16), roll: roll(arrived: 4, short: 2)), "Short to start",
                "2 short", ["4 of 11 here", "As of 9:15\u{202F}PM"], ["Puck drop", "Ends"], [.roll, .team]),
            ("roll", try captain(at: time(21, 5), roll: roll(arrived: 9, here: 1)), "Here", "9 of 11",
                ["Goalie here", "As of 9:04\u{202F}PM"], ["Dressed", "Puck drop"], [.roll, .team]),
            ("lineup", try captain(at: time(20, 52), task: .bench, lineup: true, checked: time(20, 51)),
                "Roll call confirmed", "Check team", ["As of 8:51\u{202F}PM"], ["Dressed", "Puck drop"], [.team]),
            ("playing", try captain(at: time(21, 40), lineup: true), "Lineup posted", "Review lineup",
                ["As of 9:39\u{202F}PM"], ["Ends"], [.team]),
            ("mvp", try captain(at: time(22, 52), task: .mvp, final: true), "Final", "Choose MVP",
                ["As of 10:51\u{202F}PM"], [], [.wrap]),
            ("wrap", try captain(at: time(23, 5), final: true, checked: time(22, 52)), "Final",
                "Review wrap-up", [], [], [.wrap]),
        ]
        for (name, moment, lede, word, facts, next, signs) in moments {
            XCTAssertEqual(moment.lede, lede, name)
            XCTAssertEqual(moment.headline.spoken, word, name)
            XCTAssertEqual(moment.facts.map(\.text), facts, name)
            XCTAssertEqual(moment.next.map(\.label), next, name)
            XCTAssertEqual(moment.signs, signs, name)
            try picture(moment, name: "captain-\(name)-light", scheme: .light)
            try picture(moment, name: "captain-\(name)-dark")
            try picture(moment, name: "captain-\(name)-dimmed", dimmed: true)
            try picture(moment, name: "captain-\(name)-text", type: .accessibility3)
            try picture(moment, name: "captain-\(name)-hidden", redaction: .privacy)
            try small(moment, name: "captain-\(name)")
        }
        let changed = try captain(at: time(21, 5), roll: roll(arrived: 9, here: 1), changed: true)
        XCTAssertEqual(changed.lede, "Rink changed")
        XCTAssertEqual(changed.paint, .warning)
        try picture(changed, name: "captain-rink-dark")
    }

    func testALockedPhoneKeepsTheCaptainsCountsToItself() throws {
        for moment in [
            try captain(at: time(19, 10), roll: roll()),
            try captain(at: time(20, 42), roll: roll(goalies: 0)),
            try captain(at: time(21, 5), roll: roll(arrived: 9, here: 1)),
        ] {
            let hidden = moment.redacted(.privacy)
            XCTAssertNil(hidden.bar)
            XCTAssertEqual(hidden.paint, .accent)
            XCTAssertEqual(hidden.spokenFacts, [])
            XCTAssertNil((hidden.lede + hidden.headline.spoken).firstMatch(of: /11 |^[0-9]|short|Short/))
        }
    }

    func testStaleAndOldCards() throws {
        let state = night(at: time(20, 20))
        let stale = LiveMoment(state: state, source: .stale(over: false))
        XCTAssertEqual(stale.lede, "As of 8:20\u{202F}PM")
        XCTAssertEqual(stale.headline.spoken, "Leave 8:30")
        XCTAssertEqual(stale.facts, [.unchecked])
        XCTAssertEqual(stale.next.map(\.label), ["Puck drop"])
        XCTAssertEqual(stale.signs, [.game])
        try picture(stale, name: "stale-dark")
        try picture(stale, name: "stale-light", scheme: .light)
        try small(stale, name: "stale")
        let over = LiveMoment(state: state, source: .stale(over: true))
        XCTAssertEqual(over.headline.spoken, "Open game")
        XCTAssertTrue(over.next.isEmpty)
        try picture(over, name: "over-dark")
        var captains = state
        captains.captain = true
        let team = LiveMoment(state: captains, source: .stale(over: false))
        XCTAssertEqual(team.headline.spoken, "Puck drop 9:30")
        XCTAssertEqual(team.next.map(\.label), ["Ends"])
        try picture(team, name: "captain-stale-dark")
        let legacy = night(at: time(21, 4))
        let old = LiveMoment(state: legacy, source: .oldRoll(roll(arrived: 9)))
        XCTAssertEqual(old.lede, "Roll call")
        XCTAssertEqual(old.headline.spoken, "9 of 11")
        XCTAssertEqual(old.facts.map(\.text), ["1 goalie", "As of 9:04\u{202F}PM"])
        XCTAssertEqual(old.signs, [.roll])
        try picture(old, name: "old-dark")
    }

    func testSmallCardsDraw() throws {
        for (name, date) in [("pack", time(20, 10)), ("leave", time(20, 20)), ("room", time(21, 5)), ("home", time(23, 2))] {
            try small(try moment(at: date), name: name)
        }
        XCTAssertEqual(try moment(at: time(20, 20)).one?.brief, "Iceplex Rink 2")
        XCTAssertEqual(try moment(at: time(23, 2)).one?.brief, "5–3")
    }

    private func small(_ moment: LiveMoment, name: String) throws {
        let size = CGSize(width: 200, height: 96)
        try draw(
            LiveSmall(moment: moment).frame(width: size.width, height: size.height)
                .clipShape(RoundedRectangle(cornerRadius: 16)).environment(\.colorScheme, .dark),
            size: size, name: "small-\(name)")
    }

    func testHiddenWordsAreNotReadOut() {
        XCTAssertEqual(Lettering.label("9:20", hidden: false), "9:20")
        XCTAssertEqual(Lettering.label("9:20", hidden: true), "")
        var game = GlanceGame(key: "", state: night(at: time(20, 20)), teamID: nil, team: "North")
        game.opponent = "Bears"
        let row = ScheduleList.spoken(game, hidden: false)
        XCTAssertTrue(row.hasPrefix("North, vs Bears, "), row)
        XCTAssertEqual(ScheduleList.spoken(game, hidden: true), "")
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
        // A new rink never writes over where the night began.
        let moved = try JSONDecoder().decode(
            GameActivity.ContentState.self,
            from: Data(
                """
                {"change":{"checked":\(Int(original.checked.timeIntervalSince1970)),\
                "start":\(Int(original.start.timeIntervalSince1970)),"end":\(Int(original.end.timeIntervalSince1970)),\
                "zone":"\(Self.zone)","practice":false,"final":false,"rinkChanged":true,"facts":{"rink":"Rink 1"}}}
                """.utf8))
        XCTAssertEqual(attributes.resolve(moved).facts?.rink, "Iceplex Rink 2")
        XCTAssertEqual(attributes.resolve(moved).facts?.newRink, "Rink 1")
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
        try draw(face, size: size, name: name)
    }

    private func draw(_ face: some View, size: CGSize, name: String) throws {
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
