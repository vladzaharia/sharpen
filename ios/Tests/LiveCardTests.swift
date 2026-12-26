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
        return state
    }

    private func moment(at date: Date) throws -> LiveMoment {
        let state = night(at: date)
        return LiveMoment(state: state, day: try XCTUnwrap(state.gameDay))
    }

    func testEachMomentHasItsWordsAndDraws() throws {
        let moments: [(String, Date, String, [String], [String])] = [
            ("pack", time(20, 10), "Pack", [], ["Leave", "Arrive"]),
            ("leave", time(20, 20), "Leave", [], ["Arrive", "Dressed"]),
            ("arrive", time(20, 42), "Arrive", [], ["Dressed", "Puck drop"]),
            ("room", time(21, 5), "Dressed by", ["10 min warmup"], ["Puck drop", "Ends"]),
            ("start", time(21, 24), "Puck drop", ["10 min warmup"], ["Ends", "Head home"]),
            ("playing", time(21, 52), "Ends", [], ["Head home", "Home"]),
            ("headhome", time(22, 47), "Head home", ["25 min drive"], ["Home"]),
            ("home", time(23, 2), "Home around", [], []),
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
        XCTAssertEqual(moment.facts, [.rinkChanged])
        XCTAssertEqual(moment.day.shortcut, .game)
        XCTAssertFalse(moment.opensGame)
        try picture(moment, name: "rink-dark")
    }

    private func picture(
        _ moment: LiveMoment, name: String, scheme: ColorScheme = .dark, dimmed: Bool = false,
        type: DynamicTypeSize = .large
    ) throws {
        let size = CGSize(width: 371, height: LiveCard.height)
        let face = LiveCard(moment: moment)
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
